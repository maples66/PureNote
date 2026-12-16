//! §5.8 / M4 邮箱云备份 Provider（QQ 邮箱 IMAP/SMTP）。
//!
//! 安全边界（落实 threat-model §5/§6、ADR-002 §6）：
//! - **默认关闭 = 零外联**：`network_allowed(default)==false` 由单测固定；任何传输入口第一步都短路
//!   `if !network_allowed(cfg) { return Err(Offline) }`，未开启绝不发起网络。
//! - **内容离开设备前已 AEAD 加密**：本模块只搬运 `.sujianx`（逐对象 AES-256-GCM 密文 + 明文 header）。
//! - **元数据最小泄露**：邮件主题只含「固定前缀 + 随机 snapshotId + 分片 i/n + 整包 sha256 + 字节数」，
//!   不含用户名/设备名/日期明文（threat-model §6）。
//! - **授权码不入配置/日志**：账号邮箱存配置（日志侧 `logging::redact` 兜底遮蔽），IMAP/SMTP 授权码
//!   存系统凭据管理器（keyring），仅运行期取出。
//! - **失败不影响本地**：上传/下载失败返回错误，本地库与快照不受影响；恢复仍走 staging→预览→确认。
//!
//! 真实网络收发属 M0-03 发布闸门，需在用户填入可用授权码后自测；纯逻辑（分片/主题/重组/保留）有单测覆盖。

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::AppError;

/// keyring 服务名（Windows 凭据管理器条目命名空间）。
#[cfg(not(target_os = "android"))]
const KEYRING_SERVICE: &str = "com.purenote.backup";

use std::sync::OnceLock;

/// 移动端云凭据文件存储目录（应用私有目录）；桌面端使用系统 keyring，此目录不使用。
static CLOUD_DIR: OnceLock<std::path::PathBuf> = OnceLock::new();

/// 初始化云凭据存储目录（在 setup 中调用；仅移动端文件存储会用到）。
pub fn init_cloud_store(dir: std::path::PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let _ = CLOUD_DIR.set(dir);
}

/// 邮箱备份配置。仅安全元信息；**不含授权码**。默认关闭、仅本地。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct BackupConfig {
    pub enabled: bool,
    /// `"local"` | `"imap"` | `"smtp"`。默认 `local`：只产出本地加密文件，零外联。
    pub provider: String,
    /// 账号邮箱（发件=收件，用户自有邮箱，不暴露应用身份）。
    pub email: String,
    /// 专用 IMAP 文件夹（备份邮件存放处）。
    pub folder: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub smtp_host: String,
    pub smtp_port: u16,
    /// 邮件主题固定前缀（不含个人信息）。
    pub prefix: String,
    /// 每分片原始字节上限（base64 后约 ×1.37）。
    pub max_shard_bytes: usize,
    /// 远端保留最近 N 个快照，超出删最旧。
    pub keep_snapshots: usize,
    /// IMAP APPEND 失败时是否走 SMTP 兜底发送。
    pub smtp_fallback: bool,
    /// 是否加密备份（本地与云端共用）。默认开启。
    pub encrypt: bool,
    /// 口令保存方式：`"persistent"`（存系统安全区，自动使用）| `"once"`（一次性，用完即毁）。
    pub password_mode: String,
}

impl Default for BackupConfig {
    fn default() -> Self {
        BackupConfig {
            enabled: false,
            provider: "local".to_string(),
            email: String::new(),
            folder: "sujian".to_string(),
            imap_host: "imap.qq.com".to_string(),
            imap_port: 993,
            smtp_host: "smtp.qq.com".to_string(),
            smtp_port: 465,
            prefix: "purenote".to_string(),
            max_shard_bytes: 4 * 1024 * 1024,
            keep_snapshots: 1,
            smtp_fallback: true,
            encrypt: true,
            password_mode: "persistent".to_string(),
        }
    }
}

impl BackupConfig {
    /// 校验配置是否可用于网络传输（不含授权码，仅静态字段）。
    pub fn validate(&self) -> Result<(), AppError> {
        if self.email.trim().is_empty() || !self.email.contains('@') {
            return Err(AppError::Validation("请填写有效的邮箱地址"));
        }
        if self.folder.trim().is_empty() || self.prefix.trim().is_empty() {
            return Err(AppError::Validation("文件夹与前缀不能为空"));
        }
        if self.imap_host.trim().is_empty() || self.smtp_host.trim().is_empty() {
            return Err(AppError::Validation("服务器地址不能为空"));
        }
        if self.imap_port == 0 || self.smtp_port == 0 {
            return Err(AppError::Validation("端口无效"));
        }
        if self.max_shard_bytes < 1024 {
            return Err(AppError::Validation("分片大小过小"));
        }
        if self.keep_snapshots == 0 {
            return Err(AppError::Validation("至少保留 1 份快照"));
        }
        Ok(())
    }
}

/// 是否允许发起网络。**默认配置恒为 false**，保证「备份关闭即零外联」可被单元测试固定。
pub fn network_allowed(cfg: &BackupConfig) -> bool {
    cfg.enabled && matches!(cfg.provider.as_str(), "imap" | "smtp")
}

// ---------------------------------------------------------------------------
// 纯逻辑（可单测，无网络）
// ---------------------------------------------------------------------------

/// 一个分片：1-based 序号、总数、原始字节。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shard {
    pub index: usize,
    pub total: usize,
    pub data: Vec<u8>,
}

/// 把整包字节按 `max` 切分为若干分片；空输入产出一个空分片（total=1）。
pub fn shard_bytes(bytes: &[u8], max: usize) -> Vec<Shard> {
    let max = max.max(1);
    let total = ((bytes.len() + max - 1) / max).max(1);
    let mut out = Vec::with_capacity(total);
    for (i, chunk) in bytes.chunks(max).enumerate() {
        out.push(Shard {
            index: i + 1,
            total,
            data: chunk.to_vec(),
        });
    }
    if out.is_empty() {
        out.push(Shard {
            index: 1,
            total: 1,
            data: Vec::new(),
        });
    }
    out
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    let d = h.finalize();
    let mut s = String::with_capacity(64);
    for b in d {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// 主题格式：`<prefix> <snapshotId> <index>/<total> <bundleSha256> <bundleLen>`。
/// 全部为随机/哈希/计数，不含用户名、设备名、日期明文（threat-model §6）。
pub fn make_subject(
    prefix: &str,
    snapshot_id: &str,
    index: usize,
    total: usize,
    bundle_sha256: &str,
    bundle_len: u64,
) -> String {
    format!("{prefix} {snapshot_id} {index}/{total} {bundle_sha256} {bundle_len}")
}

/// 主题解析结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubjectMeta {
    pub snapshot_id: String,
    pub index: usize,
    pub total: usize,
    pub bundle_sha256: String,
    pub bundle_len: u64,
}

/// 解析主题；不匹配前缀或字段非法返回 None（容忍邮箱里其它邮件）。
pub fn parse_subject(prefix: &str, subject: &str) -> Option<SubjectMeta> {
    let rest = subject.strip_prefix(prefix)?.strip_prefix(' ')?;
    let mut it = rest.split_whitespace();
    let snapshot_id = it.next()?.to_string();
    let frac = it.next()?;
    let (a, b) = frac.split_once('/')?;
    let index = a.parse::<usize>().ok()?;
    let total = b.parse::<usize>().ok()?;
    let bundle_sha256 = it.next()?.to_string();
    let bundle_len = it.next()?.parse::<u64>().ok()?;
    if index == 0 || total == 0 || index > total {
        return None;
    }
    if bundle_sha256.len() != 64 || !bundle_sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(SubjectMeta {
        snapshot_id,
        index,
        total,
        bundle_sha256,
        bundle_len,
    })
}

/// 渲染用于 IMAP APPEND 的完整 RFC822 字节（CRLF 行尾，body 为 base64 76 列折行）。
pub fn render_message(from_to: &str, subject: &str, data: &[u8]) -> Vec<u8> {
    let b64 = B64.encode(data);
    let mut msg = String::new();
    msg.push_str(&format!("From: {from_to}\r\n"));
    msg.push_str(&format!("To: {from_to}\r\n"));
    msg.push_str(&format!("Subject: {subject}\r\n"));
    msg.push_str("MIME-Version: 1.0\r\n");
    msg.push_str("Content-Type: application/octet-stream; name=\"part\"\r\n");
    msg.push_str("Content-Transfer-Encoding: base64\r\n");
    msg.push_str("\r\n");
    for line in b64.as_bytes().chunks(76) {
        msg.push_str(std::str::from_utf8(line).unwrap_or(""));
        msg.push_str("\r\n");
    }
    msg.into_bytes()
}

/// 从一条原始邮件字节里取出 Subject 与 base64 正文并解码。
pub fn decode_message(raw: &[u8]) -> Option<(String, Vec<u8>)> {
    let text = String::from_utf8_lossy(raw);
    let (head, body) = text
        .split_once("\r\n\r\n")
        .or_else(|| text.split_once("\n\n"))?;
    let mut subject = None;
    for line in head.split('\n') {
        let line = line.trim_end_matches('\r');
        if let Some(v) = line
            .strip_prefix("Subject:")
            .or_else(|| line.strip_prefix("subject:"))
        {
            subject = Some(v.trim().to_string());
        }
    }
    let subject = subject?;
    let compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
    let data = B64.decode(compact).ok()?;
    Some((subject, data))
}

/// 一个已下载分片（含元数据与解码后的原始字节）。
#[derive(Debug, Clone)]
pub struct Part {
    pub meta: SubjectMeta,
    pub data: Vec<u8>,
}

/// 把同一快照的分片按序重组并校验整包 sha256 与长度。缺片/校验失败返回错误。
pub fn reassemble(parts: &[Part]) -> Result<Vec<u8>, AppError> {
    let Some(first) = parts.first() else {
        return Err(AppError::ValidationMsg("没有可重组的分片".into()));
    };
    let total = first.meta.total;
    let snapshot_id = first.meta.snapshot_id.clone();
    let mut slots: Vec<Option<&Vec<u8>>> = vec![None; total];
    for p in parts {
        if p.meta.snapshot_id != snapshot_id || p.meta.total != total {
            return Err(AppError::ValidationMsg("分片不属于同一快照".into()));
        }
        if p.meta.index == 0 || p.meta.index > total {
            return Err(AppError::ValidationMsg("分片序号越界".into()));
        }
        slots[p.meta.index - 1] = Some(&p.data);
    }
    let mut out = Vec::with_capacity(first.meta.bundle_len as usize);
    for (i, slot) in slots.iter().enumerate() {
        match slot {
            Some(d) => out.extend_from_slice(d),
            None => {
                return Err(AppError::ValidationMsg(format!("缺少第 {} 个分片", i + 1)));
            }
        }
    }
    if out.len() as u64 != first.meta.bundle_len {
        return Err(AppError::ValidationMsg("重组字节数与清单不符".into()));
    }
    if sha256_hex(&out) != first.meta.bundle_sha256 {
        return Err(AppError::ValidationMsg(
            "整包校验失败，数据可能不完整或被篡改".into(),
        ));
    }
    Ok(out)
}

/// 远端一个快照的概览。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSnapshot {
    pub snapshot_id: String,
    pub total: usize,
    pub have: usize,
    pub complete: bool,
    pub bundle_len: u64,
    /// IMAP INTERNALDATE（毫秒）；用于排序与展示「何时备份」。缺失为 0。
    pub date_ms: i64,
}

/// 保留策略：给定按 `date_ms` 新→旧排序的快照，返回应删除的 snapshotId（保留前 keep 个）。
pub fn select_to_delete(snapshots: &[RemoteSnapshot], keep: usize) -> Vec<String> {
    snapshots
        .iter()
        .skip(keep)
        .map(|s| s.snapshot_id.clone())
        .collect()
}

// ---------------------------------------------------------------------------
// 配置持久化（settings 表；不含授权码）
// ---------------------------------------------------------------------------

const CFG_KEY: &str = "backup_config";

/// 读取备份配置；缺省返回默认（关闭、仅本地）。
pub fn load_config(conn: &rusqlite::Connection) -> Result<BackupConfig, AppError> {
    let mut stmt = conn
        .prepare("SELECT value_json FROM settings WHERE key=?1")
        .map_err(|e| AppError::Internal(format!("cfg stmt: {e}")))?;
    let row: Option<String> = stmt
        .query_map([CFG_KEY], |r| r.get::<_, String>(0))
        .map_err(|e| AppError::Internal(format!("cfg query: {e}")))?
        .next()
        .transpose()
        .map_err(|e| AppError::Internal(format!("cfg row: {e}")))?;
    match row {
        Some(j) => {
            serde_json::from_str(&j).map_err(|e| AppError::Internal(format!("cfg parse: {e}")))
        }
        None => Ok(BackupConfig::default()),
    }
}

/// 保存备份配置（不含授权码）。
pub fn save_config(conn: &rusqlite::Connection, cfg: &BackupConfig) -> Result<(), AppError> {
    let json =
        serde_json::to_string(cfg).map_err(|e| AppError::Internal(format!("cfg enc: {e}")))?;
    conn.execute(
        "INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?1,?2,?3)",
        rusqlite::params![CFG_KEY, json, crate::time::now_ms()],
    )
    .map_err(|e| AppError::Internal(format!("cfg save: {e}")))?;
    Ok(())
}

const OBJ_INDEX_KEY: &str = "cloud_obj_index";

/// 读取本地已上传对象 hash 索引（缺省空集）。
pub fn load_obj_index(conn: &rusqlite::Connection) -> std::collections::HashSet<String> {
    let row: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key=?1",
            [OBJ_INDEX_KEY],
            |r| r.get(0),
        )
        .unwrap_or(None);
    match row {
        Some(j) => serde_json::from_str::<Vec<String>>(&j)
            .map(|v| v.into_iter().collect())
            .unwrap_or_default(),
        None => std::collections::HashSet::new(),
    }
}

/// 保存本地对象 hash 索引。
pub fn save_obj_index(
    conn: &rusqlite::Connection,
    set: &std::collections::HashSet<String>,
) -> Result<(), AppError> {
    let mut v: Vec<String> = set.iter().cloned().collect();
    v.sort();
    let json =
        serde_json::to_string(&v).map_err(|e| AppError::Internal(format!("idx enc: {e}")))?;
    conn.execute(
        "INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?1,?2,?3)",
        rusqlite::params![OBJ_INDEX_KEY, json, crate::time::now_ms()],
    )
    .map_err(|e| AppError::Internal(format!("idx save: {e}")))?;
    Ok(())
}

/// 清空本地对象索引（彻底清理云端后调用，令下次全量重传）。
pub fn clear_obj_index(conn: &rusqlite::Connection) -> Result<(), AppError> {
    conn.execute("DELETE FROM settings WHERE key=?1", [OBJ_INDEX_KEY])
        .map_err(|e| AppError::Internal(format!("idx clear: {e}")))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// 凭据（keyring，授权码绝不入配置/日志）
// ---------------------------------------------------------------------------

#[cfg(not(target_os = "android"))]
pub fn set_auth_code(email: &str, code: &str) -> Result<(), AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, email)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    entry
        .set_password(code)
        .map_err(|e| AppError::Internal(format!("keyring set: {e}")))?;
    Ok(())
}

#[cfg(not(target_os = "android"))]
pub fn get_auth_code(email: &str) -> Result<Option<String>, AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, email)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    match entry.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Internal(format!("keyring get: {e}"))),
    }
}

#[cfg(not(target_os = "android"))]
pub fn has_auth_code(email: &str) -> bool {
    matches!(get_auth_code(email), Ok(Some(_)))
}

#[cfg(not(target_os = "android"))]
pub fn clear_auth_code(email: &str) -> Result<(), AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, email)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    match entry.delete_password() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Internal(format!("keyring del: {e}"))),
    }
}

/// 持久模式下备份口令在 keyring 中的账号名（与授权码分开存放）。
#[cfg(not(target_os = "android"))]
const PW_ACCOUNT: &str = "backup-password";

/// 保存备份口令到系统安全区（持久模式）。
#[cfg(not(target_os = "android"))]
pub fn set_backup_password(pw: &str) -> Result<(), AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, PW_ACCOUNT)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    entry
        .set_password(pw)
        .map_err(|e| AppError::Internal(format!("keyring set: {e}")))?;
    Ok(())
}

/// 从系统安全区读取备份口令（持久模式）；无则 None。
#[cfg(not(target_os = "android"))]
pub fn get_backup_password() -> Result<Option<String>, AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, PW_ACCOUNT)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    match entry.get_password() {
        Ok(v) if !v.is_empty() => Ok(Some(v)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Internal(format!("keyring get: {e}"))),
    }
}

/// 是否已在安全区保存备份口令。
#[cfg(not(target_os = "android"))]
pub fn has_backup_password() -> bool {
    matches!(get_backup_password(), Ok(Some(_)))
}

/// 清除安全区中的备份口令（切换到一次性模式时调用）。
#[cfg(not(target_os = "android"))]
pub fn clear_backup_password() -> Result<(), AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, PW_ACCOUNT)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    match entry.delete_password() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Internal(format!("keyring del: {e}"))),
    }
}

/// 云端配置镜像账号（存非机密元数据，供卸载重装后自动恢复配置）。
#[cfg(not(target_os = "android"))]
const CFG_ACCOUNT: &str = "config";

/// 把云端配置镜像到系统安全区（Windows 凭据管理器不随应用卸载清除）。
#[cfg(not(target_os = "android"))]
pub fn save_config_mirror(cfg: &BackupConfig) {
    if let Ok(json) = serde_json::to_string(cfg) {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, CFG_ACCOUNT) {
            let _ = entry.set_password(&json);
        }
    }
}

/// 读取镜像配置（无/损坏返回 None）。
#[cfg(not(target_os = "android"))]
pub fn load_config_mirror() -> Option<BackupConfig> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, CFG_ACCOUNT).ok()?;
    let json = entry.get_password().ok()?;
    serde_json::from_str(&json).ok()
}

/// 解析本次操作应使用的口令：优先用传入值（一次性模式弹窗），
/// 为空则回退读取安全区（持久模式）；都没有则报错引导设置。
pub fn resolve_password(provided: &str) -> Result<String, AppError> {
    if !provided.is_empty() {
        return Ok(provided.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        get_backup_password()?
            .ok_or_else(|| AppError::Validation("尚未设置备份口令，请先在「安全与加密」中设置"))
    }
    #[cfg(target_os = "android")]
    {
        get_backup_password()?
            .ok_or_else(|| AppError::Validation("尚未设置备份口令，请先在「备份与云存储」中设置"))
    }
}

// ---------------------------------------------------------------------------
// 网络 I/O（IMAP / SMTP）——仅在 network_allowed 且用户填了授权码时执行
// ---------------------------------------------------------------------------

#[cfg(not(target_os = "android"))]
type ImapSession = imap::Session<native_tls::TlsStream<std::net::TcpStream>>;

#[cfg(target_os = "android")]
type ImapSession = imap::Session<RustlsStream>;

fn require_net(cfg: &BackupConfig) -> Result<(), AppError> {
    if !cfg.enabled {
        return Err(AppError::Validation(
            "云端备份未启用：请在「备份与云存储 → 云端备份」打开「启用云端备份」并保存",
        ));
    }
    if !matches!(cfg.provider.as_str(), "imap" | "smtp") {
        return Err(AppError::Validation(
            "传输通道当前为「仅本地」，不会联网；请在高级配置里改选 IMAP",
        ));
    }
    cfg.validate()?;
    Ok(())
}

#[cfg(not(target_os = "android"))]
fn imap_login(cfg: &BackupConfig, auth: &str) -> Result<ImapSession, AppError> {
    let tls = native_tls::TlsConnector::new()
        .map_err(|e| AppError::NetworkMsg(format!("无法初始化安全连接(TLS)：{e}")))?;
    let client = imap::connect(
        (cfg.imap_host.as_str(), cfg.imap_port),
        cfg.imap_host.as_str(),
        &tls,
    )
    .map_err(|e| {
        AppError::NetworkMsg(format!(
            "无法连接到 {}:{}，请检查网络/防火墙/代理以及 IMAP 服务器地址与端口（QQ 邮箱通常为 imap.qq.com:993）。原因：{e}",
            cfg.imap_host, cfg.imap_port
        ))
    })?;
    client.login(cfg.email.as_str(), auth).map_err(|(e, _c)| {
        AppError::NetworkMsg(format!(
            "认证失败：请确认邮箱地址正确，且使用 QQ 邮箱的 IMAP/SMTP「授权码」（不是登录密码），并已在设置中开启 IMAP 服务。原因：{e}"
        ))
    })
}

#[cfg(target_os = "android")]
type RustlsStream = rustls::StreamOwned<rustls::ClientConnection, std::net::TcpStream>;

#[cfg(target_os = "android")]
fn imap_login(cfg: &BackupConfig, auth: &str) -> Result<ImapSession, AppError> {
    use rustls::pki_types::ServerName;
    use rustls::{ClientConfig, ClientConnection, RootCertStore, StreamOwned};
    use std::net::TcpStream;
    use std::sync::Arc;
    use std::time::Duration;

    let tcp = TcpStream::connect((cfg.imap_host.as_str(), cfg.imap_port)).map_err(|e| {
        AppError::NetworkMsg(format!(
            "无法连接到 {}:{}，请检查网络/防火墙/代理以及 IMAP 服务器地址与端口（QQ 邮箱通常为 imap.qq.com:993）。原因：{e}",
            cfg.imap_host, cfg.imap_port
        ))
    })?;
    let _ = tcp.set_read_timeout(Some(Duration::from_secs(60)));
    let _ = tcp.set_write_timeout(Some(Duration::from_secs(60)));

    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let provider = rustls::crypto::ring::default_provider();
    let client_config = ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|e| AppError::NetworkMsg(format!("无法初始化安全连接(TLS)：{e}")))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let name = ServerName::try_from(cfg.imap_host.clone())
        .map_err(|e| AppError::NetworkMsg(format!("服务器域名无效：{e}")))?;
    let conn = ClientConnection::new(Arc::new(client_config), name)
        .map_err(|e| AppError::NetworkMsg(format!("无法初始化安全连接(TLS)：{e}")))?;
    let stream = StreamOwned::new(conn, tcp);

    let mut client = imap::Client::new(stream);
    client
        .read_greeting()
        .map_err(|e| AppError::NetworkMsg(format!("读取服务器问候失败：{e}")))?;
    let session = client.login(cfg.email.as_str(), auth).map_err(|(e, _c)| {
        AppError::NetworkMsg(format!(
            "认证失败：请确认邮箱地址正确，且使用 QQ 邮箱的 IMAP/SMTP「授权码」（不是登录密码），并已在设置中开启 IMAP 服务。原因：{e}"
        ))
    })?;
    Ok(session)
}

/// 确保专用文件夹存在（已存在则忽略），并 SELECT 之。
fn ensure_folder(sess: &mut ImapSession, folder: &str) -> Result<(), AppError> {
    // 先尝试直接选择；不存在则创建后再选。文件夹名建议用 ASCII（如 PureNote），
    // 中文邮箱名需 modified-UTF-7，部分服务器（含 QQ）会拒绝导致“文件夹不存在”。
    if sess.select(folder).is_ok() {
        return Ok(());
    }
    sess.create(folder).map_err(|e| {
        AppError::NetworkMsg(format!(
            "无法创建备份文件夹「{folder}」（建议使用英文/数字名，如 PureNote）：{e}"
        ))
    })?;
    sess.select(folder)
        .map_err(|e| AppError::NetworkMsg(format!("无法打开备份文件夹「{folder}」：{e}")))?;
    Ok(())
}

// ================= v2 对象寻址增量云备份 =================
// 思路：把备份 ZIP 拆成「成员对象」，每个对象按内容 sha256 命名上传；已存在（本地索引命中）
// 的对象跳过，只传新增/变更对象（媒体不变则不传），再传一份清单(manifest)引用这些对象。
// 恢复时按清单取回全部对象、重建 ZIP，复用既有解密/导入逻辑。加密包媒体密文已改为确定性，
// 故未变媒体跨备份稳定、可去重。

/// ZIP 成员（对象）：名称、内容 sha256、原始字节。
pub struct BundleMember {
    pub name: String,
    pub hash: String,
    pub bytes: Vec<u8>,
}

/// 清单里对某成员的引用。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberRef {
    pub name: String,
    pub hash: String,
    pub size: u64,
}

/// 快照清单：引用哪些成员对象。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub snapshot_id: String,
    pub encrypted: bool,
    pub members: Vec<MemberRef>,
    pub bundle_len: u64,
}

/// 清单邮件主题：`<prefix> MANIFEST <snapshotId>`。
pub fn manifest_subject(prefix: &str, snapshot_id: &str) -> String {
    format!("{prefix} MANIFEST {snapshot_id}")
}

/// 解析清单主题，返回 snapshotId；非清单返回 None。
pub fn parse_manifest_subject(prefix: &str, subject: &str) -> Option<String> {
    let rest = subject.strip_prefix(prefix)?.strip_prefix(" MANIFEST ")?;
    let sid = rest.trim();
    if sid.is_empty() || sid.contains(' ') {
        None
    } else {
        Some(sid.to_string())
    }
}

/// 从 ZIP 字节枚举成员（名称、内容 sha256、原始字节）。
pub fn enumerate_members(zip_bytes: &[u8]) -> Result<Vec<BundleMember>, AppError> {
    use std::io::Read;
    let mut cur = std::io::Cursor::new(zip_bytes);
    let mut ar = zip::ZipArchive::new(&mut cur)
        .map_err(|e| AppError::ValidationMsg(format!("打开备份包失败: {e}")))?;
    let names: Vec<String> = ar.file_names().map(|s| s.to_string()).collect();
    let mut out = Vec::new();
    for name in names {
        let mut f = ar
            .by_name(&name)
            .map_err(|e| AppError::Internal(format!("zip member {name}: {e}")))?;
        let mut buf = Vec::new();
        f.read_to_end(&mut buf)
            .map_err(|e| AppError::Internal(format!("zip read: {e}")))?;
        let hash = sha256_hex(&buf);
        out.push(BundleMember {
            name,
            hash,
            bytes: buf,
        });
    }
    Ok(out)
}

/// 由成员重建 ZIP 字节（Stored；恢复端按名读取）。
pub fn rebuild_zip(members: &[(String, Vec<u8>)]) -> Result<Vec<u8>, AppError> {
    use std::io::{Cursor, Write};
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};
    let mut buf = Cursor::new(Vec::new());
    {
        let mut zw = ZipWriter::new(&mut buf);
        let opt = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        for (name, bytes) in members {
            zw.start_file(name.as_str(), opt)
                .map_err(|e| AppError::Internal(format!("zip start: {e}")))?;
            zw.write_all(bytes)
                .map_err(|e| AppError::Internal(format!("zip write: {e}")))?;
        }
        zw.finish()
            .map_err(|e| AppError::Internal(format!("zip finish: {e}")))?;
    }
    Ok(buf.into_inner())
}

/// 计划上传：返回 hash 不在 `known` 集合中的成员索引。
pub fn plan_upload(
    members: &[BundleMember],
    known: &std::collections::HashSet<String>,
) -> Vec<usize> {
    members
        .iter()
        .enumerate()
        .filter(|(_, m)| !known.contains(&m.hash))
        .map(|(i, _)| i)
        .collect()
}

/// 上传回执。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransmitReport {
    pub snapshot_id: String,
    pub provider_used: String,
    pub parts: usize,
    pub bytes: u64,
    pub uploaded: usize,
    pub skipped: usize,
}

/// 增量上传：枚举成员 → 只上传未存在的对象 → 上传清单 → 保留策略。
/// `known`＝本地已上传对象 hash 集合；返回回执 + 本次新增 hash（供上层持久化索引）。
pub fn upload_incremental(
    cfg: &BackupConfig,
    auth: &str,
    bundle: &[u8],
    known: &std::collections::HashSet<String>,
    mut on_progress: impl FnMut(usize, usize),
) -> Result<(TransmitReport, Vec<String>), AppError> {
    require_net(cfg)?;
    // v2 增量依赖 IMAP 的 APPEND/SEARCH/FETCH（SMTP 无法检索/取回对象），统一走 IMAP 通道。
    let members = enumerate_members(bundle)?;
    let snapshot_id = uuid::Uuid::new_v4().simple().to_string();
    let encrypted = members.iter().any(|m| m.name == "header.json");
    let total_size: u64 = members.iter().map(|m| m.bytes.len() as u64).sum();
    let refs: Vec<MemberRef> = members
        .iter()
        .map(|m| MemberRef {
            name: m.name.clone(),
            hash: m.hash.clone(),
            size: m.bytes.len() as u64,
        })
        .collect();
    let manifest = Manifest {
        snapshot_id: snapshot_id.clone(),
        encrypted,
        members: refs,
        bundle_len: total_size,
    };

    let to_upload = plan_upload(&members, known);
    let total_units = to_upload.len() + 1; // +1 清单
    let mut done = 0usize;
    let mut parts = 0usize;
    let mut new_hashes: Vec<String> = Vec::new();

    let mut client = imap_login(cfg, auth)?;
    ensure_folder(&mut client, &cfg.folder)?;
    for &idx in &to_upload {
        let m = &members[idx];
        let mlen = m.bytes.len() as u64;
        for sh in shard_bytes(&m.bytes, cfg.max_shard_bytes) {
            let subject = make_subject(&cfg.prefix, &m.hash, sh.index, sh.total, &m.hash, mlen);
            let raw = render_message(&cfg.email, &subject, &sh.data);
            client
                .append(&cfg.folder, &raw)
                .map_err(|e| AppError::NetworkMsg(format!("imap append: {e}")))?;
            parts += 1;
        }
        new_hashes.push(m.hash.clone());
        done += 1;
        on_progress(done, total_units);
    }
    let mj = serde_json::to_vec(&manifest)
        .map_err(|e| AppError::Internal(format!("manifest enc: {e}")))?;
    let mraw = render_message(
        &cfg.email,
        &manifest_subject(&cfg.prefix, &snapshot_id),
        &mj,
    );
    client
        .append(&cfg.folder, &mraw)
        .map_err(|e| AppError::NetworkMsg(format!("imap append manifest: {e}")))?;
    done += 1;
    on_progress(done, total_units);
    let _ = client.logout();

    if let Err(e) = apply_retention(cfg, auth) {
        tracing::warn!("retention failed (non-fatal): {e}");
    }

    Ok((
        TransmitReport {
            snapshot_id,
            provider_used: "imap".to_string(),
            parts,
            bytes: total_size,
            uploaded: to_upload.len(),
            skipped: members.len() - to_upload.len(),
        },
        new_hashes,
    ))
}

/// header-only 抓取里没有 base64 正文；构造一个「仅 Subject」可被 decode_message 解析的伪消息。
fn raw_with_stub(header_bytes: &[u8]) -> Vec<u8> {
    let mut v = header_bytes.to_vec();
    v.extend_from_slice(b"\r\n\r\n");
    v
}

/// 云端索引：清单 (uid, snapshotId, date) 与 对象 hash → 分片 uid 列表。
struct CloudIndex {
    manifests: Vec<(u32, String, i64)>,
    objects: std::collections::HashMap<String, Vec<u32>>,
}

/// 取一封邮件完整正文，解码为 (subject, body)。
fn fetch_body(client: &mut ImapSession, uid: u32) -> Option<(String, Vec<u8>)> {
    let fetches = client
        .uid_fetch(uid.to_string().as_str(), "(BODY.PEEK[])")
        .ok()?;
    for f in fetches.iter() {
        if let Some(sd) = decode_message(f.body().unwrap_or(&[])) {
            return Some(sd);
        }
    }
    None
}

/// 取某 uid 的清单正文并解析（校验其 snapshotId 匹配）。
fn fetch_manifest(
    client: &mut ImapSession,
    uid: u32,
    prefix: &str,
    expect_sid: &str,
) -> Option<Manifest> {
    let (subject, data) = fetch_body(client, uid)?;
    if parse_manifest_subject(prefix, &subject).as_deref() != Some(expect_sid) {
        return None;
    }
    serde_json::from_slice::<Manifest>(&data).ok()
}

/// 一次扫描建立云端索引：`uid_search("ALL")` + 逐封抓 header 分类。
/// 不使用 QQ 不可靠的 SUBJECT 搜索——这是「能上传却列不到备份」的根因。
fn scan_index(client: &mut ImapSession, prefix: &str) -> Result<CloudIndex, AppError> {
    let uids: Vec<u32> = client
        .uid_search("ALL")
        .map_err(|e| AppError::NetworkMsg(format!("imap search: {e}")))?
        .into_iter()
        .collect();
    let mut manifests: Vec<(u32, String, i64)> = Vec::new();
    let mut objects: std::collections::HashMap<String, Vec<u32>> = std::collections::HashMap::new();
    for uid in uids {
        let fetches = client
            .uid_fetch(
                uid.to_string().as_str(),
                "(BODY.PEEK[HEADER.FIELDS (SUBJECT)] INTERNALDATE)",
            )
            .map_err(|e| AppError::NetworkMsg(format!("imap fetch: {e}")))?;
        for f in fetches.iter() {
            let date_ms = f.internal_date().map(|d| d.timestamp_millis()).unwrap_or(0);
            let raw = f.header().unwrap_or(&[]).to_vec();
            if let Some((subject, _)) = decode_message(&raw_with_stub(&raw)) {
                if let Some(sid) = parse_manifest_subject(prefix, &subject) {
                    manifests.push((uid, sid, date_ms));
                } else if let Some(meta) = parse_subject(prefix, &subject) {
                    objects.entry(meta.snapshot_id).or_default().push(uid);
                }
            }
        }
    }
    Ok(CloudIndex { manifests, objects })
}

/// 列出远端快照（读清单 + 判定对象完整性），按日期新→旧。
pub fn list_remote(cfg: &BackupConfig, auth: &str) -> Result<Vec<RemoteSnapshot>, AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    if client.select(&cfg.folder).is_err() {
        let _ = client.logout();
        return Ok(Vec::new());
    }
    let idx = scan_index(&mut client, &cfg.prefix)?;
    let mut out: Vec<RemoteSnapshot> = Vec::new();
    for (uid, sid, date_ms) in &idx.manifests {
        if let Some(m) = fetch_manifest(&mut client, *uid, &cfg.prefix, sid) {
            let total = m.members.len();
            let have = m
                .members
                .iter()
                .filter(|r| idx.objects.contains_key(&r.hash))
                .count();
            out.push(RemoteSnapshot {
                snapshot_id: sid.clone(),
                total,
                have,
                complete: total > 0 && have >= total,
                bundle_len: m.bundle_len,
                date_ms: *date_ms,
            });
        }
    }
    let _ = client.logout();
    out.sort_by(|a, b| b.date_ms.cmp(&a.date_ms));
    Ok(out)
}

/// 下载指定快照：扫描索引 → 取清单 → 按 UID 取回全部对象 → 重建 ZIP 字节。
pub fn fetch_bundle(
    cfg: &BackupConfig,
    auth: &str,
    snapshot_id: &str,
) -> Result<Vec<u8>, AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    client
        .select(&cfg.folder)
        .map_err(|e| AppError::NetworkMsg(format!("imap select: {e}")))?;
    let idx = scan_index(&mut client, &cfg.prefix)?;
    let muid = idx
        .manifests
        .iter()
        .find(|(_, sid, _)| sid == snapshot_id)
        .map(|(uid, _, _)| *uid)
        .ok_or(AppError::NotFound {
            what: "cloud manifest",
        })?;
    let manifest = fetch_manifest(&mut client, muid, &cfg.prefix, snapshot_id)
        .ok_or(AppError::Validation("清单解析失败，云端数据可能不完整"))?;
    let mut members: Vec<(String, Vec<u8>)> = Vec::new();
    for r in &manifest.members {
        let uids = idx.objects.get(&r.hash).cloned().unwrap_or_default();
        let mut parts: Vec<Part> = Vec::new();
        for uid in uids {
            if let Some((subject, data)) = fetch_body(&mut client, uid) {
                if let Some(meta) = parse_subject(&cfg.prefix, &subject) {
                    if meta.snapshot_id == r.hash {
                        parts.push(Part { meta, data });
                    }
                }
            }
        }
        let bytes = reassemble(&parts)
            .map_err(|e| AppError::ValidationMsg(format!("对象 {} 取回不完整：{e:?}", r.hash)))?;
        members.push((r.name.clone(), bytes));
    }
    let _ = client.logout();
    rebuild_zip(&members)
}

/// 删除指定快照的清单，并回收不再被引用的孤儿对象。返回删除的邮件数。
pub fn delete_remote(cfg: &BackupConfig, auth: &str, snapshot_id: &str) -> Result<usize, AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    if client.select(&cfg.folder).is_err() {
        let _ = client.logout();
        return Ok(0);
    }
    let idx = scan_index(&mut client, &cfg.prefix)?;
    let mut n = 0usize;
    for (uid, _sid, _) in idx
        .manifests
        .iter()
        .filter(|(_, sid, _)| sid == snapshot_id)
    {
        let _ = client.uid_store(uid.to_string(), "+FLAGS (\\Deleted)");
        n += 1;
    }
    // 保留清单引用的对象集合
    let mut referenced: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (uid, sid, _) in idx
        .manifests
        .iter()
        .filter(|(_, sid, _)| sid != snapshot_id)
    {
        if let Some(m) = fetch_manifest(&mut client, *uid, &cfg.prefix, sid) {
            for r in &m.members {
                referenced.insert(r.hash.clone());
            }
        }
    }
    for (hash, uids) in &idx.objects {
        if !referenced.contains(hash) {
            for uid in uids {
                let _ = client.uid_store(uid.to_string(), "+FLAGS (\\Deleted)");
                n += 1;
            }
        }
    }
    if n > 0 {
        let _ = client.expunge();
    }
    let _ = client.logout();
    Ok(n)
}

/// 应用保留策略：删除超出 keep_snapshots 的旧快照（含 GC）。
pub fn apply_retention(cfg: &BackupConfig, auth: &str) -> Result<usize, AppError> {
    prune_remote(cfg, auth, cfg.keep_snapshots)
}

/// 清理旧快照：只保留最新 `keep` 份，删除其余（含 GC）。返回删除的邮件数。
pub fn prune_remote(cfg: &BackupConfig, auth: &str, keep: usize) -> Result<usize, AppError> {
    require_net(cfg)?;
    let snaps = list_remote(cfg, auth)?;
    let to_del = select_to_delete(&snaps, keep);
    let mut removed = 0;
    for id in to_del {
        removed += delete_remote(cfg, auth, &id).unwrap_or(0);
    }
    Ok(removed)
}

/// 彻底清理：删除本文件夹内所有本应用备份邮件（清单 + 对象），返回删除数。
pub fn prune_all_remote(cfg: &BackupConfig, auth: &str) -> Result<usize, AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    if client.select(&cfg.folder).is_err() {
        let _ = client.logout();
        return Ok(0);
    }
    let idx = scan_index(&mut client, &cfg.prefix)?;
    let mut n = 0usize;
    for (uid, _, _) in &idx.manifests {
        let _ = client.uid_store(uid.to_string(), "+FLAGS (\\Deleted)");
        n += 1;
    }
    for uids in idx.objects.values() {
        for uid in uids {
            let _ = client.uid_store(uid.to_string(), "+FLAGS (\\Deleted)");
            n += 1;
        }
    }
    if n > 0 {
        let _ = client.expunge();
    }
    let _ = client.logout();
    Ok(n)
}

/// 连接自检：登录 + 打开/创建文件夹。
pub fn test_connection(cfg: &BackupConfig, auth: &str) -> Result<(), AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    ensure_folder(&mut client, &cfg.folder)?;
    let _ = client.logout();
    Ok(())
}

// ---------------------------------------------------------------------------
// 移动端（安卓）凭据：无系统 keyring，改用应用私有目录内的 JSON 文件存储
// （授权码 / 备份口令 / 配置镜像）。文件位于沙盒数据目录，随应用卸载删除；绝不写日志。
// ---------------------------------------------------------------------------
#[cfg(target_os = "android")]
mod cloud_store {
    use super::*;
    use std::collections::HashMap;

    #[derive(Default, Serialize, Deserialize)]
    struct Secrets {
        auth: HashMap<String, String>,
        password: Option<String>,
        config: Option<BackupConfig>,
    }

    fn path() -> Option<std::path::PathBuf> {
        CLOUD_DIR.get().map(|d| d.join("secrets.json"))
    }
    fn load() -> Secrets {
        path()
            .and_then(|p| std::fs::read(&p).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }
    fn save(s: &Secrets) -> Result<(), AppError> {
        let p = path().ok_or_else(|| AppError::Internal("云凭据目录未初始化".to_string()))?;
        let b =
            serde_json::to_vec(s).map_err(|e| AppError::Internal(format!("enc secrets: {e}")))?;
        std::fs::write(&p, b).map_err(|e| AppError::Internal(format!("write secrets: {e}")))?;
        Ok(())
    }

    pub fn set_auth_code(email: &str, code: &str) -> Result<(), AppError> {
        let mut s = load();
        s.auth.insert(email.to_string(), code.to_string());
        save(&s)
    }
    pub fn get_auth_code(email: &str) -> Result<Option<String>, AppError> {
        Ok(load().auth.get(email).cloned())
    }
    pub fn has_auth_code(email: &str) -> bool {
        load().auth.contains_key(email)
    }
    pub fn clear_auth_code(email: &str) -> Result<(), AppError> {
        let mut s = load();
        s.auth.remove(email);
        save(&s)
    }
    pub fn set_backup_password(pw: &str) -> Result<(), AppError> {
        let mut s = load();
        s.password = Some(pw.to_string());
        save(&s)
    }
    pub fn get_backup_password() -> Result<Option<String>, AppError> {
        Ok(load().password)
    }
    pub fn has_backup_password() -> bool {
        load().password.is_some()
    }
    pub fn clear_backup_password() -> Result<(), AppError> {
        let mut s = load();
        s.password = None;
        save(&s)
    }
    pub fn save_config_mirror(cfg: &BackupConfig) {
        let mut s = load();
        s.config = Some(cfg.clone());
        let _ = save(&s);
    }
    pub fn load_config_mirror() -> Option<BackupConfig> {
        load().config
    }
}
#[cfg(target_os = "android")]
pub use cloud_store::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_local_only_zero_egress() {
        let c = BackupConfig::default();
        assert!(!c.enabled, "备份默认关闭");
        assert_eq!(c.provider, "local");
        assert!(!network_allowed(&c), "默认配置必须零外联");
    }

    #[test]
    fn network_requires_enabled_and_mail_provider() {
        assert!(!network_allowed(&BackupConfig {
            enabled: true,
            provider: "local".into(),
            ..Default::default()
        }));
        assert!(network_allowed(&BackupConfig {
            enabled: true,
            provider: "imap".into(),
            ..Default::default()
        }));
    }

    #[test]
    fn transmit_short_circuits_when_disabled_never_networks() {
        // 关闭状态：upload_incremental 必须在任何网络前返回可操作的校验错误。
        let c = BackupConfig::default();
        let err = upload_incremental(&c, "x", b"data", &Default::default(), |_, _| {}).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[test]
    fn shard_roundtrip_sizes() {
        let data: Vec<u8> = (0..10_000).map(|i| (i % 251) as u8).collect();
        let shards = shard_bytes(&data, 3000);
        assert_eq!(shards.len(), 4);
        for (i, s) in shards.iter().enumerate() {
            assert_eq!(s.index, i + 1);
            assert_eq!(s.total, 4);
        }
        let joined: Vec<u8> = shards.iter().flat_map(|s| s.data.clone()).collect();
        assert_eq!(joined, data);
    }

    #[test]
    fn shard_empty_yields_single() {
        let shards = shard_bytes(&[], 1024);
        assert_eq!(shards.len(), 1);
        assert_eq!(shards[0].total, 1);
        assert!(shards[0].data.is_empty());
    }

    #[test]
    fn subject_roundtrip() {
        let sha = sha256_hex(b"hello");
        let subj = make_subject("purenote", "abc123", 2, 5, &sha, 999);
        let m = parse_subject("purenote", &subj).unwrap();
        assert_eq!(m.snapshot_id, "abc123");
        assert_eq!(m.index, 2);
        assert_eq!(m.total, 5);
        assert_eq!(m.bundle_len, 999);
        assert_eq!(m.bundle_sha256, sha);
        // 其它前缀 / 非本应用邮件 → None
        assert!(parse_subject("other", &subj).is_none());
        assert!(parse_subject("purenote", "random subject").is_none());
    }

    #[test]
    fn message_render_decode_roundtrip() {
        let data = vec![7u8; 5000];
        let subj = make_subject(
            "purenote",
            "snap",
            1,
            1,
            &sha256_hex(&data),
            data.len() as u64,
        );
        let raw = render_message("me@qq.com", &subj, &data);
        let (got_subject, got_body) = decode_message(&raw).unwrap();
        assert_eq!(got_subject, subj);
        assert_eq!(got_body, data);
    }

    #[test]
    fn reassemble_ok_and_missing() {
        let data: Vec<u8> = (0..7000).map(|i| (i % 253) as u8).collect();
        let sha = sha256_hex(&data);
        let shards = shard_bytes(&data, 2000);
        let parts: Vec<Part> = shards
            .iter()
            .map(|s| Part {
                meta: SubjectMeta {
                    snapshot_id: "snap".into(),
                    index: s.index,
                    total: s.total,
                    bundle_sha256: sha.clone(),
                    bundle_len: data.len() as u64,
                },
                data: s.data.clone(),
            })
            .collect();
        assert_eq!(reassemble(&parts).unwrap(), data);

        // 缺一片 → 报错
        let mut missing = parts.clone();
        missing.remove(1);
        assert!(reassemble(&missing).is_err());

        // 篡改 → sha 不符
        let mut tampered = parts;
        tampered[0].data[0] ^= 0xff;
        assert!(reassemble(&tampered).is_err());
    }

    #[test]
    fn retention_keeps_newest() {
        let snaps = vec![
            RemoteSnapshot {
                snapshot_id: "new".into(),
                total: 1,
                have: 1,
                complete: true,
                bundle_len: 1,
                date_ms: 300,
            },
            RemoteSnapshot {
                snapshot_id: "mid".into(),
                total: 1,
                have: 1,
                complete: true,
                bundle_len: 1,
                date_ms: 200,
            },
            RemoteSnapshot {
                snapshot_id: "old".into(),
                total: 1,
                have: 1,
                complete: true,
                bundle_len: 1,
                date_ms: 100,
            },
        ];
        let del = select_to_delete(&snaps, 2);
        assert_eq!(del, vec!["old".to_string()]);
        let del0 = select_to_delete(&snaps, 0);
        assert_eq!(del0.len(), 3);
    }

    #[test]
    fn validate_rejects_bad_email() {
        let c = BackupConfig {
            enabled: true,
            provider: "imap".into(),
            email: "not-an-email".into(),
            ..Default::default()
        };
        assert!(c.validate().is_err());
    }

    #[test]
    fn manifest_subject_roundtrip_and_not_object() {
        let s = manifest_subject("purenote", "abc123");
        assert_eq!(
            parse_manifest_subject("purenote", &s).as_deref(),
            Some("abc123")
        );
        // 清单主题不应被对象解析器当成对象分片
        assert!(parse_subject("purenote", &s).is_none());
        // 对象主题不应被清单解析器识别
        let obj = make_subject("purenote", &"a".repeat(64), 1, 1, &"a".repeat(64), 10);
        assert!(parse_manifest_subject("purenote", &obj).is_none());
    }

    #[test]
    fn enumerate_and_rebuild_zip_roundtrip() {
        use std::io::Write;
        use zip::write::SimpleFileOptions;
        use zip::ZipWriter;
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut buf);
            let opt = SimpleFileOptions::default();
            zw.start_file("header.json", opt).unwrap();
            zw.write_all(b"{\"format\":\"purenote.sujianx\"}").unwrap();
            zw.start_file("objects/data.json", opt).unwrap();
            zw.write_all(b"data-bytes").unwrap();
            zw.start_file("objects/img1", opt).unwrap();
            zw.write_all(b"media-1").unwrap();
            zw.finish().unwrap();
        }
        let zip = buf.into_inner();
        let members = enumerate_members(&zip).unwrap();
        assert_eq!(members.len(), 3);
        let rebuilt = rebuild_zip(
            &members
                .iter()
                .map(|m| (m.name.clone(), m.bytes.clone()))
                .collect::<Vec<_>>(),
        )
        .unwrap();
        let members2 = enumerate_members(&rebuilt).unwrap();
        assert_eq!(members2.len(), 3);
        let m1 = members2.iter().find(|m| m.name == "objects/img1").unwrap();
        assert_eq!(m1.bytes, b"media-1");
        assert_eq!(m1.hash, sha256_hex(b"media-1"));
    }

    #[test]
    fn plan_upload_skips_known_hashes() {
        let mk = |name: &str, bytes: &[u8]| BundleMember {
            name: name.into(),
            hash: sha256_hex(bytes),
            bytes: bytes.to_vec(),
        };
        let members = vec![mk("a", b"1"), mk("b", b"2"), mk("c", b"3")];
        let known: std::collections::HashSet<String> =
            [sha256_hex(b"1"), sha256_hex(b"3")].into_iter().collect();
        let to_upload = plan_upload(&members, &known);
        assert_eq!(to_upload, vec![1]); // 仅 b 需上传
    }
}
