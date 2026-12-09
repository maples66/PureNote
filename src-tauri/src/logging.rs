//! 日志脱敏。见交付文档约束：日记正文、邮箱授权码、备份密码、密钥材料一律不得进入日志。
//!
//! 策略：
//! 1. 命令层只写**结构化元信息**（模块名、耗时、错误码），不调用带自由文本的日志宏记录用户内容。
//! 2. 任何必须落日志的自由文本（如内部错误原因）先经 [`redact`] 处理。

use regex::Regex;
use std::sync::OnceLock;

fn secret_kv() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(password|passwd|pwd|token|secret|authorization|auth|api[_-]?key|access[_-]?key|private[_-]?key)\b(\s*[:=]\s*)(\S+)",
        )
        .expect("valid secret kv regex")
    })
}

fn email_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z0-9-]+").expect("valid email regex")
    })
}

fn opaque_token() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b[A-Za-z0-9+/]{32,}={0,2}\b").expect("valid token regex"))
}

/// 遮蔽自由文本中的机密形态：`key=value` 机密、邮箱、长随机串。
pub fn redact(input: &str) -> String {
    let step1 = secret_kv().replace_all(input, "${1}${2}***");
    let step2 = email_re().replace_all(&step1, "[邮箱已脱敏]");
    let step3 = opaque_token().replace_all(&step2, "[令牌已脱敏]");
    step3.into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_key_value_secrets() {
        let out = redact("failed to login password=hunter2 for user");
        assert!(!out.contains("hunter2"));
        assert!(out.contains("password=***"));
    }

    #[test]
    fn masks_email() {
        let out = redact("smtp auth for zhang.san@example.com rejected");
        assert!(!out.contains("zhang.san@example.com"));
        assert!(out.contains("[邮箱已脱敏]"));
    }

    #[test]
    fn masks_opaque_tokens() {
        let token = "aGVsbG93b3JsZGExMjM0NTY3ODlhYmNkZWY="; // 32+ base64-ish
        let out = redact(&format!("wrapped key {token}"));
        assert!(!out.contains(token));
        assert!(out.contains("[令牌已脱敏]"));
    }

    #[test]
    fn leaves_ordinary_text() {
        assert_eq!(redact("entry saved 128 words"), "entry saved 128 words");
    }
}
