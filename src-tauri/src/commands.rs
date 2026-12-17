//! Tauri IPC 命令。
//!
//! 这里只做「命令定义」——不直接操作数据库/文件。业务与持久化后续由 Core/Rust 层
//! 提供稳定服务，命令层负责参数校验与错误映射。返回 `Result<T, AppError>`，
//! 错误按 `src/ipc/types.ts` 的契约序列化为 `{ code, message }`。

use serde::Serialize;

use crate::applock::{self, AppLockStatus};
use crate::backup::provider;
use crate::backup::{self, BackupSummary, RestorePreview};
use crate::db::models::{
    CalendarDay, Category, CategoryCount, Entry, Memo, MemoCategory, MonthStats, SaveEntryInput,
    SaveMemoInput, SearchFilter, SearchResultPage, TimelineEntry,
};
use crate::db::{validate_snapshot, Db};
use crate::error::AppError;
use crate::media::MediaAsset;
use crate::transfer::{self, ExportSummary, ImportPreview, ImportResult};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

/// 把对话框返回的 `FilePath` 归一为本地路径。
fn fp_to_path(fp: FilePath) -> Option<PathBuf> {
    match fp {
        FilePath::Path(p) => Some(p),
        FilePath::Url(u) => u.to_file_path().ok(),
    }
}

/// `ping` 的返回负载。字段以 camelCase 暴露给前端。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResponse {
    pub server: String,
    pub version: String,
    /// 是否运行在 Tauri 桌面/移动宿主内。
    pub ready: bool,
    /// 主机本地毫秒时间戳。
    pub timestamp: i64,
}

/// 连通性探针：验证「前端 → IPC → Rust → 前端」这条链路是否打通。
#[tauri::command]
pub fn ping() -> Result<PingResponse, AppError> {
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| AppError::Internal(format!("system clock error: {e}")))?
        .as_millis() as i64;

    Ok(PingResponse {
        server: "purenote-core".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        ready: true,
        timestamp,
    })
}

/// 错误通道示例：用于验证前端能正确解析带错误码的 IPC 失败。
/// 后续接入真实业务后可移除。
#[tauri::command]
pub fn demo_not_found(entry_id: String) -> Result<(), AppError> {
    tracing::debug!(target: "ipc", "demo_not_found called for a stub id");
    Err(AppError::NotFound {
        what: if entry_id.is_empty() {
            "entry (empty id)"
        } else {
            "entry"
        },
    })
}

/// M0-01 spike：调用系统原生文件选择对话框（图片），返回所选路径。
/// 仅演示原生能力打通；真实媒体导入/压缩/去重属 M3(§5.6)。
#[tauri::command]
pub fn pick_media_file(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .set_title("选择图片")
        .add_filter("图片", &["png", "jpg", "jpeg", "webp", "gif"])
        .blocking_pick_file()
        .map(|p| p.to_string())
}

const AUDIO_EXTS: &[&str] = &["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"];
const VIDEO_EXTS: &[&str] = &["mp4", "webm", "mov", "m4v", "mkv", "avi"];

/// 按媒体类型（image|audio|video）弹出对应过滤的原生文件选择框；取消返回 null。
#[tauri::command]
pub fn pick_media_file_by_kind(app: AppHandle, kind: String) -> Option<String> {
    let (title, exts): (&str, &[&str]) = match kind.as_str() {
        "audio" => ("选择音频", AUDIO_EXTS),
        "video" => ("选择视频", VIDEO_EXTS),
        _ => ("选择图片", &["png", "jpg", "jpeg", "webp", "gif"]),
    };
    app.dialog()
        .file()
        .set_title(title)
        .add_filter(title, exts)
        .blocking_pick_file()
        .map(|p| p.to_string())
}

/// 由 kind + 扩展名推断 MIME（供 NodeView / asset 协议使用）。
fn mime_for(kind: &str, ext: &str) -> &'static str {
    match (kind, ext) {
        ("audio", "mp3") => "audio/mpeg",
        ("audio", "wav") => "audio/wav",
        ("audio", "m4a") | ("audio", "mp4") => "audio/mp4",
        ("audio", "aac") => "audio/aac",
        ("audio", "ogg") | ("audio", "oga") | ("audio", "opus") => "audio/ogg",
        ("audio", "flac") => "audio/flac",
        ("video", "mp4") | ("video", "m4v") => "video/mp4",
        ("video", "webm") => "video/webm",
        ("video", "mov") => "video/quicktime",
        ("video", "mkv") => "video/x-matroska",
        ("video", "avi") => "video/x-msvideo",
        _ => "application/octet-stream",
    }
}

/// 返回今天（本地日期）指定分类的日记，不存在则创建。
#[tauri::command]
pub fn get_today_entry(db: State<Db>, category: String) -> Result<Entry, AppError> {
    let date = crate::time::today_local();
    db.lock()
        .map(|c| crate::db::repository::entry_get_or_create(&c, &date, &category))?
}

#[tauri::command]
pub fn get_or_create_entry(
    db: State<Db>,
    date: String,
    category: String,
) -> Result<Entry, AppError> {
    db.lock()
        .map(|c| crate::db::repository::entry_get_or_create(&c, &date, &category))?
}

/// 只读取某天某分类现有正式日记（不创建）。
#[tauri::command]
pub fn get_entry_by_date(
    db: State<Db>,
    date: String,
    category: String,
) -> Result<Option<Entry>, AppError> {
    db.lock()
        .map(|c| crate::db::repository::get_entry_by_date_category(&c, &date, &category))?
}

#[tauri::command]
pub fn list_categories(db: State<Db>) -> Result<Vec<Category>, AppError> {
    db.lock()
        .map(|c| crate::db::repository::list_categories(&c))?
}

#[tauri::command]
pub fn save_entry(db: State<Db>, input: SaveEntryInput) -> Result<Entry, AppError> {
    db.lock()
        .map(|c| crate::db::repository::save_entry(&c, &input))?
}

#[tauri::command]
pub fn add_category(
    db: State<Db>,
    label: String,
    color: String,
    icon: String,
) -> Result<Category, AppError> {
    db.lock()
        .map(|c| crate::db::repository::add_category(&c, &label, &color, &icon))?
}

#[tauri::command]
pub fn delete_category(db: State<Db>, source: String, target: String) -> Result<u64, AppError> {
    db.lock()
        .map(|c| crate::db::repository::delete_category(&c, &source, &target))?
}

#[tauri::command]
pub fn update_category_color(
    db: State<Db>,
    key: String,
    color: String,
) -> Result<Category, AppError> {
    db.lock()
        .map(|c| crate::db::repository::update_category_color(&c, &key, &color))?
}

#[tauri::command]
pub fn set_category_hidden(
    db: State<Db>,
    key: String,
    hidden: bool,
) -> Result<Category, AppError> {
    db.lock()
        .map(|c| crate::db::repository::set_category_hidden(&c, &key, hidden))?
}

#[tauri::command]
pub fn restore_entry(db: State<Db>, id: String) -> Result<Entry, AppError> {
    db.lock()
        .map(|c| crate::db::repository::restore_entry(&c, &id))?
}

#[tauri::command]
pub fn delete_entry(db: State<Db>, id: String) -> Result<(), AppError> {
    db.lock()
        .map(|c| crate::db::repository::soft_delete(&c, &id))?
}

#[tauri::command]
pub fn list_entries(db: State<Db>, category: String) -> Result<Vec<Entry>, AppError> {
    db.lock()
        .map(|c| crate::db::repository::list_entries_by_category(&c, &category))?
}

#[tauri::command]
pub fn save_draft(
    db: State<Db>,
    key: String,
    body_json: String,
    base_revision: Option<i64>,
) -> Result<(), AppError> {
    db.lock()
        .map(|c| crate::db::repository::save_draft(&c, &key, &body_json, base_revision))?
}

#[tauri::command]
pub fn load_draft(db: State<Db>, key: String) -> Result<Option<(String, Option<i64>)>, AppError> {
    db.lock()
        .map(|c| crate::db::repository::load_draft(&c, &key))?
}

#[tauri::command]
pub fn clear_draft(db: State<Db>, key: String) -> Result<(), AppError> {
    db.lock()
        .map(|c| crate::db::repository::clear_draft(&c, &key))?
}

#[tauri::command]
pub fn list_trash(db: State<Db>) -> Result<Vec<Entry>, AppError> {
    db.lock().map(|c| crate::db::repository::list_trash(&c))?
}

#[tauri::command]
pub fn search_entries(
    db: State<Db>,
    query: String,
    filter: Option<SearchFilter>,
    offset: Option<i64>,
    limit: Option<i64>,
) -> Result<SearchResultPage, AppError> {
    let f = filter.unwrap_or_default();
    db.lock().map(|c| {
        crate::db::repository::search_page(&c, &query, &f, offset.unwrap_or(0), limit.unwrap_or(50))
    })?
}

#[tauri::command]
pub fn calendar_month(db: State<Db>, year: i32, month: i32) -> Result<Vec<CalendarDay>, AppError> {
    db.lock()
        .map(|c| crate::db::repository::calendar_month(&c, year, month))?
}

#[tauri::command]
pub fn calendar_range(
    db: State<Db>,
    start: String,
    end: String,
) -> Result<Vec<CalendarDay>, AppError> {
    db.lock()
        .map(|c| crate::db::repository::calendar_range(&c, &start, &end))?
}

#[tauri::command]
pub fn month_stats(db: State<Db>, year: i32, month: i32) -> Result<MonthStats, AppError> {
    db.lock()
        .map(|c| crate::db::repository::month_stats(&c, year, month))?
}

#[tauri::command]
pub fn timeline_page(
    db: State<Db>,
    before_date: Option<String>,
    before_created_at: Option<i64>,
    before_id: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<TimelineEntry>, AppError> {
    let lim = limit.unwrap_or(50).clamp(1, 200);
    db.lock().map(|c| {
        crate::db::repository::timeline_page(
            &c,
            before_date.as_deref(),
            before_created_at,
            before_id.as_deref(),
            lim,
        )
    })?
}

#[tauri::command]
pub fn append_conflict_copy(
    db: State<Db>,
    date: String,
    category: String,
) -> Result<Entry, AppError> {
    db.lock()
        .map(|c| crate::db::repository::append_conflict_copy(&c, &date, &category))?
}

#[tauri::command]
pub fn today_category_counts(db: State<Db>, date: String) -> Result<Vec<CategoryCount>, AppError> {
    db.lock().map(|c| {
        crate::db::repository::today_category_counts(&c, &date).map(|v| {
            v.into_iter()
                .map(|(key, count)| CategoryCount { key, count })
                .collect::<Vec<_>>()
        })
    })?
}

fn snapshot_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    Ok(base.join("snapshots"))
}

fn media_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    Ok(base.join("media"))
}

/// 从磁盘路径导入一张图片（内容寻址、去重、方向修正、剥离 EXIF/GPS、缩放）。
#[tauri::command]
pub fn import_image(app: AppHandle, db: State<Db>, path: String) -> Result<MediaAsset, AppError> {
    let dir = media_dir(&app)?;
    let bytes = std::fs::read(&path).map_err(|_| AppError::NotFound {
        what: "media source file",
    })?;
    db.lock()
        .map(|c| crate::media::import_image(&c, &dir, &bytes))?
}

/// 从字节导入图片（拖拽/剪贴板粘贴走这条；失败回滚由 media::import_image 保证）。
#[tauri::command]
pub fn import_image_bytes(
    app: AppHandle,
    db: State<Db>,
    bytes: Vec<u8>,
) -> Result<MediaAsset, AppError> {
    let dir = media_dir(&app)?;
    db.lock()
        .map(|c| crate::media::import_image(&c, &dir, &bytes))?
}

/// 导入音频/视频（内容寻址、去重、原样存储）；图片类型转交既有处理管线。
#[tauri::command]
pub fn import_media_file(
    app: AppHandle,
    db: State<Db>,
    path: String,
    kind: String,
) -> Result<MediaAsset, AppError> {
    if kind != "audio" && kind != "video" {
        return import_image(app, db, path);
    }
    let dir = media_dir(&app)?;
    let bytes = std::fs::read(&path).map_err(|_| AppError::NotFound {
        what: "media source file",
    })?;
    // 仅取扩展名字母数字、限长，避免异常字符进入内容寻址文件名。
    let raw_ext = PathBuf::from(&path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let clean: String = raw_ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(6)
        .collect();
    let ext = if clean.is_empty() {
        if kind == "audio" {
            "m4a".to_string()
        } else {
            "mp4".to_string()
        }
    } else {
        clean
    };
    let mime = mime_for(&kind, &ext);
    db.lock()
        .map(|c| crate::media::import_media(&c, &dir, &bytes, &kind, &ext, &mime))?
}

/// 拖拽/粘贴导入音频/视频（按字节，内容寻址、去重、原样存储）；图片转交既有管线。
#[tauri::command]
pub fn import_media_bytes(
    app: AppHandle,
    db: State<Db>,
    kind: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<MediaAsset, AppError> {
    if kind != "audio" && kind != "video" {
        return import_image_bytes(app, db, bytes);
    }
    let dir = media_dir(&app)?;
    let raw_ext = PathBuf::from(&name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let clean: String = raw_ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(6)
        .collect();
    let ext = if clean.is_empty() {
        if kind == "audio" {
            "m4a".to_string()
        } else {
            "mp4".to_string()
        }
    } else {
        clean
    };
    let mime = mime_for(&kind, &ext);
    db.lock()
        .map(|c| crate::media::import_media(&c, &dir, &bytes, &kind, &ext, &mime))?
}

#[tauri::command]
pub fn get_media(db: State<Db>, id: String) -> Result<MediaAsset, AppError> {
    db.lock().map(|c| crate::media::get_asset(&c, &id))?
}

/// 读取媒体原始字节（供移动端把视频/音频转成 blob 播放，绕开 asset 协议的 Range/CORS 限制）。
/// 用 raw IPC 响应返回二进制，避免序列化成大数组。
#[tauri::command]
pub fn read_media_bytes(db: State<Db>, id: String) -> Result<tauri::ipc::Response, AppError> {
    let path = db
        .lock()
        .map(|c| crate::media::get_asset(&c, &id).map(|a| a.path))??;
    let bytes = std::fs::read(&path).map_err(|_| AppError::NotFound { what: "media file" })?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 按媒体目录内文件绝对路径读取原始字节（供移动端把视频封面转 blob 显示首帧）。
/// 安全：仅允许 media_dir 之下的文件，杜绝任意路径读取。
#[tauri::command]
pub fn read_media_bytes_at(app: AppHandle, path: String) -> Result<tauri::ipc::Response, AppError> {
    let dir = media_dir(&app)?;
    let target = std::path::Path::new(&path);
    let base = std::fs::canonicalize(&dir).map_err(|_| AppError::NotFound { what: "media dir" })?;
    let canon =
        std::fs::canonicalize(target).map_err(|_| AppError::NotFound { what: "media file" })?;
    if !canon.starts_with(&base) {
        return Err(AppError::Validation("非法的媒体路径"));
    }
    let bytes = std::fs::read(&canon).map_err(|_| AppError::NotFound { what: "media file" })?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn delete_media(db: State<Db>, id: String) -> Result<(), AppError> {
    db.lock().map(|c| crate::media::mark_deleted(&c, &id))?
}

#[tauri::command]
pub fn restore_media(db: State<Db>, id: String) -> Result<(), AppError> {
    db.lock().map(|c| crate::media::restore(&c, &id))?
}

/// 关联日记条目与媒体资源（正文节点只引用 mediaId）。
#[tauri::command]
pub fn link_media(db: State<Db>, entry_id: String, media_id: String) -> Result<(), AppError> {
    db.lock()
        .map(|c| crate::media::link_entry_media(&c, &entry_id, &media_id))?
}

#[tauri::command]
pub fn gc_media(app: AppHandle, db: State<Db>) -> Result<usize, AppError> {
    const UNDO_WINDOW: i64 = 30 * 24 * 3600 * 1000; // 30 天
    let dir = media_dir(&app)?;
    db.lock().map(|c| {
        let purged = crate::media::gc(&c, crate::time::now_ms(), UNDO_WINDOW)?;
        let orphans = crate::media::sweep_orphans(&c, &dir)?;
        Ok(purged + orphans)
    })?
}

#[tauri::command]
pub fn create_snapshot(app: AppHandle, db: State<Db>, label: String) -> Result<String, AppError> {
    let dir = snapshot_dir(&app)?;
    let path = db.snapshot(&dir, &label)?;
    Ok(path.display().to_string())
}

#[tauri::command]
pub fn list_snapshots(app: AppHandle) -> Result<Vec<String>, AppError> {
    let dir = snapshot_dir(&app)?;
    let mut out = Vec::new();
    if dir.exists() {
        for entry in
            std::fs::read_dir(&dir).map_err(|e| AppError::Internal(format!("read dir: {e}")))?
        {
            let p = entry
                .map_err(|e| AppError::Internal(format!("dir entry: {e}")))?
                .path();
            if p.extension().and_then(|s| s.to_str()) == Some("db") {
                out.push(p.display().to_string());
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn inspect_snapshot(app: AppHandle, path: String) -> Result<crate::db::SnapshotInfo, AppError> {
    // 仅允许快照目录内的文件，避免任意路径读取。
    let dir = snapshot_dir(&app)?;
    let target = PathBuf::from(&path);
    if target.parent().map(|p| p == dir.as_path()).unwrap_or(false) {
        validate_snapshot(&target)
    } else {
        Err(AppError::Validation("非法快照路径"))
    }
}

// ---------- 数据迁移（§5.7） ----------

/// 弹出「另存为」选择导出目标路径（`.sujian`）。取消返回 null。
#[tauri::command]
pub fn pick_export_path(app: AppHandle, default_name: String) -> Option<String> {
    app.dialog()
        .file()
        .set_file_name(&default_name)
        .add_filter("素笺数据包", &["sujian"])
        .blocking_save_file()
        .and_then(fp_to_path)
        .map(|p| p.display().to_string())
}

/// 弹出「打开」选择待导入的 `.sujian` 路径。取消返回 null。
#[tauri::command]
pub fn pick_import_path(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .add_filter("素笺数据包", &["sujian"])
        .blocking_pick_file()
        .and_then(fp_to_path)
        .map(|p| p.display().to_string())
}

/// 导出全量数据到指定路径，返回统计摘要。
#[tauri::command]
pub fn export_bundle(
    app: AppHandle,
    db: State<Db>,
    path: String,
) -> Result<ExportSummary, AppError> {
    let dir = media_dir(&app)?;
    let dest = PathBuf::from(&path);
    db.lock()
        .map(|c| transfer::export_bundle(&c, &dir, &dest))?
}

/// 预览导入：校验包并给出与目标库的冲突/去重统计。
#[tauri::command]
pub fn preview_import_bundle(db: State<Db>, path: String) -> Result<ImportPreview, AppError> {
    let src = PathBuf::from(&path);
    db.lock().map(|c| transfer::preview_import(&c, &src))?
}

/// 执行导入。`strategy`：`skip` 跳过同槽冲突，`conflict` 冲突项保留为可见副本。
#[tauri::command]
pub fn import_bundle(
    app: AppHandle,
    db: State<Db>,
    path: String,
    strategy: String,
) -> Result<ImportResult, AppError> {
    let dir = media_dir(&app)?;
    let src = PathBuf::from(&path);
    db.lock()
        .map(|c| transfer::import_bundle(&c, &dir, &src, &strategy))?
}

/// 单篇导出为 Markdown / TXT 到指定路径。`format`：`md` | `txt`。
#[tauri::command]
pub fn export_entry_document(
    app: AppHandle,
    db: State<Db>,
    entry_id: String,
    path: String,
    format: String,
) -> Result<(), AppError> {
    // 导出文件名由前端在保存对话框中确定；这里只负责取内容再落盘。
    let guard = db.lock()?;
    let content = transfer::export_entry_document(&guard, &entry_id, &format)?;
    drop(guard);
    let _ = &app;
    std::fs::write(PathBuf::from(&path), content.as_bytes())
        .map_err(|e| AppError::Internal(format!("write export: {e}")))
}

// ---------- 加密备份（§5.8 M4） ----------

fn staging_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    Ok(base.join("staging"))
}

/// 生成加密备份 `.sujianx`：弹出保存框 → 逐对象 AES-GCM 加密落盘。取消返回 null。
#[tauri::command]
pub fn create_backup(
    app: AppHandle,
    db: State<Db>,
    password: String,
) -> Result<Option<BackupSummary>, AppError> {
    let password = provider::resolve_password(&password)?;
    let default = format!("purenote-{}.sujianx", crate::time::now_ms());
    let chosen = app
        .dialog()
        .file()
        .set_file_name(&default)
        .add_filter("素笺加密备份", &["sujianx"])
        .blocking_save_file();
    let Some(path) = chosen.and_then(fp_to_path) else {
        return Ok(None);
    };
    let mdir = media_dir(&app)?;
    let conn = db.lock()?;
    let sum = backup::create_encrypted_bundle(&conn, &mdir, &path, &password)?;
    Ok(Some(sum))
}

/// 选择待恢复的 `.sujianx` 文件路径；取消返回 null。
#[tauri::command]
pub fn pick_restore_path(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .add_filter("素笺加密备份", &["sujianx"])
        .blocking_pick_file()
        .and_then(fp_to_path)
        .map(|p| p.display().to_string())
}

/// 解密并 staging 预览（不落库）：口令错误 / 篡改在此步即失败。
#[tauri::command]
pub fn preview_restore(
    app: AppHandle,
    db: State<Db>,
    path: String,
    password: String,
) -> Result<RestorePreview, AppError> {
    let password = provider::resolve_password(&password)?;
    let staging = staging_dir(&app)?;
    let conn = db.lock()?;
    backup::restore_preview(&conn, &PathBuf::from(&path), &password, &staging)
}

/// 确认合并（复用 `.sujian` 导入的冲突策略 + 单事务回滚）。`strategy`：skip|conflict。
#[tauri::command]
pub fn restore_backup(
    app: AppHandle,
    db: State<Db>,
    path: String,
    password: String,
    strategy: String,
) -> Result<crate::transfer::ImportResult, AppError> {
    let password = provider::resolve_password(&password)?;
    let staging = staging_dir(&app)?;
    let mdir = media_dir(&app)?;
    let conn = db.lock()?;
    backup::restore_merge(
        &conn,
        &mdir,
        &PathBuf::from(&path),
        &password,
        &staging,
        &strategy,
    )
}

// ---------- 云备份（§5.8 / M4 邮箱通道） ----------

/// 邮箱备份配置视图（含「是否已存授权码」）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupConfigView {
    pub config: provider::BackupConfig,
    pub has_auth_code: bool,
}

#[tauri::command]
pub fn get_backup_config(db: State<Db>) -> Result<BackupConfigView, AppError> {
    let conn = db.lock()?;
    let mut cfg = provider::load_config(&conn)?;
    // 重装后本地库被清空：若配置为空，尝试从系统安全区镜像恢复云端配置。
    if cfg.email.trim().is_empty() {
        if let Some(m) = provider::load_config_mirror() {
            if !m.email.trim().is_empty() {
                let _ = provider::save_config(&conn, &m);
                cfg = m;
            }
        }
    }
    let has = provider::has_auth_code(&cfg.email);
    Ok(BackupConfigView {
        config: cfg,
        has_auth_code: has,
    })
}

#[tauri::command]
pub fn save_backup_config(db: State<Db>, config: provider::BackupConfig) -> Result<(), AppError> {
    let conn = db.lock()?;
    provider::save_config(&conn, &config)?;
    provider::save_config_mirror(&config);
    Ok(())
}

#[tauri::command]
pub fn set_backup_auth(db: State<Db>, code: String) -> Result<(), AppError> {
    let conn = db.lock()?;
    let cfg = provider::load_config(&conn)?;
    if cfg.email.trim().is_empty() {
        return Err(AppError::Validation("请先填写并保存邮箱"));
    }
    provider::set_auth_code(&cfg.email, &code)
}

#[tauri::command]
pub fn clear_backup_auth(db: State<Db>) -> Result<(), AppError> {
    let conn = db.lock()?;
    let cfg = provider::load_config(&conn)?;
    provider::clear_auth_code(&cfg.email)
}

/// 保存备份口令到系统安全区（持久模式）。空口令拒绝。
#[tauri::command]
pub fn save_backup_password(password: String) -> Result<(), AppError> {
    if password.is_empty() {
        return Err(AppError::Validation("口令不能为空"));
    }
    provider::set_backup_password(&password)
}

/// 是否已保存备份口令。
#[tauri::command]
pub fn get_backup_password_status() -> bool {
    provider::has_backup_password()
}

/// 清除系统安全区中的备份口令（切换到一次性模式）。
#[tauri::command]
pub fn clear_backup_password() -> Result<(), AppError> {
    provider::clear_backup_password()
}

#[tauri::command]
pub async fn backup_test_connection(db: State<'_, Db>) -> Result<(), AppError> {
    let (cfg, auth) = load_cfg_auth(&db)?;
    tauri::async_runtime::spawn_blocking(move || provider::test_connection(&cfg, &auth))
        .await
        .map_err(|e| AppError::Internal(format!("join: {e}")))?
}

/// 云备份进度事件负载（事件名 `cloud-backup-progress`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CloudProgress {
    /// `pack`＝本地生成备份包（不确定进度）；`upload`＝数据块上传（确定进度）。
    stage: &'static str,
    done: usize,
    total: usize,
    bytes: u64,
}

/// 云备份（CDC 增量）：按 `encrypt` 生成包 → 成员分别 CDC 分块 → 只上传云端缺失的数据块 + 清单。
/// 网络在后台线程执行；每上传一个数据块发一次 `cloud-backup-progress`。
#[tauri::command]
pub async fn cloud_backup(
    app: AppHandle,
    db: State<'_, Db>,
    encrypt: bool,
    password: String,
    full: Option<bool>,
) -> Result<Option<provider::TransmitReport>, AppError> {
    let full = full.unwrap_or(false);
    let password = if encrypt {
        provider::resolve_password(&password)?
    } else {
        String::new()
    };
    // 全量上传：先彻底清空远端备份与本地块索引，随后重新上传完整数据块集与新清单。
    if full {
        let (cfg, auth) = load_cfg_auth(&db)?;
        let _ =
            tauri::async_runtime::spawn_blocking(move || provider::prune_all_remote(&cfg, &auth))
                .await
                .map_err(|e| AppError::Internal(format!("join: {e}")))?;
        let conn = db.lock()?;
        provider::clear_chunk_index(&conn)?;
    }
    let _ = app.emit(
        "cloud-backup-progress",
        CloudProgress {
            stage: "pack",
            done: 0,
            total: 0,
            bytes: 0,
        },
    );
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    let cloud = base.join("cloud");
    std::fs::create_dir_all(&cloud).map_err(|e| AppError::Internal(format!("mkdir cloud: {e}")))?;
    let mdir = media_dir(&app)?;
    let stamp = crate::time::now_ms();
    let (cfg, auth, bytes, known) = {
        let conn = db.lock()?;
        let cfg = provider::load_config(&conn)?;
        if !provider::network_allowed(&cfg) {
            return Err(AppError::Offline);
        }
        let auth = provider::get_auth_code(&cfg.email)?
            .ok_or_else(|| AppError::Validation("请先保存授权码"))?;
        let dest = if encrypt {
            let p = cloud.join(format!("{stamp}.sujianx"));
            backup::create_encrypted_bundle(&conn, &mdir, &p, &password)?;
            p
        } else {
            let p = cloud.join(format!("{stamp}.sujian"));
            transfer::export_bundle(&conn, &mdir, &p)?;
            p
        };
        let bytes =
            std::fs::read(&dest).map_err(|e| AppError::Internal(format!("read bundle: {e}")))?;
        let _ = std::fs::remove_file(&dest);
        let known = provider::load_chunk_index(&conn);
        (cfg, auth, bytes, known)
    };
    let app2 = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        provider::upload_incremental(&cfg, &auth, &bytes, &known, |done, total| {
            let _ = app2.emit(
                "cloud-backup-progress",
                CloudProgress {
                    stage: "upload",
                    done,
                    total,
                    bytes: 0,
                },
            );
        })
    })
    .await
    .map_err(|e| AppError::Internal(format!("join: {e}")))?;
    let (report, new_hashes) = result?;
    // 合并新上传数据块 hash 到本地索引。
    {
        let conn = db.lock()?;
        let mut idx = provider::load_chunk_index(&conn);
        for h in new_hashes {
            idx.insert(h);
        }
        provider::save_chunk_index(&conn, &idx)?;
    }
    Ok(Some(report))
}

/// 列出远端快照（新→旧）。
#[tauri::command]
pub async fn cloud_list(db: State<'_, Db>) -> Result<Vec<provider::RemoteSnapshot>, AppError> {
    let (cfg, auth) = load_cfg_auth(&db)?;
    tauri::async_runtime::spawn_blocking(move || provider::list_remote(&cfg, &auth))
        .await
        .map_err(|e| AppError::Internal(format!("join: {e}")))?
}

/// 云端下载结果：落地路径 + 是否加密（由包内容自动判定，供前端选择解密恢复或明文导入）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudBundle {
    pub path: String,
    pub encrypted: bool,
}

/// 下载并重组指定快照到 staging，按包内容自动判定加密/明文（含 `header.json`＝加密，否则明文）。
#[tauri::command]
pub async fn cloud_fetch(
    app: AppHandle,
    db: State<'_, Db>,
    snapshot_id: String,
) -> Result<CloudBundle, AppError> {
    let (cfg, auth) = load_cfg_auth(&db)?;
    let sid = snapshot_id.clone();
    let bytes =
        tauri::async_runtime::spawn_blocking(move || provider::fetch_bundle(&cfg, &auth, &sid))
            .await
            .map_err(|e| AppError::Internal(format!("join: {e}")))??;
    let staging = staging_dir(&app)?;
    std::fs::create_dir_all(&staging)
        .map_err(|e| AppError::Internal(format!("mkdir staging: {e}")))?;
    // 两种包都是 ZIP：加密包含 header.json，明文包含 manifest.json。按条目名判定。
    let encrypted = match zip::ZipArchive::new(std::io::Cursor::new(&bytes)) {
        Ok(ar) => ar.file_names().any(|n| n == "header.json"),
        Err(_) => true, // 打不开则按加密处理，交给后续解密步骤报明确错误
    };
    let ext = if encrypted { "sujianx" } else { "sujian" };
    let path = staging.join(format!("cloud-{snapshot_id}.{ext}"));
    std::fs::write(&path, &bytes)
        .map_err(|e| AppError::Internal(format!("write cloud bundle: {e}")))?;
    Ok(CloudBundle {
        path: path.display().to_string(),
        encrypted,
    })
}

/// 「全量备份（读取）」：先彻底清空本地全部日记数据，再把指定云端快照完整还原。
/// 破坏性操作——前端须二次确认。恢复走与本地恢复相同的 staging→合并路径，失败整体回滚。
#[tauri::command]
pub async fn cloud_full_restore(
    app: AppHandle,
    db: State<'_, Db>,
    snapshot_id: String,
    password: String,
) -> Result<crate::transfer::ImportResult, AppError> {
    let (cfg, auth) = load_cfg_auth(&db)?;
    let sid = snapshot_id.clone();
    let bytes =
        tauri::async_runtime::spawn_blocking(move || provider::fetch_bundle(&cfg, &auth, &sid))
            .await
            .map_err(|e| AppError::Internal(format!("join: {e}")))??;
    let password = provider::resolve_password(&password)?;
    let staging = staging_dir(&app)?;
    std::fs::create_dir_all(&staging)
        .map_err(|e| AppError::Internal(format!("mkdir staging: {e}")))?;
    let encrypted = match zip::ZipArchive::new(std::io::Cursor::new(&bytes)) {
        Ok(ar) => ar.file_names().any(|n| n == "header.json"),
        Err(_) => true,
    };
    let ext = if encrypted { "sujianx" } else { "sujian" };
    let path = staging.join(format!("cloud-full-{snapshot_id}.{ext}"));
    std::fs::write(&path, &bytes)
        .map_err(|e| AppError::Internal(format!("write cloud bundle: {e}")))?;
    let mdir = media_dir(&app)?;
    let conn = db.lock()?;
    // 先清空本地（空库不会与快照冲突），再整包还原。
    crate::db::repository::wipe_journal_data(&conn)?;
    backup::restore_merge(&conn, &mdir, &path, &password, &staging, "conflict")
}

/// 删除远端指定快照。
#[tauri::command]
pub async fn cloud_delete(db: State<'_, Db>, snapshot_id: String) -> Result<usize, AppError> {
    let (cfg, auth) = load_cfg_auth(&db)?;
    tauri::async_runtime::spawn_blocking(move || provider::delete_remote(&cfg, &auth, &snapshot_id))
        .await
        .map_err(|e| AppError::Internal(format!("join: {e}")))?
}

/// 清理远端旧快照：只保留最新 `keep` 份，删除其余。返回删除的邮件数。
#[tauri::command]
pub async fn cloud_prune(db: State<'_, Db>, keep: usize) -> Result<usize, AppError> {
    let (cfg, auth) = load_cfg_auth(&db)?;
    tauri::async_runtime::spawn_blocking(move || provider::prune_remote(&cfg, &auth, keep))
        .await
        .map_err(|e| AppError::Internal(format!("join: {e}")))?
}

/// 彻底清空云端备份：删除文件夹内所有本应用备份邮件（清单 + 数据块 + 旧版残留），并清空本地块索引以便下次全量重传。
#[tauri::command]
pub async fn cloud_prune_all(db: State<'_, Db>) -> Result<usize, AppError> {
    let (cfg, auth) = load_cfg_auth(&db)?;
    let n = tauri::async_runtime::spawn_blocking(move || provider::prune_all_remote(&cfg, &auth))
        .await
        .map_err(|e| AppError::Internal(format!("join: {e}")))?;
    let conn = db.lock()?;
    provider::clear_chunk_index(&conn)?;
    n
}

/// 读取配置 + 授权码（授权码来自 keyring，不入配置）。
fn load_cfg_auth(db: &State<Db>) -> Result<(provider::BackupConfig, String), AppError> {
    let conn = db.lock()?;
    let cfg = provider::load_config(&conn)?;
    let auth = provider::get_auth_code(&cfg.email)?
        .ok_or_else(|| AppError::Validation("请先保存授权码"))?;
    Ok((cfg, auth))
}

// ---------- 应用锁 + 数据目录（§5.9 M5） ----------

/// 数据目录信息（供设置「数据管理」展示与打开）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirs {
    pub data_dir: String,
    pub db_path: String,
    pub media_dir: String,
    pub snapshots_dir: String,
}

#[tauri::command]
pub fn data_dirs(app: AppHandle) -> Result<DataDirs, AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    Ok(DataDirs {
        data_dir: base.display().to_string(),
        db_path: base.join("purenote.db").display().to_string(),
        media_dir: media_dir(&app)?.display().to_string(),
        snapshots_dir: snapshot_dir(&app)?.display().to_string(),
    })
}

/// 用系统文件管理器打开应用数据目录。
#[tauri::command]
pub fn open_data_dir(app: AppHandle) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    std::fs::create_dir_all(&base).map_err(|e| AppError::Internal(format!("mkdir: {e}")))?;
    app.opener()
        .open_path(base.display().to_string(), None::<String>)
        .map_err(|e| AppError::Internal(format!("open dir: {e}")))
}

/// F19：在系统文件管理器中打开给定文件所在目录（备份「打开位置」）。
#[tauri::command]
pub fn reveal_path(app: AppHandle, path: String) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let p = PathBuf::from(&path);
    let dir = p.parent().map(|d| d.to_path_buf()).unwrap_or(p);
    std::fs::create_dir_all(&dir).map_err(|e| AppError::Internal(format!("mkdir: {e}")))?;
    app.opener()
        .open_path(dir.display().to_string(), None::<String>)
        .map_err(|e| AppError::Internal(format!("open dir: {e}")))
}

#[tauri::command]
pub fn app_lock_status(db: State<Db>) -> Result<AppLockStatus, AppError> {
    db.lock().map(|c| applock::status(&c))?
}

#[tauri::command]
pub fn app_lock_set(db: State<Db>, pin: String, old_pin: Option<String>) -> Result<(), AppError> {
    db.lock()
        .map(|c| applock::set_pin(&c, &pin, old_pin.as_deref()))?
}

#[tauri::command]
pub fn app_lock_verify(db: State<Db>, pin: String) -> Result<bool, AppError> {
    db.lock().map(|c| applock::verify(&c, &pin))?
}

#[tauri::command]
pub fn app_lock_disable(db: State<Db>, pin: String) -> Result<(), AppError> {
    db.lock().map(|c| applock::disable(&c, &pin))?
}

/// F10：清空所有数据 —— 单事务把全部日记与备忘录移入回收站（30 天可恢复），返回条目数。
#[tauri::command]
pub fn clear_data(db: State<Db>) -> Result<u64, AppError> {
    db.lock()
        .map(|c| crate::db::repository::soft_delete_all(&c))?
}

/// F12：彻底删除回收站中的某条目（物理删行；媒体交由 GC 撤销窗口处理）。
#[tauri::command]
pub fn purge_entry(db: State<Db>, id: String) -> Result<(), AppError> {
    db.lock()
        .map(|c| crate::db::repository::purge_entry(&c, &id))?
}

/// F7：列出冲突副本（is_conflict=1，未删除）。
#[tauri::command]
pub fn list_conflicts(db: State<Db>) -> Result<Vec<crate::db::models::Entry>, AppError> {
    db.lock()
        .map(|c| crate::db::repository::list_conflicts(&c))?
}

/// F8：草稿键列表（`date:category`），供启动检测未保存草稿。
#[tauri::command]
pub fn list_drafts(db: State<Db>) -> Result<Vec<String>, AppError> {
    db.lock().map(|c| crate::db::repository::draft_keys(&c))?
}

/// F19：上次成功备份信息（时间/位置/规模）。
#[tauri::command]
pub fn last_backup(db: State<Db>) -> Result<Option<backup::LastBackup>, AppError> {
    db.lock().map(|c| backup::last_backup(&c))?
}

// ---------- 备忘录（移植自 qingji-desktop，仅保留核心便签能力） ----------

#[tauri::command]
pub fn list_memo_categories(db: State<Db>) -> Result<Vec<MemoCategory>, AppError> {
    db.lock().map(|c| crate::db::memo::list_categories(&c))?
}

#[tauri::command]
pub fn add_memo_category(
    db: State<Db>,
    label: String,
    color: String,
) -> Result<MemoCategory, AppError> {
    db.lock()
        .map(|c| crate::db::memo::add_category(&c, &label, &color))?
}

#[tauri::command]
pub fn delete_memo_category(db: State<Db>, key: String) -> Result<(), AppError> {
    db.lock().map(|c| crate::db::memo::delete_category(&c, &key))?
}

#[tauri::command]
pub fn rename_memo_category(db: State<Db>, key: String, label: String, color: String) -> Result<(), AppError> {
    db.lock()
        .map(|c| crate::db::memo::rename_category(&c, &key, &label, &color))?
}

#[tauri::command]
pub fn set_memo_category_hidden(db: State<Db>, key: String, hidden: bool) -> Result<(), AppError> {
    db.lock()
        .map(|c| crate::db::memo::set_category_hidden(&c, &key, hidden))?
}

#[tauri::command]
pub fn list_memos(
    db: State<Db>,
    view: String,
    category: Option<String>,
    query: Option<String>,
) -> Result<Vec<Memo>, AppError> {
    db.lock().map(|c| {
        crate::db::memo::list_memos(&c, &view, category.as_deref(), query.as_deref())
    })?
}

#[tauri::command]
pub fn get_memo(db: State<Db>, id: String) -> Result<Option<Memo>, AppError> {
    db.lock().map(|c| crate::db::memo::get_memo(&c, &id))?
}

#[tauri::command]
pub fn create_memo(db: State<Db>, category: Option<String>) -> Result<Memo, AppError> {
    db.lock().map(|c| crate::db::memo::create_memo(&c, category.as_deref()))?
}

#[tauri::command]
pub fn save_memo(db: State<Db>, input: SaveMemoInput) -> Result<Memo, AppError> {
    db.lock().map(|c| crate::db::memo::save_memo(&c, &input))?
}

#[tauri::command]
pub fn set_memo_fav(db: State<Db>, id: String, fav: bool) -> Result<(), AppError> {
    db.lock().map(|c| crate::db::memo::set_fav(&c, &id, fav))?
}

#[tauri::command]
pub fn set_memo_pin(db: State<Db>, id: String, pin: bool) -> Result<(), AppError> {
    db.lock().map(|c| crate::db::memo::set_pin(&c, &id, pin))?
}

#[tauri::command]
pub fn set_memo_done(db: State<Db>, id: String, done: bool) -> Result<Memo, AppError> {
    db.lock().map(|c| crate::db::memo::set_done(&c, &id, done))?
}

#[tauri::command]
pub fn delete_memo(db: State<Db>, id: String) -> Result<(), AppError> {
    db.lock().map(|c| crate::db::memo::soft_delete(&c, &id))?
}

#[tauri::command]
pub fn restore_memo(db: State<Db>, id: String) -> Result<(), AppError> {
    db.lock().map(|c| crate::db::memo::restore(&c, &id))?
}

#[tauri::command]
pub fn purge_memo(db: State<Db>, id: String) -> Result<(), AppError> {
    db.lock().map(|c| crate::db::memo::purge(&c, &id))?
}

#[tauri::command]
pub fn search_memos(db: State<Db>, query: String, limit: i64) -> Result<Vec<Memo>, AppError> {
    db.lock()
        .map(|c| crate::db::memo::search_memos(&c, &query, limit))?
}

#[cfg(test)]
mod memo_command_smoke {
    #[test]
    fn memo_repo_roundtrip_via_db_state_shape() {
        // 直接验证 memo 仓储在迁移后的内存库可建/存/列（命令层只是薄封装）。
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        crate::db::migrations::migrate(&conn).unwrap();
        let m = crate::db::memo::create_memo(&conn, None).unwrap();
        assert_eq!(m.revision, 1);
        let n = crate::db::memo::list_memos(&conn, "all", None, None).unwrap();
        assert_eq!(n.len(), 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_returns_ready_payload() {
        let res = ping().expect("ping should succeed");
        assert_eq!(res.server, "purenote-core");
        assert!(res.ready);
        assert!(res.timestamp > 0);
    }

    #[test]
    fn ping_version_matches_crate() {
        let res = ping().unwrap();
        assert_eq!(res.version, env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn demo_not_found_maps_to_not_found_code() {
        let err = demo_not_found("x".into()).expect_err("must error");
        assert_eq!(err.code(), crate::error::ErrorCode::NotFound);
    }
}
