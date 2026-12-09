//! Tauri IPC 命令。
//!
//! 这里只做「命令定义」——不直接操作数据库/文件。业务与持久化后续由 Core/Rust 层
//! 提供稳定服务，命令层负责参数校验与错误映射。返回 `Result<T, AppError>`，
//! 错误按 `src/ipc/types.ts` 的契约序列化为 `{ code, message }`。

use serde::Serialize;

use crate::error::AppError;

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
        server: "sujian-core".to_string(),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_returns_ready_payload() {
        let res = ping().expect("ping should succeed");
        assert_eq!(res.server, "sujian-core");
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
