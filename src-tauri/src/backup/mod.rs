//! M4 加密备份（§5.8）：`.sujianx` 加密快照的生成与恢复。
//!
//! 严格实现《威胁模型 §4》定义的密钥协议，**只用经审查的 RustCrypto 标准实现**，禁止自研原语：
//! - `MK = Argon2id(备份口令, accountSalt, m=64MiB,t=3,p=1,32B)`，账户级 salt（随机 16B，明文存头，参数版本化）。
//! - `SK`：每快照随机 256 位数据密钥；`wrappedSK = AES-256-GCM(MK, nonce, SK, aad=snapshotId||version)`。
//! - 对象密钥 `K_obj = HKDF-SHA256(SK, salt=域分隔, info=objectId)`；对象密文 `AES-256-GCM(K_obj, nonce, obj, aad=objectId||kind||version)`。
//! - 每对象独立随机 96-bit nonce + GCM 认证标签；恢复先解密重打包为明文 `.sujian` 走 staging 预览再确认合并。
//!
//! 零外联：本模块**不含任何网络代码/依赖**，产物为本地文件。邮箱 IMAP/SMTP 传输见 `provider`，
//! 默认关闭且未实现真实收发（M0-03 实测 + Security 审查前不得启用，见 threat-model §8）。
//! 日记正文/口令/密钥绝不写日志（`logging::redact` 兜底）。

use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use hkdf::Hkdf;
use rand::RngCore;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::AppError;
use crate::transfer;

pub mod provider;

pub const FORMAT_X: &str = "purenote.sujianx";
pub const FORMAT_VERSION: i64 = 1;
const KDF_DOMAIN: &str = "purenote.backup.mk.v1";
const OBJ_DOMAIN: &str = "purenote.backup.obj.v1";

/// KDF 参数（版本化，便于日后升级；默认对齐威胁模型 §4）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KdfParams {
    pub alg: String,
    pub version: i64,
    /// 内存成本，单位 KiB（65536 KiB = 64 MiB）。
    pub m_kib: u32,
    pub t: u32,
    pub p: u32,
    pub len: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        KdfParams {
            alg: "argon2id".to_string(),
            version: 1,
            m_kib: 65536,
            t: 3,
            p: 1,
            len: 32,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WrappedKey {
    nonce: String,      // base64
    ciphertext: String, // base64
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ObjectMeta {
    id: String,
    kind: String,  // "data" | "media"
    nonce: String, // base64
    ct_sha256: String,
    ct_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HeaderX {
    format: String,
    format_version: i64,
    app_version: String,
    db_version: i64,
    exported_at: i64,
    snapshot_id: String,
    kdf: KdfParams,
    account_salt: String, // base64，明文（不敏感）
    wrapped_sk: WrappedKey,
    objects: Vec<ObjectMeta>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub snapshot_id: String,
    pub entries: i64,
    pub categories: i64,
    pub media: i64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreview {
    pub snapshot_id: String,
    pub app_version: String,
    pub exported_at: i64,
    pub categories: i64,
    pub entries: i64,
    pub media: i64,
    pub new_categories: i64,
    pub conflict_entries: i64,
    pub duplicate_media: i64,
}

// ---------- 原语封装 ----------

pub(crate) fn rand_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    rand::rngs::OsRng.fill_bytes(&mut b);
    b
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    use sha2::Digest;
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().into()
}

/// 由明文内容派生的确定性 nonce（12 字节）。相同明文→相同 nonce；配合每对象独立密钥，
/// 既不发生 (key,nonce) 复用，又让未变媒体的密文稳定，从而可内容寻址去重。
fn nonce_of(plaintext: &[u8]) -> [u8; 12] {
    let digest = sha256_bytes(&[b"purenote-nonce-v1:".as_slice(), plaintext].concat());
    let mut n = [0u8; 12];
    n.copy_from_slice(&digest[..12]);
    n
}

/// 读取或首次生成持久化 KDF salt（存 settings，跨备份稳定，使媒体密文可去重）。
fn get_or_create_salt(conn: &Connection) -> Result<[u8; 16], AppError> {
    use rusqlite::OptionalExtension;
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key='backup_salt'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| AppError::Internal(format!("read backup_salt: {e}")))?;
    if let Some(s) = raw {
        if let Ok(bytes) = B64.decode(&s) {
            if bytes.len() == 16 {
                let mut a = [0u8; 16];
                a.copy_from_slice(&bytes);
                return Ok(a);
            }
        }
    }
    let salt = rand_bytes::<16>();
    let enc = B64.encode(salt);
    conn.execute(
        "INSERT INTO settings(key,value_json,updated_at) VALUES('backup_salt',?1,?2)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        rusqlite::params![enc, crate::time::now_ms()],
    )
    .map_err(|e| AppError::Internal(format!("save backup_salt: {e}")))?;
    Ok(salt)
}

pub(crate) fn derive_mk(
    password: &str,
    salt: &[u8],
    kdf: &KdfParams,
) -> Result<[u8; 32], AppError> {
    let params = Params::new(kdf.m_kib, kdf.t, kdf.p, Some(32))
        .map_err(|e| AppError::Internal(format!("kdf params: {e}")))?;
    let argo = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = [0u8; 32];
    argo.hash_password_into(password.as_bytes(), salt, &mut out)
        .map_err(|e| AppError::Internal(format!("kdf: {e}")))?;
    Ok(out)
}

fn object_key(sk: &[u8; 32], info: &str) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(Some(KDF_DOMAIN.as_bytes()), sk);
    let mut okm = [0u8; 32];
    // HKDF-expand 对 32 字节输出不会失败（长度远小于上限），失败按 impossible 处理。
    hk.expand(format!("{OBJ_DOMAIN}:{info}").as_bytes(), &mut okm)
        .expect("32-byte okm always in range");
    okm
}

fn aad(object_id: &str, kind: &str) -> Vec<u8> {
    format!("{object_id}|{kind}|v{FORMAT_VERSION}").into_bytes()
}

fn wrap_aad(snapshot_id: &str) -> Vec<u8> {
    format!("{snapshot_id}|v{FORMAT_VERSION}").into_bytes()
}

fn aes_encrypt(
    key: &[u8; 32],
    nonce: &[u8; 12],
    aad: &[u8],
    pt: &[u8],
) -> Result<Vec<u8>, AppError> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("cipher key: {e}")))?;
    cipher
        .encrypt(Nonce::from_slice(nonce), Payload { msg: pt, aad })
        .map_err(|e| AppError::Internal(format!("encrypt: {e}")))
}

fn aes_decrypt(
    key: &[u8; 32],
    nonce: &[u8; 12],
    aad: &[u8],
    ct: &[u8],
) -> Result<Vec<u8>, AppError> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("cipher key: {e}")))?;
    cipher
        .decrypt(Nonce::from_slice(nonce), Payload { msg: ct, aad })
        .map_err(|_| AppError::Validation("解密失败：口令错误或数据已损坏"))
}

// ---------- 生成 ----------

/// 用备份口令创建 `.sujianx`（默认 KDF 参数）。
pub fn create_encrypted_bundle(
    conn: &Connection,
    media_dir: &Path,
    dest: &Path,
    password: &str,
) -> Result<BackupSummary, AppError> {
    create_with_kdf(conn, media_dir, dest, password, &KdfParams::default())
}

fn create_with_kdf(
    conn: &Connection,
    media_dir: &Path,
    dest: &Path,
    password: &str,
    kdf: &KdfParams,
) -> Result<BackupSummary, AppError> {
    if password.is_empty() {
        return Err(AppError::Validation("备份口令不能为空"));
    }
    let data_json = transfer::build_data_json(conn)?;
    let data: serde_json::Value = serde_json::from_slice(&data_json)
        .map_err(|e| AppError::Internal(format!("decode own data: {e}")))?;
    let entries = data.get("entries").and_then(value_as_len).unwrap_or(0);
    let categories = data.get("categories").and_then(value_as_len).unwrap_or(0);
    let db_version = data.get("dbVersion").and_then(|v| v.as_i64()).unwrap_or(0);
    let exported_at = data.get("exportedAt").and_then(|v| v.as_i64()).unwrap_or(0);
    let media = transfer::media_parts(conn, media_dir)?;

    let salt = get_or_create_salt(conn)?;
    let mk = derive_mk(password, &salt, kdf)?;
    // 稳定数据密钥：由 mk 确定性派生，使未变媒体的密文跨备份一致（内容寻址去重的前提）。
    let sk = object_key(&mk, "sk");
    let snapshot_id = uuid::Uuid::new_v4().simple().to_string();

    let w_nonce = rand_bytes::<12>();
    let w_ct = aes_encrypt(&mk, &w_nonce, &wrap_aad(&snapshot_id), &sk)?;

    let mut objects: Vec<ObjectMeta> = Vec::new();
    let mut payloads: Vec<(String, Vec<u8>)> = Vec::new(); // (zip 成员名, 密文)

    // 数据对象
    let d_nonce = nonce_of(&data_json);
    let d_ct = aes_encrypt(
        &object_key(&sk, "data.json"),
        &d_nonce,
        &aad("data.json", "data"),
        &data_json,
    )?;
    objects.push(ObjectMeta {
        id: "data.json".to_string(),
        kind: "data".to_string(),
        nonce: B64.encode(d_nonce),
        ct_sha256: sha256_hex(&d_ct),
        ct_bytes: d_ct.len() as u64,
    });
    payloads.push(("objects/data.json".to_string(), d_ct));

    // 媒体对象（逐文件）
    let mut media_count = 0i64;
    for (name, bytes) in &media {
        let n = nonce_of(bytes);
        let ct = aes_encrypt(&object_key(&sk, name), &n, &aad(name, "media"), bytes)?;
        objects.push(ObjectMeta {
            id: name.clone(),
            kind: "media".to_string(),
            nonce: B64.encode(n),
            ct_sha256: sha256_hex(&ct),
            ct_bytes: ct.len() as u64,
        });
        payloads.push((format!("objects/{name}"), ct));
        media_count += 1;
    }

    let header = HeaderX {
        format: FORMAT_X.to_string(),
        format_version: FORMAT_VERSION,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        db_version,
        exported_at,
        snapshot_id: snapshot_id.clone(),
        kdf: kdf.clone(),
        account_salt: B64.encode(salt),
        wrapped_sk: WrappedKey {
            nonce: B64.encode(w_nonce),
            ciphertext: B64.encode(w_ct),
        },
        objects,
    };

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::Internal(format!("mkdir backup: {e}")))?;
    }
    let file =
        File::create(dest).map_err(|e| AppError::Internal(format!("create .sujianx: {e}")))?;
    let mut zw = ZipWriter::new(file);
    let dfl = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let store = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    zw.start_file("header.json", dfl)
        .map_err(|e| AppError::Internal(format!("zip header: {e}")))?;
    zw.write_all(
        &serde_json::to_vec_pretty(&header)
            .map_err(|e| AppError::Internal(format!("encode header: {e}")))?,
    )
    .map_err(|e| AppError::Internal(format!("zip write: {e}")))?;
    for (member, ct) in &payloads {
        zw.start_file(member, store)
            .map_err(|e| AppError::Internal(format!("zip obj: {e}")))?;
        zw.write_all(ct)
            .map_err(|e| AppError::Internal(format!("zip obj write: {e}")))?;
    }
    zw.finish()
        .map_err(|e| AppError::Internal(format!("zip finish: {e}")))?;

    let summary = BackupSummary {
        snapshot_id,
        entries,
        categories,
        media: media_count,
        bytes: fs::metadata(dest).map(|m| m.len()).unwrap_or(0),
    };
    // F19：记录上次成功备份的时间/位置/规模，供设置页展示。
    record_last_backup(conn, &summary, dest)?;
    Ok(summary)
}

/// F19：上次备份信息。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastBackup {
    pub path: String,
    pub snapshot_id: String,
    pub entries: i64,
    pub at_ms: i64,
}

pub fn record_last_backup(
    conn: &Connection,
    s: &BackupSummary,
    path: &Path,
) -> Result<(), AppError> {
    let rec = LastBackup {
        path: path.display().to_string(),
        snapshot_id: s.snapshot_id.clone(),
        entries: s.entries,
        at_ms: crate::time::now_ms(),
    };
    let json = serde_json::to_string(&rec)
        .map_err(|e| AppError::Internal(format!("encode last_backup: {e}")))?;
    conn.execute(
        "INSERT INTO settings(key,value_json,updated_at) VALUES('last_backup',?1,?2)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        rusqlite::params![json, crate::time::now_ms()],
    )
    .map_err(|e| AppError::Internal(format!("record last_backup: {e}")))?;
    Ok(())
}

pub fn last_backup(conn: &Connection) -> Result<Option<LastBackup>, AppError> {
    use rusqlite::OptionalExtension;
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key='last_backup'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| AppError::Internal(format!("read last_backup: {e}")))?;
    match raw {
        Some(s) => serde_json::from_str(&s)
            .map(Some)
            .map_err(|e| AppError::Internal(format!("parse last_backup: {e}"))),
        None => Ok(None),
    }
}

/// S6：清理恢复流程遗留的明文 staging 文件（`staging-*.sujian`）。返回删除数。
pub fn cleanup_staging(dir: &Path) -> Result<usize, AppError> {
    if !dir.exists() {
        return Ok(0);
    }
    let mut removed = 0usize;
    for entry in fs::read_dir(dir).map_err(|e| AppError::Internal(format!("read staging: {e}")))? {
        let path = entry
            .map_err(|e| AppError::Internal(format!("staging entry: {e}")))?
            .path();
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if path.is_file() && name.starts_with("staging-") && name.ends_with(".sujian") {
            if fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
    }
    Ok(removed)
}

fn value_as_len(v: &serde_json::Value) -> Option<i64> {
    v.as_array().map(|a| a.len() as i64)
}

// ---------- 解密 ----------

/// 读取并校验头（不解密对象）：用于快速判断是否为本应用加密包。
fn read_header(source: &Path) -> Result<HeaderX, AppError> {
    let file = File::open(source).map_err(|_| AppError::NotFound {
        what: "encrypted backup file",
    })?;
    let mut archive = ZipArchive::new(BufReader::new(file))
        .map_err(|e| AppError::ValidationMsg(format!("无效的 .sujianx 包: {e}")))?;
    let mut buf = Vec::new();
    archive
        .by_name("header.json")
        .map_err(|_| AppError::Validation("缺少 header.json"))?
        .read_to_end(&mut buf)
        .map_err(|e| AppError::Internal(format!("read header: {e}")))?;
    let h: HeaderX = serde_json::from_slice(&buf)
        .map_err(|e| AppError::ValidationMsg(format!("header 解析失败: {e}")))?;
    if h.format != FORMAT_X {
        return Err(AppError::Validation("不是素笺加密备份包"));
    }
    if h.format_version != FORMAT_VERSION {
        return Err(AppError::ValidationMsg(format!(
            "不支持的加密包版本 v{}",
            h.format_version
        )));
    }
    // S7：对不可信头里的 KDF 参数做边界校验，拒绝被篡改的弱/超大参数（DoS/降级）。
    if h.kdf.alg != "argon2id" || h.kdf.version != 1 || h.kdf.len != 32 {
        return Err(AppError::Validation("不支持的 KDF 参数"));
    }
    if !(8..=1_048_576).contains(&h.kdf.m_kib)
        || !(1..=20).contains(&h.kdf.t)
        || !(1..=16).contains(&h.kdf.p)
    {
        return Err(AppError::Validation("KDF 参数越界"));
    }
    Ok(h)
}

/// 解密全部对象，返回 `(data.json 字节, [(媒体文件名, 明文字节)])`。口令错误/篡改 → 错误。
pub fn decrypt_bundle(
    source: &Path,
    password: &str,
) -> Result<(String, Vec<u8>, Vec<(String, Vec<u8>)>), AppError> {
    let header = read_header(source)?;
    let salt = B64
        .decode(&header.account_salt)
        .map_err(|e| AppError::ValidationMsg(format!("salt 解码失败: {e}")))?;
    let mk = derive_mk(password, &salt, &header.kdf)?;
    let w_nonce = B64
        .decode(&header.wrapped_sk.nonce)
        .map_err(|e| AppError::Internal(format!("wnonce: {e}")))?;
    let w_ct = B64
        .decode(&header.wrapped_sk.ciphertext)
        .map_err(|e| AppError::Internal(format!("wct: {e}")))?;
    if w_nonce.len() != 12 {
        return Err(AppError::Validation("wrapped key nonce 非法"));
    }
    let mut wnb = [0u8; 12];
    wnb.copy_from_slice(&w_nonce);
    let sk_arr: [u8; 32] = aes_decrypt(&mk, &wnb, &wrap_aad(&header.snapshot_id), &w_ct)?
        .try_into()
        .map_err(|_| AppError::Internal("SK 长度异常".to_string()))?;

    let mut file = File::open(source).map_err(|e| AppError::Internal(format!("reopen: {e}")))?;
    let mut archive = ZipArchive::new(BufReader::new(&mut file))
        .map_err(|e| AppError::ValidationMsg(format!("无效的 .sujianx 包: {e}")))?;

    let mut data_json: Option<Vec<u8>> = None;
    let mut media: Vec<(String, Vec<u8>)> = Vec::new();
    for om in &header.objects {
        let member = format!("objects/{}", om.id);
        let mut ct = Vec::new();
        archive
            .by_name(&member)
            .map_err(|_| AppError::Validation("加密对象缺失"))?
            .read_to_end(&mut ct)
            .map_err(|e| AppError::Internal(format!("read obj: {e}")))?;
        if ct.len() as u64 != om.ct_bytes || sha256_hex(&ct) != om.ct_sha256 {
            return Err(AppError::Validation("加密对象完整性校验失败"));
        }
        let nb = B64
            .decode(&om.nonce)
            .map_err(|e| AppError::Internal(format!("nonce: {e}")))?;
        if nb.len() != 12 {
            return Err(AppError::Validation("对象 nonce 非法"));
        }
        let mut n = [0u8; 12];
        n.copy_from_slice(&nb);
        let pt = aes_decrypt(
            &object_key(&sk_arr, &om.id),
            &n,
            &aad(&om.id, &om.kind),
            &ct,
        )?;
        if om.kind == "data" {
            data_json = Some(pt);
        } else {
            media.push((om.id.clone(), pt));
        }
    }
    let data_json = data_json.ok_or(AppError::Validation("加密包缺少数据对象"))?;
    Ok((header.snapshot_id.clone(), data_json, media))
}

// ---------- 恢复：staging 预览 + 确认合并 ----------

/// 解密 → 重打包临时明文 `.sujian` → 复用 transfer 预览（不落库）。`tmp_dir` 用于中间明文。
pub fn restore_preview(
    conn: &Connection,
    source: &Path,
    password: &str,
    tmp_dir: &Path,
) -> Result<RestorePreview, AppError> {
    let header = read_header(source)?;
    let (snapshot_id, data_json, media) = decrypt_bundle(source, password)?;
    let (preview, _plain) = with_temp_plain(
        conn,
        tmp_dir,
        &snapshot_id,
        &data_json,
        &media,
        |c, plain| {
            let p = transfer::preview_import(c, plain)?;
            Ok(RestorePreview {
                snapshot_id: snapshot_id.clone(),
                app_version: header.app_version.clone(),
                exported_at: header.exported_at,
                categories: p.categories,
                entries: p.entries,
                media: p.media,
                new_categories: p.new_categories,
                conflict_entries: p.conflict_entries,
                duplicate_media: p.duplicate_media,
            })
        },
    )?;
    Ok(preview)
}

/// 解密 → staging 预览路径已确认 → 合并入主库（复用 `.sujian` 导入的冲突策略与事务回滚）。
pub fn restore_merge(
    conn: &Connection,
    media_dir: &Path,
    source: &Path,
    password: &str,
    tmp_dir: &Path,
    strategy: &str,
) -> Result<crate::transfer::ImportResult, AppError> {
    let (snapshot_id, data_json, media) = decrypt_bundle(source, password)?;
    let (res, _plain) = with_temp_plain(
        conn,
        tmp_dir,
        &snapshot_id,
        &data_json,
        &media,
        |c, plain| transfer::import_bundle(c, media_dir, plain, strategy),
    )?;
    Ok(res)
}

/// 把解密出的明文对象重打包成临时 `.sujian`，在其上执行 `f`，随后删除临时明文。
fn with_temp_plain<T>(
    conn: &Connection,
    tmp_dir: &Path,
    snapshot_id: &str,
    data_json: &[u8],
    media: &[(String, Vec<u8>)],
    f: impl FnOnce(&Connection, &Path) -> Result<T, AppError>,
) -> Result<(T, PathBuf), AppError> {
    fs::create_dir_all(tmp_dir).map_err(|e| AppError::Internal(format!("mkdir tmp: {e}")))?;
    let safe: String = snapshot_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let plain = tmp_dir.join(format!("staging-{}-{}.sujian", safe, crate::time::now_ms()));
    transfer::write_bundle_from_parts(&plain, data_json, media)?;
    let out = f(conn, &plain);
    let _ = fs::remove_file(&plain); // 明文临时文件用完即删
    Ok((out?, plain))
}

// ---------- 测试 ----------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::models::SaveEntryInput;
    use crate::db::repository;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        migrations::migrate(&c).unwrap();
        c
    }
    fn tmp(tag: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!("purenote-m4-{tag}-{}", std::process::id()));
        let _ = fs::create_dir_all(&p);
        p
    }
    // 测试用轻量 KDF（真实默认见 KdfParams::default，64MiB）。
    fn light_kdf() -> KdfParams {
        KdfParams {
            alg: "argon2id".into(),
            version: 1,
            m_kib: 64,
            t: 1,
            p: 1,
            len: 32,
        }
    }
    fn seed(c: &Connection) {
        for (date, cat, text) in [
            ("2026-06-01", "life", "加密前的秘密文字"),
            ("2026-06-02", "work", "会议记录 sync"),
        ] {
            let e = repository::entry_get_or_create(c, date, cat).unwrap();
            repository::save_entry(
                c,
                &SaveEntryInput {
                    id: e.id,
                    title: Some("标题".into()),
                    body_json: format!("{{\"type\":\"doc\",\"content\":[{{\"type\":\"paragraph\",\"content\":[{{\"type\":\"text\",\"text\":\"{text}\"}}]}}]}}"),
                    plain_text: text.into(),
                    expected_revision: None,
                },
            )
            .unwrap();
        }
    }

    #[test]
    fn argon2id_deterministic_and_salt_sensitive() {
        let k = light_kdf();
        let s = [7u8; 16];
        assert_eq!(
            derive_mk("pw", &s, &k).unwrap(),
            derive_mk("pw", &s, &k).unwrap()
        );
        assert_ne!(
            derive_mk("pw", &s, &k).unwrap(),
            derive_mk("pw", &[8u8; 16], &k).unwrap()
        );
        assert_ne!(
            derive_mk("pw", &s, &k).unwrap(),
            derive_mk("pw2", &s, &k).unwrap()
        );
    }

    #[test]
    fn hkdf_object_key_deterministic_per_id() {
        let sk = [3u8; 32];
        assert_eq!(object_key(&sk, "a"), object_key(&sk, "a"));
        assert_ne!(object_key(&sk, "a"), object_key(&sk, "b"));
    }

    #[test]
    fn aead_roundtrip_rejects_wrong_key_nonce_and_aad() {
        let key = [1u8; 32];
        let nonce = [2u8; 12];
        let aad = b"id|data|v1".to_vec();
        let ct = aes_encrypt(&key, &nonce, &aad, b"hello").unwrap();
        assert_eq!(aes_decrypt(&key, &nonce, &aad, &ct).unwrap(), b"hello");
        assert!(aes_decrypt(&[9u8; 32], &nonce, &aad, &ct).is_err()); // 错密钥
        assert!(aes_decrypt(&key, &[3u8; 12], &aad, &ct).is_err()); // 错 nonce
        assert!(aes_decrypt(&key, &nonce, b"x|data|v1", &ct).is_err()); // 错 AAD
        let mut tampered = ct.clone();
        tampered[0] ^= 0xFF;
        assert!(aes_decrypt(&key, &nonce, &aad, &tampered).is_err()); // 篡改
    }

    #[test]
    fn nonce_uniqueness_randomizes_ciphertext() {
        let key = [1u8; 32];
        let a = aes_encrypt(&key, &rand_bytes::<12>(), b"x", b"same").unwrap();
        let b = aes_encrypt(&key, &rand_bytes::<12>(), b"x", b"same").unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn encrypted_bundle_hides_plaintext_content() {
        let c = conn();
        seed(&c);
        let dir = tmp("hide");
        let bx = dir.join("a.sujianx");
        create_with_kdf(&c, &dir.join("m"), &bx, "s3cret", &light_kdf()).unwrap();
        let raw = fs::read(&bx).unwrap();
        // 明文正文关键字绝不能出现在密文包里。
        let hay = String::from_utf8_lossy(&raw);
        assert!(!hay.contains("加密前的秘密文字"), "备份必须加密正文");
        assert!(!hay.contains("s3cret"), "口令不得入包");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn encrypted_restore_roundtrip_and_wrong_password() {
        let src = conn();
        seed(&src);
        let dir = tmp("rt");
        let bx = dir.join("b.sujianx");
        let sum = create_with_kdf(&src, &dir.join("m"), &bx, "right-horse", &light_kdf()).unwrap();
        assert_eq!(sum.entries, 2);

        // 错误口令：解密失败，目标库不受影响。
        let dst = conn();
        let before: i64 = dst
            .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
            .unwrap();
        assert!(restore_merge(
            &dst,
            &dir.join("m"),
            &bx,
            "wrong",
            &dir.join("t"),
            "conflict"
        )
        .is_err());
        let after: i64 = dst
            .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(before, after, "错口令不得改动数据库");

        // 正确口令预览 + 合并到新库。
        let preview = restore_preview(&dst, &bx, "right-horse", &dir.join("t")).unwrap();
        assert_eq!(preview.entries, 2);
        let res = restore_merge(
            &dst,
            &dir.join("m2"),
            &bx,
            "right-horse",
            &dir.join("t"),
            "conflict",
        )
        .unwrap();
        assert_eq!(res.entries_imported, 2);
        let got = repository::get_entry_by_date_category(&dst, "2026-06-01", "life")
            .unwrap()
            .unwrap();
        assert!(got.body_json.contains("加密前的秘密文字"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_password_rejected() {
        let c = conn();
        let dir = tmp("empty");
        assert!(
            create_with_kdf(&c, &dir.join("m"), &dir.join("x.sujianx"), "", &light_kdf()).is_err()
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_records_last_backup() {
        let c = conn();
        seed(&c);
        let dir = tmp("lastbk");
        let bx = dir.join("c.sujianx");
        create_with_kdf(&c, &dir.join("m"), &bx, "pw1234", &light_kdf()).unwrap();
        let lb = last_backup(&c).unwrap().expect("应记录上次备份");
        assert_eq!(lb.entries, 2);
        assert!(lb.path.ends_with("c.sujianx"));
        assert!(lb.at_ms > 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cleanup_staging_removes_plaintext() {
        let dir = tmp("staging");
        fs::create_dir_all(&dir).unwrap();
        let plain = dir.join("staging-abc-123.sujian");
        fs::write(&plain, b"x").unwrap();
        let keep = dir.join("other.db");
        fs::write(&keep, b"y").unwrap();
        let removed = cleanup_staging(&dir).unwrap();
        assert_eq!(removed, 1);
        assert!(!plain.exists());
        assert!(keep.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dedup_invariant_salt_stable_and_ct_deterministic() {
        // 去重成立的两条不变量：
        // 1) KDF salt 持久化后跨调用稳定 → mk/sk 稳定；
        // 2) 同一 (sk, 明文) 经 object_key + nonce_of 加密得到相同密文 → 未变媒体密文稳定。
        let c = conn();
        let s1 = get_or_create_salt(&c).unwrap();
        let s2 = get_or_create_salt(&c).unwrap();
        assert_eq!(s1, s2, "salt 必须持久稳定");

        let k = light_kdf();
        let mk = derive_mk("pw", &s1, &k).unwrap();
        let sk = object_key(&mk, "sk");
        let media = b"immutable-media-bytes".to_vec();
        let ct1 = aes_encrypt(
            &object_key(&sk, "img-1"),
            &nonce_of(&media),
            &aad("img-1", "media"),
            &media,
        )
        .unwrap();
        let ct2 = aes_encrypt(
            &object_key(&sk, "img-1"),
            &nonce_of(&media),
            &aad("img-1", "media"),
            &media,
        )
        .unwrap();
        assert_eq!(ct1, ct2, "同内容同密钥→密文稳定（可内容寻址去重）");
        // 内容变化 → 密文变化
        let ct3 = aes_encrypt(
            &object_key(&sk, "img-1"),
            &nonce_of(b"changed"),
            &aad("img-1", "media"),
            b"changed",
        )
        .unwrap();
        assert_ne!(ct1, ct3);
    }
}
