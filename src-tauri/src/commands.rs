//! Tauri IPC 命令。
//!
//! 这里只做「命令定义」——不直接操作数据库/文件。业务与持久化后续由 Core/Rust 层
//! 提供稳定服务，命令层负责参数校验与错误映射。返回 `Result<T, AppError>`，
//! 错误按 `src/ipc/types.ts` 的契约序列化为 `{ code, message }`。

use serde::Serialize;

use crate::db::models::{
    CalendarDay, Category, CategoryCount, Entry, SaveEntryInput, SearchFilter, SearchResultPage,
    TimelineEntry,
};
use crate::db::{validate_snapshot, Db};
use crate::error::AppError;
use crate::media::MediaAsset;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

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
pub fn timeline_page(
    db: State<Db>,
    before_date: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<TimelineEntry>, AppError> {
    let lim = limit.unwrap_or(50).clamp(1, 200);
    db.lock()
        .map(|c| crate::db::repository::timeline_page(&c, before_date.as_deref(), lim))?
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

#[tauri::command]
pub fn get_media(db: State<Db>, id: String) -> Result<MediaAsset, AppError> {
    db.lock().map(|c| crate::media::get_asset(&c, &id))?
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
