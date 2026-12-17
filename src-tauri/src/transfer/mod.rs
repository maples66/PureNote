//! 数据迁移：`.sujian` 打包导出 / 导入（实施计划 §5.7）。
//!
//! 设计约束（对齐 §4 Core/Rust 职责、§6.1 保存机制、§7.1 P0 阻断项）：
//! - `.sujian` 为 ZIP：`manifest.json` + `data.json` + `media/<name>`。
//! - `manifest` 记录每个成员的 SHA-256，导入前逐一校验，任一不符即拒绝（不静默导入损坏包）。
//! - 导入在**单事务**内完成；媒体二进制先暂存落盘，事务失败则删除本次新建文件——不留下半个状态、绝不覆盖既有数据。
//! - 同键冲突不静默覆盖：按策略跳过或降级为「冲突副本」（可见，符合「每天每分类唯一」）。
//! - 媒体按 SHA-256 去重复用。正文节点只引用 mediaId，二进制与 JSON 分离。
//!
//! `.sujianx` 加密包依赖 M4 密钥协议经审查后实现，此处不做（见 §6.4）。

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::AppError;
use crate::time;

pub mod markdown;

pub const FORMAT: &str = "purenote.sujian";
pub const FORMAT_VERSION: i64 = 1;

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

// ---------- 包内容结构 ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatRow {
    key: String,
    label: String,
    color: String,
    icon: String,
    sort_order: i64,
    is_system: bool,
    created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryRow {
    id: String,
    entry_date: String,
    category_key: String,
    title: Option<String>,
    body_json: String,
    word_count: i64,
    search_text: String,
    is_conflict: bool,
    deleted_at: Option<i64>,
    created_at: i64,
    updated_at: i64,
    revision: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MediaRow {
    id: String,
    sha256: String,
    kind: String,
    mime: Option<String>,
    width: Option<i64>,
    height: Option<i64>,
    duration_ms: Option<i64>,
    bytes: Option<i64>,
    in_backup: bool,
    created_at: i64,
    /// zip 内文件名（`<basename>`），媒体以内容寻址，导入时按此命名落盘。
    name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LinkRow {
    entry_id: String,
    media_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BundleData {
    format: String,
    format_version: i64,
    app_version: String,
    db_version: i64,
    exported_at: i64,
    categories: Vec<CatRow>,
    entries: Vec<EntryRow>,
    media: Vec<MediaRow>,
    entry_media: Vec<LinkRow>,
    #[serde(default)]
    memo_categories: Vec<MemoCatRow>,
    #[serde(default)]
    memos: Vec<MemoRow>,
    #[serde(default)]
    memo_media: Vec<LinkRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoCatRow {
    key: String,
    label: String,
    color: String,
    sort_order: i64,
    created_at: i64,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoRow {
    id: String,
    title: Option<String>,
    body_json: String,
    plain_text: String,
    category_key: Option<String>,
    tasks_json: String,
    fav: bool,
    pin: bool,
    freq: String,
    fdays: Option<String>,
    fmdates: Option<String>,
    ftime: Option<i64>,
    deadline: Option<i64>,
    done: bool,
    done_at: Option<i64>,
    revision: i64,
    deleted_at: Option<i64>,
    created_at: i64,
    updated_at: i64,
    #[serde(default = "default_true")]
    remind: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
    path: String,
    sha256: String,
    bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    format_version: i64,
    app_version: String,
    db_version: i64,
    exported_at: i64,
    counts: Counts,
    files: Vec<FileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Counts {
    categories: i64,
    entries: i64,
    media: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub categories: i64,
    pub entries: i64,
    pub media: i64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub app_version: String,
    pub exported_at: i64,
    pub categories: i64,
    pub entries: i64,
    pub media: i64,
    /// 目标库中缺失、将被新建的分类数。
    pub new_categories: i64,
    /// 同日期同分类（正式槽位）会冲突的条目数。
    pub conflict_entries: i64,
    /// 媒体按 sha 已在本机存在（将被复用）的数量。
    pub duplicate_media: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub entries_imported: i64,
    pub entries_skipped: i64,
    pub conflict_copies: i64,
    pub media_imported: i64,
    pub media_reused: i64,
    pub categories_created: i64,
    #[serde(default)]
    pub memos_imported: i64,
}

// ---------- 读取 DB 快照 ----------

fn collect_data(conn: &Connection) -> Result<BundleData, AppError> {
    let categories = {
        let mut s = conn
            .prepare("SELECT key,label,color,icon,sort_order,is_system,created_at FROM categories ORDER BY sort_order")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                Ok(CatRow {
                    key: r.get(0)?,
                    label: r.get(1)?,
                    color: r.get(2)?,
                    icon: r.get(3)?,
                    sort_order: r.get(4)?,
                    is_system: r.get::<_, i64>(5)? != 0,
                    created_at: r.get(6)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let entries = {
        let mut s = conn
            .prepare("SELECT id,entry_date,category_key,title,body_json,word_count,search_text,is_conflict,deleted_at,created_at,updated_at,revision FROM entries")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                Ok(EntryRow {
                    id: r.get(0)?,
                    entry_date: r.get(1)?,
                    category_key: r.get(2)?,
                    title: r.get(3)?,
                    body_json: r.get(4)?,
                    word_count: r.get(5)?,
                    search_text: r.get(6)?,
                    is_conflict: r.get::<_, i64>(7)? != 0,
                    deleted_at: r.get(8)?,
                    created_at: r.get(9)?,
                    updated_at: r.get(10)?,
                    revision: r.get(11)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let media = {
        let mut s = conn
            .prepare("SELECT id,sha256,kind,mime,width,height,duration_ms,bytes,in_backup,created_at,path FROM media_assets")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                let path: String = r.get(10)?;
                let name = Path::new(&path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("media.bin")
                    .to_string();
                Ok(MediaRow {
                    id: r.get(0)?,
                    sha256: r.get(1)?,
                    kind: r.get(2)?,
                    mime: r.get(3)?,
                    width: r.get(4)?,
                    height: r.get(5)?,
                    duration_ms: r.get(6)?,
                    bytes: r.get(7)?,
                    in_backup: r.get::<_, i64>(8)? != 0,
                    created_at: r.get(9)?,
                    name,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let entry_media = {
        let mut s = conn
            .prepare("SELECT entry_id, media_id FROM entry_media")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                Ok(LinkRow {
                    entry_id: r.get(0)?,
                    media_id: r.get(1)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let memo_categories = {
        let mut s = conn
            .prepare("SELECT key,label,color,sort_order,created_at FROM memo_categories ORDER BY sort_order")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                Ok(MemoCatRow {
                    key: r.get(0)?,
                    label: r.get(1)?,
                    color: r.get(2)?,
                    sort_order: r.get(3)?,
                    created_at: r.get(4)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let memos = {
        let mut s = conn
            .prepare("SELECT id,title,body_json,plain_text,category_key,tasks_json,fav,pin,freq,fdays,fmdates,ftime,deadline,done,done_at,revision,deleted_at,created_at,updated_at,remind FROM memos")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                Ok(MemoRow {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    body_json: r.get(2)?,
                    plain_text: r.get(3)?,
                    category_key: r.get(4)?,
                    tasks_json: r.get(5)?,
                    fav: r.get::<_, i64>(6)? != 0,
                    pin: r.get::<_, i64>(7)? != 0,
                    freq: r.get(8)?,
                    fdays: r.get(9)?,
                    fmdates: r.get(10)?,
                    ftime: r.get(11)?,
                    deadline: r.get(12)?,
                    done: r.get::<_, i64>(13)? != 0,
                    done_at: r.get(14)?,
                    revision: r.get(15)?,
                    deleted_at: r.get(16)?,
                    created_at: r.get(17)?,
                    updated_at: r.get(18)?,
                    remind: r.get::<_, i64>(19)? != 0,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let memo_media = {
        let mut s = conn
            .prepare("SELECT memo_id, media_id FROM memo_media")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                Ok(LinkRow {
                    entry_id: r.get(0)?,
                    media_id: r.get(1)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    Ok(BundleData {
        format: FORMAT.to_string(),
        format_version: FORMAT_VERSION,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        db_version: crate::db::migrations::current_version(conn)?,
        exported_at: time::now_ms(),
        categories,
        entries,
        media,
        entry_media,
        memo_categories,
        memos,
        memo_media,
    })
}

// ---------- 导出 ----------

/// 生成 `.sujian` 包写到 `dest`。返回统计摘要。
pub fn export_bundle(
    conn: &Connection,
    media_dir: &Path,
    dest: &Path,
) -> Result<ExportSummary, AppError> {
    let data_json = build_data_json(conn)?;
    let media = media_parts(conn, media_dir)?;
    write_bundle_from_parts(dest, &data_json, &media)
}

/// 当前 DB 的 `data.json` 字节（BundleData 序列化）。加密备份用它作为「数据对象」明文。
pub(crate) fn build_data_json(conn: &Connection) -> Result<Vec<u8>, AppError> {
    let data = collect_data(conn)?;
    serde_json::to_vec(&data).map_err(|e| AppError::Internal(format!("encode data: {e}")))
}

/// 列出媒体资源文件 `(name, bytes)`（磁盘缺失者跳过），供 `.sujian` / 加密包打包。
pub(crate) fn media_parts(
    conn: &Connection,
    media_dir: &Path,
) -> Result<Vec<(String, Vec<u8>)>, AppError> {
    let names: Vec<String> = {
        let mut s = conn
            .prepare("SELECT path FROM media_assets")
            .map_err(db_err)?;
        let rows = s.query_map([], |r| r.get::<_, String>(0)).map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let mut out = Vec::new();
    for path in names {
        let name = match Path::new(&path).file_name().and_then(|s| s.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        if let Ok(bytes) = fs::read(media_dir.join(&name)) {
            out.push((name, bytes));
        }
    }
    Ok(out)
}

/// 用已知的 `data.json` 字节 + 媒体文件集合写出合法 `.sujian`（含 manifest）。
/// 明文导出与加密恢复（解出对象后重打包）共用，确保同一套校验。
pub(crate) fn write_bundle_from_parts(
    dest: &Path,
    data_json: &[u8],
    media: &[(String, Vec<u8>)],
) -> Result<ExportSummary, AppError> {
    let data: BundleData = serde_json::from_slice(data_json)
        .map_err(|e| AppError::Internal(format!("decode parts data: {e}")))?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::Internal(format!("mkdir export: {e}")))?;
    }
    let file = File::create(dest).map_err(|e| AppError::Internal(format!("create bundle: {e}")))?;
    let mut zw = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut files: Vec<FileEntry> = Vec::new();
    zw.start_file("data.json", opts)
        .map_err(|e| AppError::Internal(format!("zip data: {e}")))?;
    zw.write_all(data_json)
        .map_err(|e| AppError::Internal(format!("zip write: {e}")))?;
    files.push(FileEntry {
        path: "data.json".to_string(),
        sha256: sha256_hex(data_json),
        bytes: data_json.len() as u64,
    });

    let mut media_listed = 0i64;
    for (name, bytes) in media {
        let zip_path = format!("media/{}", name);
        zw.start_file(&zip_path, opts)
            .map_err(|e| AppError::Internal(format!("zip media: {e}")))?;
        zw.write_all(bytes)
            .map_err(|e| AppError::Internal(format!("zip media write: {e}")))?;
        files.push(FileEntry {
            path: zip_path,
            sha256: sha256_hex(bytes),
            bytes: bytes.len() as u64,
        });
        media_listed += 1;
    }

    let manifest = Manifest {
        format: FORMAT.to_string(),
        format_version: FORMAT_VERSION,
        app_version: data.app_version.clone(),
        db_version: data.db_version,
        exported_at: data.exported_at,
        counts: Counts {
            categories: data.categories.len() as i64,
            entries: data.entries.len() as i64,
            media: media_listed,
        },
        files,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| AppError::Internal(format!("encode manifest: {e}")))?;
    zw.start_file("manifest.json", opts)
        .map_err(|e| AppError::Internal(format!("zip manifest: {e}")))?;
    zw.write_all(&manifest_bytes)
        .map_err(|e| AppError::Internal(format!("zip manifest write: {e}")))?;

    let _total = zw
        .finish()
        .map_err(|e| AppError::Internal(format!("zip finish: {e}")))?;
    let bytes = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);

    Ok(ExportSummary {
        categories: manifest.counts.categories,
        entries: manifest.counts.entries,
        media: manifest.counts.media,
        bytes,
    })
}

// ---------- 读取 + 校验 ----------

// S3：zip bomb / OOM 防护上限。
const READ_CAP: u64 = 1024 * 1024 * 1024; // 单成员解压后硬上限 1 GiB
const MAX_TOTAL_BYTES: u64 = 2 * 1024 * 1024 * 1024; // 包内总量上限 2 GiB
const MAX_FILES: usize = 500_000;
const MAX_ROWS: usize = 1_000_000;

fn read_zip_bytes(
    archive: &mut ZipArchive<BufReader<File>>,
    name: &str,
) -> Result<Vec<u8>, AppError> {
    let mut f = archive
        .by_name(name)
        .map_err(|_| AppError::Validation("包内缺少必需文件"))?;
    let mut buf = Vec::new();
    // 关键：不用 with_capacity(声明大小)，且 take 硬上限，避免声明小/实际大的解压炸弹撑爆内存。
    std::io::Read::take(&mut f, READ_CAP)
        .read_to_end(&mut buf)
        .map_err(|e| AppError::Internal(format!("read zip entry: {e}")))?;
    if buf.len() as u64 >= READ_CAP {
        return Err(AppError::Validation("包内单个文件过大"));
    }
    Ok(buf)
}

/// 打开 `.sujian`，校验 manifest（格式/版本 + 每个成员 SHA-256），返回已解析的 `BundleData`。
/// 校验不通过 → `VALIDATION`，绝不返回部分数据。
fn open_and_validate(
    source: &Path,
) -> Result<(ZipArchive<BufReader<File>>, BundleData, Manifest), AppError> {
    let file = File::open(source).map_err(|_| AppError::NotFound {
        what: "import bundle file",
    })?;
    let mut archive = ZipArchive::new(BufReader::new(file))
        .map_err(|e| AppError::ValidationMsg(format!("无效的 .sujian 包: {e}")))?;

    let manifest_bytes = read_zip_bytes(&mut archive, "manifest.json")?;
    let manifest: Manifest = serde_json::from_slice(&manifest_bytes)
        .map_err(|e| AppError::ValidationMsg(format!("manifest 解析失败: {e}")))?;
    if manifest.format != FORMAT {
        return Err(AppError::Validation("包格式不识别"));
    }
    if manifest.format_version != FORMAT_VERSION {
        return Err(AppError::ValidationMsg(format!(
            "不支持的包版本 v{}",
            manifest.format_version
        )));
    }

    // 逐成员 SHA-256 校验。
    for fe in &manifest.files {
        let bytes = read_zip_bytes(&mut archive, &fe.path)?;
        if bytes.len() as u64 != fe.bytes {
            return Err(AppError::ValidationMsg(format!(
                "包内容长度不符: {}",
                fe.path
            )));
        }
        if sha256_hex(&bytes) != fe.sha256 {
            return Err(AppError::ValidationMsg(format!(
                "包内容校验失败: {}",
                fe.path
            )));
        }
    }

    let data_bytes = read_zip_bytes(&mut archive, "data.json")?;
    let data: BundleData = serde_json::from_slice(&data_bytes)
        .map_err(|e| AppError::ValidationMsg(format!("data 解析失败: {e}")))?;
    if data.format != FORMAT || data.format_version != FORMAT_VERSION {
        return Err(AppError::Validation("data 版本与 manifest 不符"));
    }
    if data.entries.len() as i64 != manifest.counts.entries
        || data.categories.len() as i64 != manifest.counts.categories
    {
        return Err(AppError::Validation("清单计数与数据不一致"));
    }
    // S1：媒体文件名必须是纯 basename 且以内容 sha 为前缀，杜绝 ../ 或绝对路径写/删任意文件。
    for m in &data.media {
        if !is_safe_media_name(&m.name, &m.sha256) {
            return Err(AppError::Validation("媒体文件名非法"));
        }
    }
    // S3：总量/数量上限（配合 read_zip_bytes 的硬上限，防 zip bomb / OOM）。
    if manifest.files.len() > MAX_FILES {
        return Err(AppError::Validation("包内文件过多"));
    }
    let total: u64 = manifest.files.iter().map(|f| f.bytes).sum();
    if total > MAX_TOTAL_BYTES {
        return Err(AppError::Validation("包解压后总量过大"));
    }
    if data.entries.len() > MAX_ROWS
        || data.media.len() > MAX_ROWS
        || data.categories.len() > MAX_ROWS
    {
        return Err(AppError::Validation("条目/媒体/分类数量过多"));
    }
    // S4：深校验日期 / 正文 JSON / 媒体哈希，脏包整体拒绝。
    for e in &data.entries {
        if !crate::time::is_valid_date(&e.entry_date) {
            return Err(AppError::Validation("条目日期非法"));
        }
        if serde_json::from_str::<serde_json::Value>(&e.body_json).is_err() {
            return Err(AppError::Validation("条目正文 JSON 非法"));
        }
    }
    for m in &data.media {
        if !is_hex64(&m.sha256) {
            return Err(AppError::Validation("媒体哈希非法"));
        }
    }
    Ok((archive, data, manifest))
}

/// 64 位十六进制（SHA-256）校验。
fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// 校验媒体文件名：纯 basename、无路径分隔/穿越/盘符/NUL、以 sha 前缀命名、扩展名字符安全。
fn is_safe_media_name(name: &str, sha: &str) -> bool {
    if name.is_empty() || name.len() > 80 {
        return false;
    }
    if name.contains('/') || name.contains('\\') || name.contains(':') || name.contains('\0') {
        return false;
    }
    if name.contains("..") {
        return false;
    }
    // 必须是纯文件名（basename 等于自身）。
    if Path::new(name).file_name().and_then(|s| s.to_str()) != Some(name) {
        return false;
    }
    // 形如 `<sha>.<ext>`，ext 为 1..=6 位字母数字。
    if !sha.is_empty() && !name.starts_with(sha) {
        return false;
    }
    match name.rsplit_once('.') {
        Some((_, ext)) => {
            !ext.is_empty() && ext.len() <= 6 && ext.chars().all(|c| c.is_ascii_alphanumeric())
        }
        None => false,
    }
}

pub fn preview_import(conn: &Connection, source: &Path) -> Result<ImportPreview, AppError> {
    let (_archive, data, manifest) = open_and_validate(source)?;

    let mut new_categories = 0i64;
    for c in &data.categories {
        let exists: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM categories WHERE key=?1",
                params![c.key],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        if exists.is_none() {
            new_categories += 1;
        }
    }

    let mut conflict_entries = 0i64;
    for e in &data.entries {
        if e.is_conflict || e.deleted_at.is_some() {
            continue;
        }
        let collides: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM entries WHERE entry_date=?1 AND category_key=?2 AND is_conflict=0 AND deleted_at IS NULL",
                params![e.entry_date, e.category_key],
                |r| r.get(0),
            )
            .map_err(db_err)?;
        if collides > 0 {
            conflict_entries += 1;
        }
    }

    let mut duplicate_media = 0i64;
    for m in &data.media {
        let exists: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM media_assets WHERE sha256=?1",
                params![m.sha256],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        if exists.is_some() {
            duplicate_media += 1;
        }
    }

    Ok(ImportPreview {
        app_version: manifest.app_version,
        exported_at: manifest.exported_at,
        categories: manifest.counts.categories,
        entries: manifest.counts.entries,
        media: manifest.counts.media,
        new_categories,
        conflict_entries,
        duplicate_media,
    })
}

/// 导入 `.sujian`。`strategy`：`"skip"` 跳过冲突正式槽位，`"conflict"` 冲突项降级为可见副本。
/// 全程单事务；失败回滚并清理本次新建的媒体文件。
pub fn import_bundle(
    conn: &Connection,
    media_dir: &Path,
    source: &Path,
    strategy: &str,
) -> Result<ImportResult, AppError> {
    let (mut archive, data, _manifest) = open_and_validate(source)?;
    let strategy = if strategy == "skip" {
        "skip"
    } else {
        "conflict"
    };
    fs::create_dir_all(media_dir).map_err(|e| AppError::Internal(format!("mkdir media: {e}")))?;

    // 先把媒体字节读入内存（含 zip 读取，失败即在此中断，尚未改动 DB）。
    let mut media_blobs: HashMap<String, Vec<u8>> = HashMap::new();
    for m in &data.media {
        let zip_path = format!("media/{}", m.name);
        // 允许本机导出时缺失的媒体（未列入清单）→ 导入端按缺引用处理，不报错。
        if archive.by_name(&zip_path).is_err() {
            continue;
        }
        media_blobs.insert(m.name.clone(), read_zip_bytes(&mut archive, &zip_path)?);
    }

    let mut staged: Vec<PathBuf> = Vec::new(); // 本次新建的媒体文件，回滚时删除
    let mut result = ImportResult {
        entries_imported: 0,
        entries_skipped: 0,
        conflict_copies: 0,
        media_imported: 0,
        media_reused: 0,
        categories_created: 0,
        memos_imported: 0,
    };

    let mut body = |tx: &Connection| -> Result<(), AppError> {
        // 1) 分类
        for c in &data.categories {
            let n = tx
                .execute(
                    "INSERT OR IGNORE INTO categories(key,label,color,icon,sort_order,is_system,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    params![c.key, c.label, c.color, c.icon, c.sort_order, c.is_system as i64, c.created_at],
                )
                .map_err(db_err)?;
            if n > 0 {
                result.categories_created += 1;
            }
        }

        // 2) 媒体（sha 去重）→ 记录 incomingId → finalId
        let mut media_map: HashMap<String, String> = HashMap::new();
        for m in &data.media {
            if let Some(existing) = tx
                .query_row::<String, _, _>(
                    "SELECT id FROM media_assets WHERE sha256=?1",
                    params![m.sha256],
                    |r| r.get(0),
                )
                .optional()
                .map_err(db_err)?
            {
                media_map.insert(m.id.clone(), existing);
                result.media_reused += 1;
                continue;
            }
            if let Some(bytes) = media_blobs.get(&m.name) {
                let dest = media_dir.join(&m.name);
                let created = !dest.exists();
                if created {
                    fs::write(&dest, bytes)
                        .map_err(|e| AppError::Internal(format!("write media: {e}")))?;
                    staged.push(dest.clone());
                    // M3：图片按 sha 重新生成缩略图 sidecar，导入后封面/日历不再破图。
                    if m.kind == "image" {
                        let _ = crate::media::write_sidecars_from_main(media_dir, &m.sha256, bytes);
                    }
                }
            }
            let final_id = m.id.clone();
            tx.execute(
                "INSERT OR IGNORE INTO media_assets(id,sha256,kind,mime,path,width,height,duration_ms,bytes,in_backup,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                params![
                    final_id,
                    m.sha256,
                    m.kind,
                    m.mime,
                    media_dir.join(&m.name).to_string_lossy(),
                    m.width,
                    m.height,
                    m.duration_ms,
                    m.bytes,
                    m.in_backup as i64,
                    m.created_at
                ],
            )
            .map_err(db_err)?;
            media_map.insert(m.id.clone(), final_id);
            result.media_imported += 1;
        }

        // 3) 条目（绝不覆盖既有 id；同槽冲突按策略）。记录 incoming→final 供关联重映射（S4）。
        let mut entry_id_map: HashMap<String, String> = HashMap::new();
        for e in &data.entries {
            let mut final_id = e.id.clone();
            let id_taken: Option<i64> = tx
                .query_row(
                    "SELECT 1 FROM entries WHERE id=?1",
                    params![final_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(db_err)?;
            if id_taken.is_some() {
                final_id = uuid::Uuid::new_v4().simple().to_string();
            }
            let mut is_conflict = e.is_conflict;
            if !e.is_conflict && e.deleted_at.is_none() {
                let collides: i64 = tx
                    .query_row(
                        "SELECT COUNT(*) FROM entries WHERE entry_date=?1 AND category_key=?2 AND is_conflict=0 AND deleted_at IS NULL",
                        params![e.entry_date, e.category_key],
                        |r| r.get(0),
                    )
                    .map_err(db_err)?;
                if collides > 0 {
                    if strategy == "skip" {
                        result.entries_skipped += 1;
                        continue;
                    }
                    is_conflict = true;
                    result.conflict_copies += 1;
                }
            }
            tx.execute(
                "INSERT INTO entries(id,entry_date,category_key,title,body_json,word_count,search_text,is_conflict,deleted_at,created_at,updated_at,revision) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    final_id,
                    e.entry_date,
                    e.category_key,
                    e.title,
                    e.body_json,
                    e.word_count,
                    e.search_text,
                    is_conflict as i64,
                    e.deleted_at,
                    e.created_at,
                    e.updated_at,
                    e.revision
                ],
            )
            .map_err(db_err)?;
            if e.deleted_at.is_none() {
                index_fts(tx, &final_id, &e.search_text)?;
            }
            entry_id_map.insert(e.id.clone(), final_id);
            result.entries_imported += 1;
        }

        // 4) 条目-媒体关联（按 incoming→final 映射，避免 id 重映射后挂错/丢失，S4）
        for l in &data.entry_media {
            let final_eid = entry_id_map
                .get(&l.entry_id)
                .cloned()
                .unwrap_or_else(|| l.entry_id.clone());
            if let Some(mid) = media_map.get(&l.media_id) {
                if final_id_present(tx, &final_eid)? {
                    tx.execute(
                        "INSERT OR IGNORE INTO entry_media(entry_id, media_id) VALUES (?1,?2)",
                        params![final_eid, mid],
                    )
                    .map_err(db_err)?;
                }
            }
        }

        // 5) 备忘录分类
        for c in &data.memo_categories {
            tx.execute(
                "INSERT OR IGNORE INTO memo_categories(key,label,color,sort_order,created_at) VALUES (?1,?2,?3,?4,?5)",
                params![c.key, c.label, c.color, c.sort_order, c.created_at],
            )
            .map_err(db_err)?;
        }

        // 6) 备忘录（绝不覆盖既有 id；重映射供关联）
        let mut memo_id_map: HashMap<String, String> = HashMap::new();
        for mo in &data.memos {
            let mut final_id = mo.id.clone();
            let id_taken: Option<i64> = tx
                .query_row("SELECT 1 FROM memos WHERE id=?1", params![final_id], |r| r.get(0))
                .optional()
                .map_err(db_err)?;
            if id_taken.is_some() {
                final_id = uuid::Uuid::new_v4().simple().to_string();
            }
            tx.execute(
                "INSERT INTO memos(id,title,body_json,plain_text,category_key,tasks_json,fav,pin,freq,fdays,fmdates,ftime,deadline,done,done_at,revision,deleted_at,created_at,updated_at,remind) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)",
                params![
                    final_id,
                    mo.title,
                    mo.body_json,
                    mo.plain_text,
                    mo.category_key,
                    mo.tasks_json,
                    mo.fav as i64,
                    mo.pin as i64,
                    mo.freq,
                    mo.fdays,
                    mo.fmdates,
                    mo.ftime,
                    mo.deadline,
                    mo.done as i64,
                    mo.done_at,
                    mo.revision,
                    mo.deleted_at,
                    mo.created_at,
                    mo.updated_at,
                    mo.remind as i64
                ],
            )
            .map_err(db_err)?;
            if mo.deleted_at.is_none() {
                tx.execute("DELETE FROM memos_fts WHERE memo_id=?1", params![final_id])
                    .map_err(db_err)?;
                tx.execute(
                    "INSERT INTO memos_fts(memo_id, plain_text) VALUES (?1,?2)",
                    params![final_id, mo.plain_text],
                )
                .map_err(db_err)?;
            }
            memo_id_map.insert(mo.id.clone(), final_id);
            result.memos_imported += 1;
        }

        // 7) 便签-媒体关联
        for l in &data.memo_media {
            let final_mid = memo_id_map
                .get(&l.entry_id)
                .cloned()
                .unwrap_or_else(|| l.entry_id.clone());
            if let Some(media) = media_map.get(&l.media_id) {
                let present: Option<i64> = tx
                    .query_row("SELECT 1 FROM memos WHERE id=?1", params![final_mid], |r| r.get(0))
                    .optional()
                    .map_err(db_err)?;
                if present.is_some() {
                    tx.execute(
                        "INSERT OR IGNORE INTO memo_media(memo_id, media_id) VALUES (?1,?2)",
                        params![final_mid, media],
                    )
                    .map_err(db_err)?;
                }
            }
        }
        Ok(())
    };

    // 单事务：任一错误回滚 DB，并删除本次新建的媒体文件。
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    if let Err(e) = body(&tx) {
        drop(tx);
        for p in &staged {
            let _ = fs::remove_file(p);
        }
        return Err(e);
    }
    tx.commit().map_err(|e| {
        for p in &staged {
            let _ = fs::remove_file(p);
        }
        db_err(e)
    })?;
    Ok(result)
}

fn final_id_present(tx: &Connection, id: &str) -> Result<bool, AppError> {
    Ok(tx
        .query_row("SELECT 1 FROM entries WHERE id=?1", params![id], |r| {
            r.get::<_, i64>(0)
        })
        .optional()
        .map_err(db_err)?
        .is_some())
}

fn index_fts(conn: &Connection, entry_id: &str, hay: &str) -> Result<(), AppError> {
    conn.execute(
        "DELETE FROM entries_fts WHERE entry_id=?1",
        params![entry_id],
    )
    .map_err(db_err)?;
    conn.execute(
        "INSERT INTO entries_fts(entry_id, search_text) VALUES (?1, ?2)",
        params![entry_id, hay],
    )
    .map_err(db_err)?;
    Ok(())
}

fn db_err(e: rusqlite::Error) -> AppError {
    AppError::Internal(format!("db: {e}"))
}

/// 单篇导出：`format` = `"md"` | `"txt"`。返回文件内容（含标题/日期/分类抬头）。
/// 媒体节点经 mediaId→文件名映射解析（二进制与正文分离，此处只产出引用名）。
pub fn export_entry_document(
    conn: &Connection,
    entry_id: &str,
    format: &str,
) -> Result<String, AppError> {
    let (title, entry_date, category_key, body_json): (Option<String>, String, String, String) =
        conn.query_row(
            "SELECT title, entry_date, category_key, body_json FROM entries WHERE id=?1",
            params![entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|_| AppError::NotFound { what: "entry" })?;
    let category_label: String = conn
        .query_row(
            "SELECT label FROM categories WHERE key=?1",
            params![category_key],
            |r| r.get(0),
        )
        .optional()
        .map_err(db_err)?
        .unwrap_or_else(|| category_key.clone());

    // mediaId → 展示文件名（basename）。
    let mut names: HashMap<String, String> = HashMap::new();
    {
        let mut s = conn
            .prepare("SELECT id, path FROM media_assets")
            .map_err(db_err)?;
        let rows = s
            .query_map([], |r| {
                let id: String = r.get(0)?;
                let path: String = r.get(1)?;
                let name = Path::new(&path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_string();
                Ok((id, name))
            })
            .map_err(db_err)?;
        for row in rows {
            let (id, name) = row.map_err(db_err)?;
            names.insert(id, name);
        }
    }
    let lookup = |id: &str| names.get(id).cloned();

    if format == "txt" {
        let body = markdown::to_plain_text(&body_json)?;
        let head = format!(
            "{} · {} · {}",
            entry_date,
            category_label,
            title.clone().unwrap_or_default()
        );
        return Ok(format!("{head}\n\n{body}").trim().to_string());
    }
    let body = markdown::to_markdown(&body_json, &lookup)?;
    let heading = title.unwrap_or_else(|| "无标题".to_string());
    Ok(
        format!("# {heading}\n\n> {entry_date} · {category_label}\n\n{body}")
            .trim()
            .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::models::SaveEntryInput;
    use crate::db::repository;

    #[test]
    fn single_markdown_export_contains_header_and_media() {
        let c = conn();
        let e = repository::entry_get_or_create(&c, "2026-05-01", "life").unwrap();
        let body = serde_json::json!({
            "type": "doc",
            "content": [
                { "type": "paragraph", "content": [{ "type": "text", "text": "正文", "marks": [{ "type": "strong" }] }] },
                { "type": "image", "attrs": { "mediaId": "mm", "src": "" } }
            ]
        });
        repository::save_entry(
            &c,
            &SaveEntryInput {
                id: e.id.clone(),
                title: Some("五月".into()),
                body_json: body.to_string(),
                plain_text: "正文".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        c.execute(
            "INSERT INTO media_assets(id,sha256,kind,mime,path,created_at) VALUES('mm','aa','image','image/webp','C:/x/deadbeef.webp',0)",
            [],
        )
        .unwrap();

        let md = export_entry_document(&c, &e.id, "md").unwrap();
        assert!(md.contains("# 五月"));
        assert!(md.contains("2026-05-01"));
        assert!(md.contains("**正文**"));
        assert!(md.contains("deadbeef.webp"), "媒体应解析为文件名: {md}");

        let txt = export_entry_document(&c, &e.id, "txt").unwrap();
        assert!(!txt.contains("**")); // 纯文本剥离标记
        assert!(txt.contains("正文"));

        assert!(matches!(
            export_entry_document(&c, "nope", "md"),
            Err(AppError::NotFound { .. })
        ));
    }

    #[test]
    fn media_name_validation_blocks_traversal() {
        let sha = "a".repeat(64);
        assert!(is_safe_media_name(&format!("{sha}.webp"), &sha));
        assert!(!is_safe_media_name("../../evil.webp", &sha));
        assert!(!is_safe_media_name("/abs/path.webp", &sha));
        assert!(!is_safe_media_name("C:\\x\\y.webp", &sha));
        assert!(!is_safe_media_name("noext", &sha));
        assert!(!is_safe_media_name("other.webp", &sha)); // 非 sha 前缀
        assert!(!is_safe_media_name("", &sha));
    }

    #[test]
    fn reimport_remaps_media_link_to_new_entry_id() {
        let c = conn();
        let dir = tmp("idmap");
        let media = dir.join("media");
        let e = repository::entry_get_or_create(&c, "2026-04-01", "life").unwrap();
        let bytes = b"zzz-bytes".to_vec();
        let sha = sha256_hex(&bytes);
        fs::create_dir_all(&media).unwrap();
        fs::write(media.join(format!("{sha}.webp")), &bytes).unwrap();
        c.execute(
            "INSERT INTO media_assets(id,sha256,kind,mime,path,bytes,in_backup,created_at) VALUES('mm',?1,'image','image/webp',?2,9,0,0)",
            params![sha, media.join(format!("{sha}.webp")).to_string_lossy()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO entry_media(entry_id, media_id) VALUES(?1,'mm')",
            params![e.id],
        )
        .unwrap();

        let bundle = dir.join("g.sujian");
        export_bundle(&c, &media, &bundle).unwrap();
        let before: i64 = c
            .query_row("SELECT COUNT(*) FROM entry_media", [], |r| r.get(0))
            .unwrap();
        // 再导入同一库：条目 id 冲突被重映射，媒体按 sha 复用；关联应挂到重映射后的新条目。
        import_bundle(&c, &media, &bundle, "conflict").unwrap();
        let after: i64 = c
            .query_row("SELECT COUNT(*) FROM entry_media", [], |r| r.get(0))
            .unwrap();
        assert_eq!(after, before + 1, "重映射条目应保留其媒体关联");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_rejects_invalid_date() {
        let dir = tmp("baddate");
        let bundle = dir.join("h.sujian");
        let data_json = br#"{"format":"purenote.sujian","formatVersion":1,"appVersion":"0.1.0","dbVersion":2,"exportedAt":1,"categories":[],"entries":[{"id":"x1","entryDate":"2026-13-40","categoryKey":"life","title":null,"bodyJson":"{}","wordCount":0,"searchText":"","isConflict":false,"deletedAt":null,"createdAt":0,"updatedAt":0,"revision":1}],"media":[],"entryMedia":[]}"#.to_vec();
        write_bundle_from_parts(&bundle, &data_json, &[]).unwrap();
        let dst = conn();
        let r = import_bundle(&dst, &dir.join("m2"), &bundle, "conflict");
        assert!(
            matches!(r, Err(AppError::Validation(_))),
            "非法日期应被拒: {r:?}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        migrations::migrate(&c).unwrap();
        c
    }

    fn tmp(tag: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!("purenote-tr-{tag}-{}", std::process::id()));
        let _ = fs::create_dir_all(&p);
        p
    }

    fn seed(c: &Connection) -> Vec<String> {
        let mut ids = Vec::new();
        for (i, (date, cat, text)) in [
            ("2026-01-01", "life", "新年第一天"),
            ("2026-01-02", "work", "启动项目"),
            ("2026-01-03", "study", "读 SQLite 文档"),
        ]
        .iter()
        .enumerate()
        {
            let e = repository::entry_get_or_create(c, date, cat).unwrap();
            repository::save_entry(
                c,
                &SaveEntryInput {
                    id: e.id.clone(),
                    title: Some(format!("日记{}", i)),
                    body_json: format!("{{\"type\":\"doc\",\"content\":[{{\"type\":\"paragraph\",\"content\":[{{\"type\":\"text\",\"text\":\"{text}\"}}]}}]}}"),
                    plain_text: text.to_string(),
                    expected_revision: None,
                },
            )
            .unwrap();
            ids.push(e.id);
        }
        ids
    }

    #[test]
    fn roundtrip_preserves_entries_categories_dates_body() {
        let src = conn();
        seed(&src);
        let dir = tmp("rt");
        let bundle = dir.join("a.sujian");
        let media = dir.join("media-src");
        let sum = export_bundle(&src, &media, &bundle).unwrap();
        assert_eq!(sum.entries, 3);
        assert!(bundle.exists());

        let dst = conn(); // 全新库（仅内置分类种子）
        let res = import_bundle(&dst, &dir.join("media-dst"), &bundle, "conflict").unwrap();
        assert_eq!(res.entries_imported, 3);
        assert_eq!(res.entries_skipped, 0);

        // 日期 + 正文完整一致
        for date in ["2026-01-01", "2026-01-02", "2026-01-03"] {
            let got = repository::get_entry_by_date_category(
                &dst,
                date,
                if date == "2026-01-02" {
                    "work"
                } else if date == "2026-01-03" {
                    "study"
                } else {
                    "life"
                },
            )
            .unwrap()
            .expect("entry after roundtrip");
            let orig = repository::get_entry_by_date_category(&src, date, &got.category_key)
                .unwrap()
                .unwrap();
            assert_eq!(got.body_json, orig.body_json, "body must survive roundtrip");
            assert_eq!(got.entry_date, orig.entry_date);
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn conflict_skip_does_not_add() {
        let src = conn();
        seed(&src);
        let dir = tmp("skip");
        let bundle = dir.join("b.sujian");
        export_bundle(&src, &dir.join("m"), &bundle).unwrap();

        let dst = conn();
        // 预置同槽日记 → 触发冲突
        repository::entry_get_or_create(&dst, "2026-01-01", "life").unwrap();
        let res = import_bundle(&dst, &dir.join("m"), &bundle, "skip").unwrap();
        assert_eq!(res.entries_skipped, 1);
        assert_eq!(res.entries_imported, 2);
        // 原槽位仍只有那一条 life/01-01 的正式日记（未产生副本、未覆盖）
        let n: i64 = dst
            .query_row("SELECT COUNT(*) FROM entries WHERE entry_date='2026-01-01' AND category_key='life' AND is_conflict=0", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn conflict_strategy_creates_visible_copy() {
        let src = conn();
        seed(&src);
        let dir = tmp("copy");
        let bundle = dir.join("c.sujian");
        export_bundle(&src, &dir.join("m"), &bundle).unwrap();

        let dst = conn();
        repository::entry_get_or_create(&dst, "2026-01-01", "life").unwrap();
        let res = import_bundle(&dst, &dir.join("m"), &bundle, "conflict").unwrap();
        assert_eq!(res.conflict_copies, 1);
        let copies: i64 = dst
            .query_row("SELECT COUNT(*) FROM entries WHERE entry_date='2026-01-01' AND category_key='life' AND is_conflict=1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(copies, 1, "冲突副本必须可见地保留两份");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reimport_dedupes_media_and_is_idempotent_on_ids() {
        let c = conn();
        let dir = tmp("dedup");
        let media = dir.join("media");
        // 造一条带媒体的条目
        let e = repository::entry_get_or_create(&c, "2026-02-01", "life").unwrap();
        let bytes = b"fake-image-bytes".to_vec();
        let sha = sha256_hex(&bytes);
        fs::create_dir_all(&media).unwrap();
        fs::write(media.join(format!("{sha}.webp")), &bytes).unwrap();
        c.execute(
            "INSERT INTO media_assets(id,sha256,kind,mime,path,bytes,in_backup,created_at) VALUES('mm1',?1,'image','image/webp',?2,3,0,0)",
            params![sha, media.join(format!("{sha}.webp")).to_string_lossy()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO entry_media(entry_id, media_id) VALUES(?1,'mm1')",
            params![e.id],
        )
        .unwrap();

        let bundle = dir.join("d.sujian");
        let sum = export_bundle(&c, &media, &bundle).unwrap();
        assert_eq!(sum.media, 1);

        // 导入同一库：媒体按 sha 复用，不重复
        let res = import_bundle(&c, &media, &bundle, "conflict").unwrap();
        assert_eq!(res.media_reused, 1, "同 sha 媒体应复用");
        assert_eq!(res.media_imported, 0);
        let rows: i64 = c
            .query_row("SELECT COUNT(*) FROM media_assets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn tampered_bundle_fails_validation() {
        let src = conn();
        seed(&src);
        let dir = tmp("tamper");
        let bundle = dir.join("e.sujian");
        export_bundle(&src, &dir.join("m"), &bundle).unwrap();

        // 篡改：重新压一个包，但把 data.json 的 sha 写错（模拟损坏）。
        let raw = fs::read(&bundle).unwrap();
        // 简单破坏：翻转文件中部一个字节，ZIP 内容损坏应被拒绝（CRC 或校验失败）。
        let mut corrupted = raw.clone();
        let mid = corrupted.len() / 2;
        corrupted[mid] ^= 0xFF;
        let bad = dir.join("bad.sujian");
        fs::write(&bad, &corrupted).unwrap();

        let dst = conn();
        let before: i64 = dst
            .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
            .unwrap();
        let r = import_bundle(&dst, &dir.join("m"), &bad, "conflict");
        assert!(r.is_err(), "损坏包必须被拒绝");
        let after: i64 = dst
            .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(before, after, "校验失败不得改动数据库");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn preview_reports_conflicts_and_new_categories() {
        let src = conn();
        // 一条内置分类日记（将在目标端制造同槽冲突）+ 一条自定义分类日记（目标端缺该分类）。
        let life = repository::entry_get_or_create(&src, "2026-03-01", "life").unwrap();
        repository::save_entry(
            &src,
            &SaveEntryInput {
                id: life.id,
                title: None,
                body_json: "{}".into(),
                plain_text: "生活".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let custom =
            repository::add_category(&src, "宠物", "var(--sj-cat-custom)", "bookmark").unwrap();
        let pet = repository::entry_get_or_create(&src, "2026-03-02", &custom.key).unwrap();
        repository::save_entry(
            &src,
            &SaveEntryInput {
                id: pet.id,
                title: None,
                body_json: "{}".into(),
                plain_text: "猫咪".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let dir = tmp("preview");
        let bundle = dir.join("f.sujian");
        export_bundle(&src, &dir.join("m"), &bundle).unwrap();

        let dst = conn();
        // 目标端预置同槽 life 日记（触发冲突）；宠物分类缺失（计入 new_categories）。
        repository::entry_get_or_create(&dst, "2026-03-01", "life").unwrap();
        let p = preview_import(&dst, &bundle).unwrap();
        assert_eq!(p.new_categories, 1, "宠物分类在目标端缺失");
        assert_eq!(p.conflict_entries, 1, "life@03-01 同槽冲突");
        assert_eq!(p.entries, 2);
        let _ = fs::remove_dir_all(&dir);
    }
}
