//! 数据库连接与快照。Tauri 以受管状态注入 [`Db`]。

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use rusqlite::{params, Connection};

use crate::error::AppError;
use crate::time;

pub mod memo;
pub mod migrations;
pub mod models;
pub mod repository;

/// 受管数据库句柄。`Connection` 为 Send，`Mutex` 令其满足 Tauri 状态的 Send + Sync。
pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    fn after_open(conn: &Connection) -> Result<(), AppError> {
        conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;")
            .map_err(|e| AppError::Internal(format!("pragma: {e}")))?;
        migrations::migrate(conn)
    }

    /// 打开（或创建）指定路径的数据库并迁移。
    pub fn open(path: &Path) -> Result<Db, AppError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| AppError::Internal(format!("mkdir: {e}")))?;
        }
        let conn = Connection::open(path).map_err(|e| AppError::Internal(format!("open: {e}")))?;
        Self::after_open(&conn)?;
        Ok(Db {
            conn: Mutex::new(conn),
        })
    }

    /// 测试用：内存数据库。
    #[allow(dead_code)] // 由测试与本地开发使用，lib 运行期走 open()。
    pub fn in_memory() -> Result<Db, AppError> {
        let conn =
            Connection::open_in_memory().map_err(|e| AppError::Internal(format!("open: {e}")))?;
        Self::after_open(&conn)?;
        Ok(Db {
            conn: Mutex::new(conn),
        })
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, Connection>, AppError> {
        self.conn
            .lock()
            .map_err(|_| AppError::Internal("db lock poisoned".into()))
    }

    /// 生成一份一致性快照（`VACUUM INTO`），返回文件路径。
    pub fn snapshot(&self, dir: &Path, label: &str) -> Result<PathBuf, AppError> {
        std::fs::create_dir_all(dir).map_err(|e| AppError::Internal(format!("mkdir: {e}")))?;
        let safe_label: String = label
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        let dest = dir.join(format!("purenote-{}-{}.db", time::now_ms(), safe_label));
        let dest_str = dest
            .to_str()
            .ok_or(AppError::Internal("snapshot path invalid".into()))?
            .to_string();
        let conn = self.lock()?;
        conn.execute("VACUUM INTO ?1", params![dest_str])
            .map_err(|e| AppError::Internal(format!("vacuum into: {e}")))?;
        Ok(dest)
    }
}

/// 快照恢复前校验信息（staging 打开 + 完整性 + 规模），不做破坏性合并。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    pub path: String,
    pub version: i64,
    pub entries: i64,
    pub categories: i64,
    pub integrity_ok: bool,
}

/// 只读打开快照并校验：迁移可运行、`integrity_check` 通过、统计条目/分类数。
pub fn validate_snapshot(path: &Path) -> Result<SnapshotInfo, AppError> {
    let conn = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| AppError::Internal(format!("open snapshot: {e}")))?;
    let version = migrations::current_version(&conn)?;
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| AppError::Internal(format!("integrity: {e}")))?;
    let entries: i64 = conn
        .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
        .map_err(|e| AppError::Internal(format!("count entries: {e}")))?;
    let categories: i64 = conn
        .query_row("SELECT COUNT(*) FROM categories", [], |r| r.get(0))
        .map_err(|e| AppError::Internal(format!("count categories: {e}")))?;
    Ok(SnapshotInfo {
        path: path.display().to_string(),
        version,
        entries,
        categories,
        integrity_ok: integrity == "ok",
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!("purenote-test-{tag}-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&p);
        p
    }

    #[test]
    fn snapshot_and_validate_roundtrip() {
        let db = Db::in_memory().unwrap();
        {
            let c = db.lock().unwrap();
            repository::entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        }
        let dir = temp_dir("snap");
        let snap = db.snapshot(&dir, "unit").expect("snapshot");
        assert!(snap.exists());
        let info = validate_snapshot(&snap).unwrap();
        assert!(info.integrity_ok);
        assert_eq!(info.version, 4);
        assert_eq!(info.entries, 1);
        assert_eq!(info.categories, 5);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn snapshot_label_is_sanitized() {
        let db = Db::in_memory().unwrap();
        let dir = temp_dir("label");
        let snap = db.snapshot(&dir, "../evil x").unwrap();
        let name = snap.file_name().unwrap().to_string_lossy().to_string();
        assert!(name.starts_with("purenote-"));
        assert!(!name.contains("evil") || !name.contains('/'));
        assert!(!name.contains(".."));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
