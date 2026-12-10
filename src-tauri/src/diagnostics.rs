//! 诊断包导出。
//!
//! 只收集**安全的运行环境元信息**，绝不包含日记正文、标题、媒体内容或任何密钥/口令。
//! 前端拿到 JSON 后触发本地下载；文件命名不含用户内容。

use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

use crate::applock;
use crate::db::Db;
use crate::error::AppError;
use crate::logging;

/// 隐私与能力开关快照（仅布尔，不含目标地址等敏感值）。
/// 默认全部关闭，与「本地优先 / 未授权不发起网络」一致。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyFlags {
    pub backup_enabled: bool,
    pub realtime_sync: bool,
    pub telemetry: bool,
    pub app_lock_enabled: bool,
}

/// S8：读取真实的隐私/锁状态，不再写死 false。
/// 网络同步/遥测为「不存在的能力」→ 恒 false（本地优先）；应用锁取自本机实际开关。
pub fn privacy_flags(conn: &Connection) -> PrivacyFlags {
    PrivacyFlags {
        app_lock_enabled: applock::status(conn).map(|s| s.enabled).unwrap_or(false),
        backup_enabled: false,
        realtime_sync: false,
        telemetry: false,
    }
}

/// 诊断包负载。字段固定且白名单化。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsBundle {
    pub app_name: String,
    pub app_version: String,
    pub platform: &'static str,
    pub arch: &'static str,
    pub generated_at_ms: i64,
    pub default_log_level: &'static str,
    pub privacy: PrivacyFlags,
    /// 附加环境说明；进入前一律经 `logging::redact`。
    pub environment_note: String,
}

/// 组装诊断包（纯函数，便于测试）。
pub fn base_bundle(generated_at_ms: i64, environment_note: &str) -> DiagnosticsBundle {
    DiagnosticsBundle {
        app_name: "素笺".to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        generated_at_ms,
        default_log_level: "info",
        privacy: PrivacyFlags::default(),
        // 任何自由文本都先脱敏再入包。
        environment_note: logging::redact(environment_note),
    }
}

/// IPC 命令：返回诊断包 JSON，由前端负责保存为文件。
#[tauri::command]
pub fn collect_diagnostics(db: State<Db>) -> Result<DiagnosticsBundle, crate::error::AppError> {
    let conn = db.lock()?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| crate::error::AppError::Internal(format!("clock error: {e}")))?
        .as_millis() as i64;
    let note = format!(
        "rust {} / os {} / arch {}",
        rustc_version_note(),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    let mut bundle = base_bundle(now, &note);
    bundle.privacy = privacy_flags(&conn);
    Ok(bundle)
}

fn rustc_version_note() -> &'static str {
    // 不嵌入完整工具链路径，避免泄露本地用户名。
    "stable"
}

/// F11：把诊断包真正落盘 —— 弹「另存为」→ 写入 JSON → 返回真实路径（取消返回 null）。
/// 内容仍走白名单 + `logging::redact`，绝不含正文/口令/密钥。
#[tauri::command]
pub fn save_diagnostics(app: AppHandle, db: State<Db>) -> Result<Option<String>, AppError> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| AppError::Internal(format!("clock error: {e}")))?
        .as_millis() as i64;
    let note = format!(
        "rust {} / os {} / arch {}",
        rustc_version_note(),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    let mut bundle = base_bundle(now, &note);
    {
        let conn = db.lock()?;
        bundle.privacy = privacy_flags(&conn);
    } // 释放 DB 锁后再弹阻塞式保存对话框
    let default = format!("purenote-diagnostics-{}-{}.json", bundle.platform, now);
    let chosen = app
        .dialog()
        .file()
        .set_file_name(&default)
        .add_filter("JSON", &["json"])
        .blocking_save_file();
    let Some(fp) = chosen else {
        return Ok(None);
    };
    let path = match fp {
        FilePath::Path(p) => p,
        FilePath::Url(u) => u
            .to_file_path()
            .map_err(|_| AppError::Validation("无效保存路径"))?,
    };
    let json = serde_json::to_vec_pretty(&bundle)
        .map_err(|e| AppError::Internal(format!("encode: {e}")))?;
    std::fs::write(&path, json).map_err(|e| AppError::Internal(format!("write: {e}")))?;
    Ok(Some(path.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_redacts_free_text() {
        let b = base_bundle(
            1_700_000_000_000,
            "path C:\\Users\\me failed token=abc password=hunter2",
        );
        let json = serde_json::to_string(&b).unwrap();
        assert!(!json.contains("hunter2"));
        assert!(!json.contains("abc "));
        assert!(json.contains("***"));
    }

    #[test]
    fn bundle_contains_no_user_content_keys() {
        let b = base_bundle(0, "ok");
        let json = serde_json::to_string(&b).unwrap();
        for banned in [
            "\"body\"",
            "\"text\"",
            "\"content\"",
            "\"password\"",
            "\"token\"",
            "\"diary\"",
        ] {
            assert!(
                !json.contains(banned),
                "diagnostics must not carry {banned}"
            );
        }
    }

    #[test]
    fn defaults_are_local_only() {
        let p = PrivacyFlags::default();
        assert!(!p.backup_enabled && !p.telemetry && !p.realtime_sync);
    }
}
