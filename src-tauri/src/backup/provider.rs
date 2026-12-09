//! 备份传输 Provider（§5.8 邮箱通道）。
//!
//! **本阶段刻意不引入任何网络依赖**：从结构上保证「未开启备份时零外联」（§1.3 / §7.1 P0）。
//! 真实 IMAP/SMTP 收发须在 M0-03 用真实 QQ 邮箱实测 + Security Agent 审查通过后补齐（见 threat-model §8）；
//! 在此之前任何「发送」一律返回未实现/离线错误，绝不静默发起网络请求。
//!
//! 加密产物（`.sujianx`）由 `backup` 模块负责；本模块只描述「是否/如何把已加密的字节交给外部通道」。

use serde::Serialize;

use crate::error::AppError;

/// 备份配置（仅安全元信息，不含账号/授权码明文）。默认关闭、仅本地。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupConfig {
    pub enabled: bool,
    /// `"local"` | `"imap"` | `"smtp"`。默认 `local`：只产出本地加密文件，零外联。
    pub provider: String,
}

impl Default for BackupConfig {
    fn default() -> Self {
        BackupConfig {
            enabled: false,
            provider: "local".to_string(),
        }
    }
}

/// 是否允许发起网络。**默认配置恒为 false**，保证「备份关闭即零外联」可被单元测试固定。
/// 当前无生产调用方（邮箱 Provider 延后），保留为不变量守卫并被测试固定。
#[allow(dead_code)]
pub fn network_allowed(cfg: &BackupConfig) -> bool {
    cfg.enabled && matches!(cfg.provider.as_str(), "imap" | "smtp")
}

/// 传输桩：M0-03 实测通过前不得成功，绝不联网。
#[allow(dead_code)]
pub fn transmit(_cfg: &BackupConfig, _encrypted_bytes: &[u8]) -> Result<(), AppError> {
    Err(AppError::Offline)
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
            provider: "local".into()
        }));
        assert!(network_allowed(&BackupConfig {
            enabled: true,
            provider: "imap".into()
        }));
    }

    #[test]
    fn transmit_stub_never_succeeds_before_validation() {
        let c = BackupConfig {
            enabled: true,
            provider: "imap".into(),
        };
        assert!(transmit(&c, b"whatever").is_err());
    }
}
