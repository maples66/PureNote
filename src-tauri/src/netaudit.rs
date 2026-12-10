//! 网络访问审计日志（M5 §5.9）：只记录 `{域名, 时间, 原因}`，**绝不记录正文 / 口令 / 密钥 / 授权码**。
//!
//! 当前应用无网络能力（结构性零外联）。本模块为将来邮箱 Provider 预留**脱敏审计约束**：
//! 任何一条访问日志在生成时即剥离路径/查询（可能含 token）并对自由文本走 `logging::redact`，
//! 使「不记录敏感数据」成为可被单元测试固定的不变量，而非依赖调用方自觉。

// 预留的审计工具：当前无生产调用方（零外联），但被单测固定为不变量，供 Provider 落地时使用。
#![allow(dead_code)]

use serde::Serialize;

use crate::logging;

/// 单条网络访问审计项。字段白名单固定，不含任何内容体。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AccessEntry {
    pub domain: String,
    pub ts_ms: i64,
    pub reason: String,
}

impl AccessEntry {
    /// 构造时即净化域名（仅主机名，去 path/query/fragment）并脱敏原因文本。
    pub fn new(domain: &str, ts_ms: i64, reason: &str) -> Self {
        AccessEntry {
            domain: sanitize_domain(domain),
            ts_ms,
            reason: logging::redact(reason),
        }
    }

    /// 面向日志的一行安全文本（不含内容体）。
    pub fn safe_line(&self) -> String {
        format!(
            "net-access domain={} at={} reason={}",
            self.domain, self.ts_ms, self.reason
        )
    }
}

fn sanitize_domain(raw: &str) -> String {
    // 去 scheme、path、query、fragment，只留主机名；去空白与控制字符。
    let host = raw
        .split("://")
        .nth(1)
        .unwrap_or(raw)
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    host.chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_only_domain_time_reason() {
        let e = AccessEntry::new("imap.qq.com", 1_700_000_000_000, "同步备份");
        assert_eq!(e.domain, "imap.qq.com");
        assert_eq!(e.ts_ms, 1_700_000_000_000);
        assert_eq!(e.reason, "同步备份");
        let json = serde_json::to_string(&e).unwrap();
        assert!(json.contains("domain") && json.contains("tsMs") && json.contains("reason"));
    }

    #[test]
    fn strips_path_and_query_holding_tokens() {
        let e = AccessEntry::new(
            "https://api.example.com/v1/send?token=abc123secret#frag",
            1,
            "x",
        );
        assert_eq!(e.domain, "api.example.com");
        let line = e.safe_line();
        assert!(
            !line.contains("abc123secret"),
            "URL 中的 token 不得入日志: {line}"
        );
        assert!(!line.contains("/v1/send"));
    }

    #[test]
    fn redacts_sensitive_in_reason() {
        let e = AccessEntry::new("imap.qq.com", 1, "auth password=hunter2 token=zzz999");
        let line = e.safe_line();
        assert!(!line.contains("hunter2"));
        assert!(!line.contains("zzz999"));
    }
}
