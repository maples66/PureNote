//! 时间规范：统一 UTC 毫秒时间戳与本地日历日期。

use chrono::{Local, NaiveDate, Utc};

/// 当前 UTC 毫秒时间戳（存储用的绝对时间）。
pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

/// 今天的本地日历日期 `YYYY-MM-DD`（entry_date 语义，不随 UTC 漂移）。
pub fn today_local() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

/// 校验 `YYYY-MM-DD`。
pub fn is_valid_date(s: &str) -> bool {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}
