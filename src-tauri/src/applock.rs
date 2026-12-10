//! 应用锁（M5 §5.9）：本地 PIN 门禁。
//!
//! 只存 Argon2id 派生的口令哈希 + 随机 salt（口令为低熵，用高成本 KDF 抵御离线爆破）；
//! **明文 PIN 绝不落库、不落日志**。这是设备内的访问摩擦（防旁人随手翻看），非磁盘加密——
//! 数据机密性由 OS/磁盘与 M4 加密备份承担。生物识别属真机/平台能力，本阶段不接（见 §5.9 说明）。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::backup::{derive_mk, rand_bytes, KdfParams};
use crate::error::AppError;
use crate::time;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;

const KEY: &str = "app_lock";
const FAIL_KEY: &str = "app_lock_fail";
const SALT_LEN: usize = 16;
const HASH_LEN: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FailState {
    count: i64,
    until: i64, // 锁定到该 UTC 毫秒
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    version: i64,
    kdf: KdfParams,
    salt: String, // base64
    hash: String, // base64
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLockStatus {
    pub enabled: bool,
}

fn validate_pin(pin: &str) -> Result<(), AppError> {
    let ok = pin.len() >= 4 && pin.len() <= 8 && pin.chars().all(|c| c.is_ascii_digit());
    if !ok {
        return Err(AppError::Validation("PIN 须为 4–8 位数字"));
    }
    Ok(())
}

fn load(conn: &Connection) -> Result<Option<Record>, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key=?1",
            params![KEY],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| AppError::Internal(format!("load lock: {e}")))?;
    match raw {
        Some(s) => serde_json::from_str::<Record>(&s)
            .map(Some)
            .map_err(|e| AppError::Internal(format!("parse lock: {e}"))),
        None => Ok(None),
    }
}

fn hash_pin(pin: &str, salt_b64: &str, kdf: &KdfParams) -> Result<[u8; HASH_LEN], AppError> {
    let salt = B64
        .decode(salt_b64)
        .map_err(|e| AppError::Internal(format!("salt decode: {e}")))?;
    derive_mk(pin, &salt, kdf)
}

/// 定长比较，避免按内容短路。
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn status(conn: &Connection) -> Result<AppLockStatus, AppError> {
    Ok(AppLockStatus {
        enabled: load(conn)?.is_some(),
    })
}

fn load_fail(conn: &Connection) -> Result<Option<FailState>, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key=?1",
            params![FAIL_KEY],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| AppError::Internal(format!("load fail: {e}")))?;
    match raw {
        Some(s) => serde_json::from_str(&s)
            .map(Some)
            .map_err(|e| AppError::Internal(format!("parse fail: {e}"))),
        None => Ok(None),
    }
}

fn save_fail(conn: &Connection, st: &FailState) -> Result<(), AppError> {
    let json =
        serde_json::to_string(st).map_err(|e| AppError::Internal(format!("encode fail: {e}")))?;
    conn.execute(
        "INSERT INTO settings(key,value_json,updated_at) VALUES(?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        params![FAIL_KEY, json, time::now_ms()],
    )
    .map_err(|e| AppError::Internal(format!("save fail: {e}")))?;
    Ok(())
}

fn clear_fail(conn: &Connection) -> Result<(), AppError> {
    conn.execute("DELETE FROM settings WHERE key=?1", params![FAIL_KEY])
        .map_err(|e| AppError::Internal(format!("clear fail: {e}")))?;
    Ok(())
}

/// 失败计数 + 指数退避（封顶 5 分钟）。返回本次锁定秒数。
fn bump_fail(conn: &Connection) -> Result<i64, AppError> {
    let count = load_fail(conn)?.map(|f| f.count).unwrap_or(0) + 1;
    let secs = (1i64 << (count.min(9))).min(300); // 2,4,8,...,封顶300s
    save_fail(
        conn,
        &FailState {
            count,
            until: time::now_ms() + secs * 1000,
        },
    )?;
    Ok(secs)
}

/// 纯校验（不含节流），供改/关 PIN 时验证旧口令。
fn verify_raw(conn: &Connection, pin: &str) -> Result<bool, AppError> {
    let rec = match load(conn)? {
        Some(r) => r,
        None => return Ok(true),
    };
    let candidate = hash_pin(pin, &rec.salt, &rec.kdf)?;
    let stored = B64
        .decode(&rec.hash)
        .map_err(|e| AppError::Internal(format!("hash decode: {e}")))?;
    Ok(ct_eq(&candidate, &stored))
}

/// 设置/更换 PIN。已开启时改 PIN 必须提供正确的当前 PIN（S5）。
pub fn set_pin(conn: &Connection, pin: &str, old_pin: Option<&str>) -> Result<(), AppError> {
    validate_pin(pin)?;
    if load(conn)?.is_some() {
        let old = old_pin.ok_or(AppError::Validation("修改 PIN 需要输入当前 PIN"))?;
        if !verify_raw(conn, old)? {
            bump_fail(conn)?;
            return Err(AppError::Validation("当前 PIN 不正确"));
        }
    }
    let salt = rand_bytes::<SALT_LEN>();
    let salt_b64 = B64.encode(salt);
    let mk = derive_mk(pin, &salt, &KdfParams::default())?;
    let rec = Record {
        version: 1,
        kdf: KdfParams::default(),
        salt: salt_b64,
        hash: B64.encode(mk),
    };
    let json =
        serde_json::to_string(&rec).map_err(|e| AppError::Internal(format!("encode lock: {e}")))?;
    conn.execute(
        "INSERT INTO settings(key,value_json,updated_at) VALUES(?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        params![KEY, json, time::now_ms()],
    )
    .map_err(|e| AppError::Internal(format!("set lock: {e}")))?;
    clear_fail(conn)?;
    Ok(())
}

/// 校验 PIN（含失败节流）。未开启应用锁时视为通过。锁定期内返回错误。
pub fn verify(conn: &Connection, pin: &str) -> Result<bool, AppError> {
    if load(conn)?.is_none() {
        return Ok(true);
    }
    if let Some(f) = load_fail(conn)? {
        if time::now_ms() < f.until {
            let wait = ((f.until - time::now_ms()) / 1000).max(1);
            return Err(AppError::ValidationMsg(format!(
                "尝试过多，请 {wait} 秒后再试"
            )));
        }
    }
    let ok = verify_raw(conn, pin)?;
    if ok {
        clear_fail(conn)?;
    } else {
        bump_fail(conn)?;
    }
    Ok(ok)
}

/// 关闭应用锁：需当前 PIN 正确。
pub fn disable(conn: &Connection, pin: &str) -> Result<(), AppError> {
    if !verify(conn, pin)? {
        return Err(AppError::Validation("PIN 不正确，无法关闭应用锁"));
    }
    conn.execute("DELETE FROM settings WHERE key=?1", params![KEY])
        .map_err(|e| AppError::Internal(format!("disable lock: {e}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        migrations::migrate(&c).unwrap();
        c
    }
    // 轻量 KDF 让测试快；真实默认见 set_pin。
    fn set_pin_light(c: &Connection, pin: &str) {
        // 通过设置全局 Kdf 不可行（写死默认），故测试直接构造 Record。
        let salt = rand_bytes::<SALT_LEN>();
        let salt_b64 = B64.encode(salt);
        let kdf = KdfParams {
            alg: "argon2id".into(),
            version: 1,
            m_kib: 64,
            t: 1,
            p: 1,
            len: 32,
        };
        let mk = derive_mk(pin, &salt, &kdf).unwrap();
        let rec = Record {
            version: 1,
            kdf,
            salt: salt_b64,
            hash: B64.encode(mk),
        };
        c.execute(
            "INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?1,?2,0)",
            params![KEY, serde_json::to_string(&rec).unwrap()],
        )
        .unwrap();
    }

    #[test]
    fn status_reflects_presence() {
        let c = conn();
        assert!(!status(&c).unwrap().enabled);
        set_pin_light(&c, "1234");
        assert!(status(&c).unwrap().enabled);
    }

    #[test]
    fn verify_correct_and_wrong() {
        let c = conn();
        set_pin_light(&c, "2580");
        assert!(verify(&c, "2580").unwrap());
        assert!(!verify(&c, "0000").unwrap());
    }

    #[test]
    fn verify_passes_when_disabled() {
        let c = conn();
        assert!(verify(&c, "anything").unwrap());
    }

    #[test]
    fn stored_hash_is_not_plaintext_and_salted() {
        let c = conn();
        set_pin(&c, "1357", None).unwrap(); // 真实 KDF（稍慢但可接受）
        let raw: String = c
            .query_row(
                "SELECT value_json FROM settings WHERE key=?1",
                params![KEY],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!raw.contains("1357"), "PIN 明文不得入库");
        let rec: Record = serde_json::from_str(&raw).unwrap();
        assert_eq!(rec.version, 1);
        assert!(!rec.salt.is_empty());
        // 改 PIN 后旧口令失效（先验正确新 PIN，避免失败计数干扰）。
        set_pin(&c, "2468", Some("1357")).unwrap();
        assert!(verify(&c, "2468").unwrap());
        assert!(!verify(&c, "1357").unwrap());
    }

    #[test]
    fn change_pin_requires_correct_old_pin() {
        let c = conn();
        set_pin_light(&c, "1357");
        assert!(set_pin(&c, "2468", None).is_err(), "缺当前 PIN 应拒绝");
        assert!(
            set_pin(&c, "2468", Some("0000")).is_err(),
            "当前 PIN 错应拒绝"
        );
        assert!(status(&c).unwrap().enabled);
    }

    #[test]
    fn verify_throttles_after_failures() {
        let c = conn();
        set_pin_light(&c, "4321");
        for _ in 0..4 {
            let _ = verify(&c, "0000");
        }
        assert!(verify(&c, "0000").is_err(), "多次失败后应被节流锁定");
        assert!(verify(&c, "4321").is_err(), "锁定期内即便正确口令也应被拒");
    }

    #[test]
    fn validate_pin_rules() {
        let c = conn();
        assert!(set_pin(&c, "12", None).is_err()); // 太短
        assert!(set_pin(&c, "abcd", None).is_err()); // 非数字
        assert!(set_pin(&c, "123456789", None).is_err()); // 太长
        assert!(set_pin(&c, "1234", None).is_ok());
    }

    #[test]
    fn disable_rejects_wrong_pin() {
        let c = conn();
        set_pin_light(&c, "9999");
        assert!(disable(&c, "0000").is_err());
        assert!(status(&c).unwrap().enabled);
    }

    #[test]
    fn disable_with_correct_pin() {
        let c = conn();
        set_pin_light(&c, "9999");
        disable(&c, "9999").unwrap();
        assert!(!status(&c).unwrap().enabled);
    }
}
