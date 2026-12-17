//! 素笺后端入口：装配插件、命令、数据库与日志。
//!
//! 设计原则（见交付文档）：
//! - 本地优先：未主动开启备份时不得发起网络请求。当前底座阶段不接入任何网络能力。
//! - 日志脱敏：日记正文、授权码、密码、密钥一律不得写入日志；只允许结构化元信息
//!   （模块名、耗时、错误码）。诊断包导出见 `diagnostics`。

mod applock;
mod backup;
mod commands;
mod db;
mod diagnostics;
mod error;
mod logging;
mod media;
mod netaudit;
mod time;
mod transfer;

use tauri::Manager;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

use crate::db::Db;

/// 初始化日志。默认级别 `info`，可用环境变量 `RUST_LOG` 覆盖。
fn init_logging() {
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info,purenote_lib=debug"));
    let _ = tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer().compact())
        .try_init();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_logging();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // 打开本地 SQLite（首要数据源），执行迁移。
            let data_dir = app.path().app_data_dir()?;
            let db = Db::open(&data_dir.join("purenote.db"))?;
            app.manage(db);
            // S6：清理上次恢复可能遗留的明文 staging 文件。
            let _ = backup::cleanup_staging(&data_dir.join("staging"));
            // 移动端云凭据文件存储目录（桌面端使用系统 keyring，此目录不使用）。
            backup::provider::init_cloud_store(data_dir.join("cloudstore"));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::demo_not_found,
            commands::pick_media_file,
            commands::pick_media_file_by_kind,
            commands::import_media_file,
            commands::import_media_bytes,
            commands::get_today_entry,
            commands::get_or_create_entry,
            commands::get_entry_by_date,
            commands::list_categories,
            commands::save_entry,
            commands::add_category,
            commands::delete_category,
            commands::update_category_color,
            commands::set_category_hidden,
            commands::list_trash,
            commands::restore_entry,
            commands::delete_entry,
            commands::list_entries,
            commands::save_draft,
            commands::load_draft,
            commands::clear_draft,
            commands::search_entries,
            commands::calendar_month,
            commands::calendar_range,
            commands::month_stats,
            commands::timeline_page,
            commands::append_conflict_copy,
            commands::today_category_counts,
            commands::create_snapshot,
            commands::list_snapshots,
            commands::inspect_snapshot,
            commands::import_image,
            commands::import_image_bytes,
            commands::get_media,
            commands::read_media_bytes,
            commands::read_media_bytes_at,
            commands::delete_media,
            commands::restore_media,
            commands::link_media,
            commands::gc_media,
            commands::list_memo_categories,
            commands::add_memo_category,
            commands::delete_memo_category,
            commands::rename_memo_category,
            commands::set_memo_category_hidden,
            commands::list_memos,
            commands::get_memo,
            commands::create_memo,
            commands::save_memo,
            commands::set_memo_fav,
            commands::set_memo_pin,
            commands::set_memo_done,
            commands::delete_memo,
            commands::restore_memo,
            commands::purge_memo,
            commands::search_memos,
            commands::pick_export_path,
            commands::pick_import_path,
            commands::export_bundle,
            commands::preview_import_bundle,
            commands::import_bundle,
            commands::export_entry_document,
            commands::create_backup,
            commands::pick_restore_path,
            commands::preview_restore,
            commands::restore_backup,
            commands::data_dirs,
            commands::open_data_dir,
            commands::reveal_path,
            commands::app_lock_status,
            commands::app_lock_set,
            commands::app_lock_verify,
            commands::app_lock_disable,
            commands::clear_data,
            commands::purge_entry,
            commands::list_conflicts,
            commands::list_drafts,
            commands::last_backup,
            commands::get_backup_config,
            commands::save_backup_config,
            commands::set_backup_auth,
            commands::clear_backup_auth,
            commands::backup_test_connection,
            commands::cloud_backup,
            commands::cloud_list,
            commands::cloud_fetch,
            commands::cloud_full_restore,
            commands::cloud_delete,
            commands::cloud_prune,
            commands::cloud_prune_all,
            commands::save_backup_password,
            commands::get_backup_password_status,
            commands::clear_backup_password,
            diagnostics::collect_diagnostics,
            diagnostics::save_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running purenote application");
}
