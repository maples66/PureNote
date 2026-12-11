//! IPC 错误契约：后端错误的唯一来源。
//!
//! 前端 `src/ipc/types.ts` 中的 `ErrorCode` 必须与此处变体一一对应。
//! `AppError` 在跨 IPC 时序列化为 `{ "code": string, "message": string }`，
//! 其中 `message` 只允许包含面向用户的安全文案，
//! **禁止携带日记正文、邮箱授权码、备份密码或任何密钥材料**（见实施计划 §6 安全约束）。

use serde::ser::{SerializeStruct, Serializer};
use serde::Serialize;
use thiserror::Error;

/// 稳定的机器可读错误码。新增/修改必须同步前端 `ErrorCode`。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    /// 请求的记录不存在
    NotFound,
    /// 与业务规则冲突（如“每天每分类唯一”）
    Conflict,
    /// 数据库/文件系统校验未通过
    Validation,
    /// 未授权（应用锁、权限不足）
    Unauthorized,
    /// 需要联网但当前离线
    Offline,
    /// 网络/邮箱通道失败（连接、认证、传输），本地数据不受影响
    Network,
    /// 未预期错误，`message` 为通用安全文案
    Internal,
}

/// 素笺后端统一错误类型。作为 Tauri v2 命令的 `Result` 错误分支返回。
///
/// 全部变体都是前端 IPC 契约的一部分（见 `src/ipc/types.ts`）；底座阶段
/// `Validation` / `Unauthorized` 尚未有调用方，随业务落地逐步构造，故允许暂时无用。
#[allow(dead_code)]
#[derive(Debug, Error)]
pub enum AppError {
    #[error("not found: {what}")]
    NotFound { what: &'static str },

    #[error("conflict: {0}")]
    Conflict(&'static str),

    #[error("validation: {0}")]
    Validation(&'static str),

    /// 携带动态明细的校验错误（明细仅入日志；IPC 文案同 `Validation`）。
    #[error("validation: {0}")]
    ValidationMsg(String),

    #[error("unauthorized")]
    Unauthorized,

    #[error("offline")]
    Offline,

    #[error("network/mail channel failure")]
    Network,

    /// 携带面向用户的安全明细的网络/邮箱错误（不含授权码/密码/密钥）。
    #[error("network/mail channel failure: {0}")]
    NetworkMsg(String),

    #[error("internal error: {0}")]
    Internal(String),
}

impl AppError {
    /// 映射到稳定的错误码。
    pub fn code(&self) -> ErrorCode {
        match self {
            AppError::NotFound { .. } => ErrorCode::NotFound,
            AppError::Conflict(..) => ErrorCode::Conflict,
            AppError::Validation(..) => ErrorCode::Validation,
            AppError::ValidationMsg(..) => ErrorCode::Validation,
            AppError::Unauthorized => ErrorCode::Unauthorized,
            AppError::Offline => ErrorCode::Offline,
            AppError::Network => ErrorCode::Network,
            AppError::NetworkMsg(..) => ErrorCode::Network,
            AppError::Internal(..) => ErrorCode::Internal,
        }
    }

    /// 面向用户的安全文案（不回显内部细节 / 敏感数据）。
    pub fn safe_message(&self) -> String {
        match self {
            AppError::NotFound { .. } => "内容不存在。".to_string(),
            AppError::Conflict(..) => "已存在同类记录，操作被拒绝。".to_string(),
            AppError::Validation(s) => s.to_string(),
            AppError::ValidationMsg(..) => {
                "数据包校验未通过，请确认文件完整且来自素笺导出。".to_string()
            }
            AppError::Unauthorized => "需要解锁后才能继续。".to_string(),
            AppError::Offline => "当前离线，请在联网后重试。".to_string(),
            AppError::Network => {
                "邮箱备份失败：无法连接或认证，请检查网络、邮箱与授权码；你的本地数据未受影响。"
                    .to_string()
            }
            // 网络明细为面向用户的安全文案（不含授权码/密码/密钥）。
            AppError::NetworkMsg(detail) => detail.clone(),
            // 内部错误：原始原因仅用于本地日志，对 IPC 只给通用文案。
            AppError::Internal(_) => "发生未知错误，你的内容仍安全保存在本机。".to_string(),
        }
    }
}

/// IPC 序列化形态：固定为 `{ code, message }`。
impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("code", &self.code())?;
        state.serialize_field("message", &self.safe_message())?;
        state.end()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_mapping_is_stable() {
        assert_eq!(
            AppError::NotFound { what: "entry" }.code(),
            ErrorCode::NotFound
        );
        assert_eq!(AppError::Conflict("dup").code(), ErrorCode::Conflict);
        assert_eq!(AppError::Offline.code(), ErrorCode::Offline);
        assert_eq!(AppError::Internal("x".into()).code(), ErrorCode::Internal);
    }

    #[test]
    fn internal_error_does_not_leak_reason() {
        let err = AppError::Internal("sqlite failed on path /secret/diary.db".into());
        let msg = err.safe_message();
        assert!(!msg.contains("secret"));
        assert!(!msg.contains("sqlite"));
    }

    #[test]
    fn serializes_to_code_and_message() {
        let json = serde_json::to_value(AppError::Offline).unwrap();
        assert_eq!(json["code"], "OFFLINE");
        assert_eq!(json["message"], "当前离线，请在联网后重试。");
    }
}
