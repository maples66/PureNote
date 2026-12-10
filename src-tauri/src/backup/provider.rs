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
const KEYRING_SERVICE: &str = "com.purenote.backup";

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
}

impl Default for BackupConfig {
    fn default() -> Self {
        BackupConfig {
            enabled: false,
            provider: "local".to_string(),
            email: String::new(),
            folder: "素笺备份".to_string(),
            imap_host: "imap.qq.com".to_string(),
            imap_port: 993,
            smtp_host: "smtp.qq.com".to_string(),
            smtp_port: 465,
            prefix: "purenote".to_string(),
            max_shard_bytes: 4 * 1024 * 1024,
            keep_snapshots: 3,
            smtp_fallback: true,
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
    let (head, body) = text.split_once("\r\n\r\n").or_else(|| text.split_once("\n\n"))?;
    let mut subject = None;
    for line in head.split('\n') {
        let line = line.trim_end_matches('\r');
        if let Some(v) = line.strip_prefix("Subject:").or_else(|| line.strip_prefix("subject:")) {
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
        return Err(AppError::ValidationMsg("整包校验失败，数据可能不完整或被篡改".into()));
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
        Some(j) => serde_json::from_str(&j).map_err(|e| AppError::Internal(format!("cfg parse: {e}"))),
        None => Ok(BackupConfig::default()),
    }
}

/// 保存备份配置（不含授权码）。
pub fn save_config(conn: &rusqlite::Connection, cfg: &BackupConfig) -> Result<(), AppError> {
    let json = serde_json::to_string(cfg).map_err(|e| AppError::Internal(format!("cfg enc: {e}")))?;
    conn.execute(
        "INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?1,?2,?3)",
        rusqlite::params![CFG_KEY, json, crate::time::now_ms()],
    )
    .map_err(|e| AppError::Internal(format!("cfg save: {e}")))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// 凭据（keyring，授权码绝不入配置/日志）
// ---------------------------------------------------------------------------

pub fn set_auth_code(email: &str, code: &str) -> Result<(), AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, email)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    entry
        .set_password(code)
        .map_err(|e| AppError::Internal(format!("keyring set: {e}")))?;
    Ok(())
}

pub fn get_auth_code(email: &str) -> Result<Option<String>, AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, email)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    match entry.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Internal(format!("keyring get: {e}"))),
    }
}

pub fn has_auth_code(email: &str) -> bool {
    matches!(get_auth_code(email), Ok(Some(_)))
}

pub fn clear_auth_code(email: &str) -> Result<(), AppError> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, email)
        .map_err(|e| AppError::Internal(format!("keyring entry: {e}")))?;
    match entry.delete_password() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Internal(format!("keyring del: {e}"))),
    }
}

// ---------------------------------------------------------------------------
// 网络 I/O（IMAP / SMTP）——仅在 network_allowed 且用户填了授权码时执行
// ---------------------------------------------------------------------------

type ImapSession = imap::Session<native_tls::TlsStream<std::net::TcpStream>>;

fn require_net(cfg: &BackupConfig) -> Result<(), AppError> {
    if !network_allowed(cfg) {
        return Err(AppError::Offline);
    }
    cfg.validate()?;
    Ok(())
}

fn imap_login(cfg: &BackupConfig, auth: &str) -> Result<ImapSession, AppError> {
    let tls = native_tls::TlsConnector::new()
        .map_err(|e| AppError::Internal(format!("tls connector: {e}")))?;
    let client = imap::connect(
        (cfg.imap_host.as_str(), cfg.imap_port),
        cfg.imap_host.as_str(),
        &tls,
    )
    .map_err(|e| AppError::Internal(format!("imap connect: {e}")))?;
    client
        .login(cfg.email.as_str(), auth)
        .map_err(|(_e, _c)| AppError::Network)
}

/// 确保专用文件夹存在（已存在则忽略），并 SELECT 之。
fn ensure_folder(sess: &mut ImapSession, folder: &str) -> Result<(), AppError> {
    let _ = sess.create(folder); // 已存在会报错，忽略；可用性由 select 验证
    sess.select(folder)
        .map_err(|e| AppError::Internal(format!("imap select: {e}")))?;
    Ok(())
}

/// 上传整包：分片 → IMAP APPEND（失败且允许则 SMTP 兜底）→ 应用保留策略。
pub fn transmit(cfg: &BackupConfig, auth: &str, bundle: &[u8]) -> Result<TransmitReport, AppError> {
    require_net(cfg)?;
    let snapshot_id = uuid::Uuid::new_v4().simple().to_string();
    let sha = sha256_hex(bundle);
    let len = bundle.len() as u64;
    let shards = shard_bytes(bundle, cfg.max_shard_bytes);

    let mut used = "imap";
    let appended;

    // 1) IMAP APPEND 主路径
    let imap_result = (|| -> Result<usize, AppError> {
        let mut client = imap_login(cfg, auth)?;
        ensure_folder(&mut client, &cfg.folder)?;
        let mut n = 0;
        for sh in &shards {
            let subject =
                make_subject(&cfg.prefix, &snapshot_id, sh.index, sh.total, &sha, len);
            let raw = render_message(&cfg.email, &subject, &sh.data);
            client
                .append(&cfg.folder, &raw)
                .map_err(|e| AppError::Internal(format!("imap append: {e}")))?;
            n += 1;
        }
        let _ = client.logout();
        Ok(n)
    })();

    match imap_result {
        Ok(n) => {
            appended = n;
        }
        Err(imap_err) => {
            // 2) SMTP 兜底
            if !(cfg.smtp_fallback || cfg.provider == "smtp") {
                return Err(imap_err);
            }
            used = "smtp";
            smtp_send_all(cfg, auth, &snapshot_id, &shards, &sha, len)?;
            appended = shards.len();
        }
    }

    // 3) 保留策略（仅 IMAP 通道可删；SMTP 兜底不在此删除，留待下次 IMAP 整理）
    if used == "imap" {
        if let Err(e) = apply_retention(cfg, auth) {
            tracing::warn!("retention failed (non-fatal): {e}");
        }
    }

    Ok(TransmitReport {
        snapshot_id,
        provider_used: used.to_string(),
        parts: appended,
        bytes: len,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransmitReport {
    pub snapshot_id: String,
    pub provider_used: String,
    pub parts: usize,
    pub bytes: u64,
}

/// SMTP 兜底：把每个分片作为 base64 附件邮件发到自有邮箱（subject 携带元数据）。
fn smtp_send_all(
    cfg: &BackupConfig,
    auth: &str,
    snapshot_id: &str,
    shards: &[Shard],
    sha: &str,
    len: u64,
) -> Result<(), AppError> {
    use lettre::message::{header, Mailbox, SinglePart};
    use lettre::transport::smtp::authentication::Credentials;
    use lettre::{Message, SmtpTransport, Transport};

    let from: Mailbox = cfg
        .email
        .parse()
        .map_err(|_| AppError::Validation("邮箱地址格式无效"))?;
    let ct: header::ContentType = "application/octet-stream".parse().unwrap();
    let creds = Credentials::new(cfg.email.clone(), auth.to_string());
    let builder = if cfg.smtp_port == 465 {
        SmtpTransport::relay(&cfg.smtp_host)
    } else {
        SmtpTransport::starttls_relay(&cfg.smtp_host)
    }
    .map_err(|e| AppError::Internal(format!("smtp relay: {e}")))?;
    let client = builder.credentials(creds).port(cfg.smtp_port).build();

    for sh in shards {
        let subject = make_subject(&cfg.prefix, snapshot_id, sh.index, sh.total, sha, len);
        let b64 = B64.encode(&sh.data);
        let email = Message::builder()
            .from(from.clone())
            .to(from.clone())
            .subject(subject)
            .singlepart(
                SinglePart::builder()
                    .header(ct.clone())
                    .header(header::ContentTransferEncoding::Base64)
                    .body(b64),
            )
            .map_err(|e| AppError::Internal(format!("smtp build: {e}")))?;
        client.send(&email).map_err(|_| AppError::Network)?;
    }
    Ok(())
}

/// 列出远端快照（按日期新→旧）。
pub fn list_remote(cfg: &BackupConfig, auth: &str) -> Result<Vec<RemoteSnapshot>, AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    if client.select(&cfg.folder).is_err() {
        let _ = client.logout();
        return Ok(Vec::new());
    }
    let uids = client
        .uid_search("ALL")
        .map_err(|e| AppError::Internal(format!("imap search: {e}")))?;
    let mut by_snapshot: std::collections::HashMap<String, (usize, usize, u64, i64)> =
        std::collections::HashMap::new();
    if !uids.is_empty() {
        let set = uids.iter().fold(String::new(), |acc, u| {
            if acc.is_empty() {
                u.to_string()
            } else {
                format!("{acc},{u}")
            }
        });
        let fetches = client
            .uid_fetch(set.as_str(), "BODY.PEEK[HEADER.FIELDS (SUBJECT)] INTERNALDATE")
            .map_err(|e| AppError::Internal(format!("imap fetch: {e}")))?;
        for f in fetches.iter() {
            let date_ms = f.internal_date().map(|d| d.timestamp_millis()).unwrap_or(0);
            let raw = f.header().unwrap_or(&[]).to_vec();
            if let Some((subject, _)) = decode_message(&raw_with_stub(&raw)) {
                if let Some(meta) = parse_subject(&cfg.prefix, &subject) {
                    let e = by_snapshot
                        .entry(meta.snapshot_id.clone())
                        .or_insert((0, meta.total, meta.bundle_len, date_ms));
                    e.0 += 1;
                    e.3 = e.3.max(date_ms);
                }
            }
        }
    }
    let _ = client.logout();
    let mut out: Vec<RemoteSnapshot> = by_snapshot
        .into_iter()
        .map(|(snapshot_id, (have, total, bundle_len, date_ms))| RemoteSnapshot {
            snapshot_id,
            total,
            have,
            complete: have >= total,
            bundle_len,
            date_ms,
        })
        .collect();
    out.sort_by(|a, b| b.date_ms.cmp(&a.date_ms));
    Ok(out)
}

/// header-only 抓取里没有 base64 正文；构造一个「仅 Subject」可被 decode_message 解析的伪消息。
fn raw_with_stub(header_bytes: &[u8]) -> Vec<u8> {
    let mut v = header_bytes.to_vec();
    v.extend_from_slice(b"\r\n\r\n");
    v
}

/// 下载并重组指定快照，返回 `.sujianx` 字节。
pub fn fetch_bundle(cfg: &BackupConfig, auth: &str, snapshot_id: &str) -> Result<Vec<u8>, AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    client
        .select(&cfg.folder)
        .map_err(|e| AppError::Internal(format!("imap select: {e}")))?;
    let query = format!("TEXT \"{snapshot_id}\"");
    let uids = client
        .uid_search(&query)
        .map_err(|e| AppError::Internal(format!("imap search: {e}")))?;
    let mut parts: Vec<Part> = Vec::new();
    if !uids.is_empty() {
        let set = uids.iter().fold(String::new(), |acc, u| {
            if acc.is_empty() {
                u.to_string()
            } else {
                format!("{acc},{u}")
            }
        });
        let fetches = client
            .uid_fetch(set.as_str(), "BODY.PEEK[]")
            .map_err(|e| AppError::Internal(format!("imap fetch: {e}")))?;
        for f in fetches.iter() {
            let raw = f.body().unwrap_or(&[]).to_vec();
            if let Some((subject, data)) = decode_message(&raw) {
                if let Some(meta) = parse_subject(&cfg.prefix, &subject) {
                    if meta.snapshot_id == snapshot_id {
                        parts.push(Part { meta, data });
                    }
                }
            }
        }
    }
    let _ = client.logout();
    reassemble(&parts)
}

/// 删除指定快照的所有邮件（\Deleted + EXPUNGE）。
pub fn delete_remote(cfg: &BackupConfig, auth: &str, snapshot_id: &str) -> Result<usize, AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    client
        .select(&cfg.folder)
        .map_err(|e| AppError::Internal(format!("imap select: {e}")))?;
    let query = format!("TEXT \"{snapshot_id}\"");
    let uids = client
        .uid_search(&query)
        .map_err(|e| AppError::Internal(format!("imap search: {e}")))?;
    let n = uids.len();
    if n > 0 {
        let set = uids.iter().fold(String::new(), |acc, u| {
            if acc.is_empty() {
                u.to_string()
            } else {
                format!("{acc},{u}")
            }
        });
        let _ = client.uid_store(set, "+FLAGS (\\Deleted)");
        let _ = client.expunge();
    }
    let _ = client.logout();
    Ok(n)
}

/// 应用保留策略：删除超出 keep_snapshots 的旧快照。
pub fn apply_retention(cfg: &BackupConfig, auth: &str) -> Result<usize, AppError> {
    let snaps = list_remote(cfg, auth)?;
    let to_del = select_to_delete(&snaps, cfg.keep_snapshots);
    let mut removed = 0;
    for id in to_del {
        removed += delete_remote(cfg, auth, &id).unwrap_or(0);
    }
    Ok(removed)
}

/// 连接自检：登录 + 打开/创建文件夹。
pub fn test_connection(cfg: &BackupConfig, auth: &str) -> Result<(), AppError> {
    require_net(cfg)?;
    let mut client = imap_login(cfg, auth)?;
    ensure_folder(&mut client, &cfg.folder)?;
    let _ = client.logout();
    Ok(())
}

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
        // 关闭状态：transmit 必须在任何网络前返回 Offline。
        let c = BackupConfig::default();
        let err = transmit(&c, "x", b"data").unwrap_err();
        assert!(matches!(err, AppError::Offline));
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
        let subj = make_subject("purenote", "snap", 1, 1, &sha256_hex(&data), data.len() as u64);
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
            RemoteSnapshot { snapshot_id: "new".into(), total: 1, have: 1, complete: true, bundle_len: 1, date_ms: 300 },
            RemoteSnapshot { snapshot_id: "mid".into(), total: 1, have: 1, complete: true, bundle_len: 1, date_ms: 200 },
            RemoteSnapshot { snapshot_id: "old".into(), total: 1, have: 1, complete: true, bundle_len: 1, date_ms: 100 },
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
}
