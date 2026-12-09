//! 素笺后端入口：装配插件、命令与日志。
//!
//! 设计原则（见交付文档）：
//! - 本地优先：未主动开启备份时不得发起网络请求。当前底座阶段不接入任何网络能力。
//! - 日志脱敏：日记正文、授权码、密码、密钥一律不得写入日志；只允许结构化元信息
//!   （模块名、耗时、错误码）。诊断包导出在 M5 落地。

mod commands;
mod diagnostics;
mod error;
mod logging;

use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

/// 初始化日志。默认级别 `info`，可用环境变量 `RUST_LOG` 覆盖。
/// 生产环境务必保持不打印正文与敏感字段。
fn init_logging() {
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info,sujian_lib=debug"));
    let _ = tracing_subscriber::registry()
        .with(filter)
        .with(
            tracing_subscriber::fmt::layer()
                .with_test_writer()
                .compact(),
        )
        .try_init();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_logging();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::demo_not_found,
            diagnostics::collect_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running sujian application");
}
