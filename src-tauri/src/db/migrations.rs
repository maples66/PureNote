//! 数据库迁移：以 `PRAGMA user_version` 版本化，逐条事务执行，可重入。

use rusqlite::Connection;

use crate::error::AppError;

/// 迁移脚本（按顺序，索引 +1 即目标版本）。
const MIGRATIONS: &[&str] = &[
    // 1: 核心领域表 + 部分唯一索引 + FTS5
    r#"
    CREATE TABLE categories (
        key        TEXT PRIMARY KEY,
        label      TEXT NOT NULL,
        color      TEXT NOT NULL,
        icon       TEXT NOT NULL DEFAULT 'bookmark',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_system  INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    );

    CREATE TABLE entries (
        id           TEXT PRIMARY KEY,
        entry_date   TEXT NOT NULL,
        category_key TEXT NOT NULL REFERENCES categories(key),
        title        TEXT,
        body_json    TEXT NOT NULL DEFAULT '{}',
        word_count   INTEGER NOT NULL DEFAULT 0,
        search_text  TEXT NOT NULL DEFAULT '',
        is_conflict  INTEGER NOT NULL DEFAULT 0,
        deleted_at   INTEGER,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL,
        revision     INTEGER NOT NULL DEFAULT 1
    );

    -- 正式日记「每天每分类唯一」：仅约束未删除、非冲突副本的行。
    CREATE UNIQUE INDEX ux_entries_active
        ON entries(entry_date, category_key)
        WHERE deleted_at IS NULL AND is_conflict = 0;
    CREATE INDEX ix_entries_date ON entries(entry_date);

    CREATE TABLE media_assets (
        id          TEXT PRIMARY KEY,
        sha256      TEXT NOT NULL UNIQUE,
        kind        TEXT NOT NULL CHECK (kind IN ('image','audio','video')),
        mime        TEXT,
        path        TEXT NOT NULL,
        width       INTEGER,
        height      INTEGER,
        duration_ms INTEGER,
        poster_path TEXT,
        bytes       INTEGER,
        in_backup   INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE entry_media (
        entry_id TEXT NOT NULL REFERENCES entries(id),
        media_id TEXT NOT NULL REFERENCES media_assets(id),
        PRIMARY KEY (entry_id, media_id)
    );

    CREATE TABLE revisions (
        id         TEXT PRIMARY KEY,
        entry_id   TEXT NOT NULL REFERENCES entries(id),
        revision   INTEGER NOT NULL,
        body_json  TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX ix_revisions_entry ON revisions(entry_id);

    CREATE TABLE drafts (
        draft_key     TEXT PRIMARY KEY,
        body_json     TEXT NOT NULL,
        base_revision INTEGER,
        saved_at      INTEGER NOT NULL
    );

    CREATE TABLE settings (
        key        TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
    );

    CREATE TABLE devices (
        id         TEXT PRIMARY KEY,
        label      TEXT,
        created_at INTEGER NOT NULL
    );

    CREATE TABLE sync_state (
        key        TEXT PRIMARY KEY,
        value      TEXT,
        updated_at INTEGER
    );

    CREATE VIRTUAL TABLE entries_fts USING fts5(
        entry_id UNINDEXED,
        search_text,
        tokenize = 'trigram'
    );
    "#,
    // 2: 媒体软删除撤销窗口
    "ALTER TABLE media_assets ADD COLUMN removed_at INTEGER;",

    // 3: 备忘录（移植自 qingji-desktop，舍弃钉屏/浮窗/停靠/提醒/计时器等独立功能）
    r#"
    CREATE TABLE memo_categories (
        key        TEXT PRIMARY KEY,
        label      TEXT NOT NULL,
        color      TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    );

    CREATE TABLE memos (
        id          TEXT PRIMARY KEY,
        title       TEXT,
        body_json   TEXT NOT NULL DEFAULT '{}',
        plain_text  TEXT NOT NULL DEFAULT '',
        category_key TEXT,
        tasks_json  TEXT NOT NULL DEFAULT '[]',
        fav         INTEGER NOT NULL DEFAULT 0,
        pin         INTEGER NOT NULL DEFAULT 0,
        freq        TEXT NOT NULL DEFAULT 'none',   -- none|daily|weekly|monthly
        fdays       TEXT,                            -- 每周: JSON 数组 0..6
        fmdates     TEXT,                            -- 每月: JSON 数组 1..31
        deadline    INTEGER,                         -- 截止时间戳(ms) 或 null
        done        INTEGER NOT NULL DEFAULT 0,
        done_at     INTEGER,
        revision    INTEGER NOT NULL DEFAULT 1,
        deleted_at  INTEGER,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
    );
    CREATE INDEX ix_memos_cat ON memos(category_key);
    CREATE INDEX ix_memos_updated ON memos(updated_at);

    CREATE TABLE memo_media (
        memo_id  TEXT NOT NULL REFERENCES memos(id),
        media_id TEXT NOT NULL REFERENCES media_assets(id),
        PRIMARY KEY (memo_id, media_id)
    );

    CREATE VIRTUAL TABLE memos_fts USING fts5(
        memo_id UNINDEXED,
        plain_text,
        tokenize = 'trigram'
    );
    "#,

    // 4: 备忘录提醒“时刻”（分钟 0..1439），供周期任务计算下次发生；提醒仅记录不触发系统通知。
    "ALTER TABLE memos ADD COLUMN ftime INTEGER;",

    // 5: 备忘录提醒开关（默认开启）；关闭后仅按日期显示、无逾期状态。
    "ALTER TABLE memos ADD COLUMN remind INTEGER NOT NULL DEFAULT 1;",

    // 6: 分类隐藏开关（日记分类与备忘录分类）；隐藏后不在书写界面显示。
    "ALTER TABLE categories ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
     ALTER TABLE memo_categories ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;",
];

const BUILT_IN_CATEGORIES: &[(&str, &str, &str, &str, i64)] = &[
    ("work", "工作", "var(--sj-cat-work)", "briefcase", 1),
    ("life", "生活", "var(--sj-cat-life)", "coffee", 2),
    ("study", "学习", "var(--sj-cat-study)", "book-open", 3),
    ("mood", "心情", "var(--sj-cat-mood)", "cloud", 4),
    ("travel", "旅行", "var(--sj-cat-travel)", "map-pin", 5),
];

// 备忘录默认分类（与日记分类相互独立，可在设置里单独管理）。
const BUILT_IN_MEMO_CATEGORIES: &[(&str, &str, &str, i64)] = &[
    ("life", "生活", "var(--sj-cat-life)", 1),
    ("work", "工作", "var(--sj-cat-work)", 2),
];

pub fn current_version(conn: &Connection) -> Result<i64, AppError> {
    let v: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| AppError::Internal(format!("user_version: {e}")))?;
    Ok(v)
}

fn set_version(conn: &Connection, v: i64) -> Result<(), AppError> {
    // PRAGMA 不支持参数绑定，v 来自受控循环索引，非用户输入。
    conn.execute_batch(&format!("PRAGMA user_version = {v};"))
        .map_err(|e| AppError::Internal(format!("set user_version: {e}")))?;
    Ok(())
}

/// 执行迁移并种入内置分类。幂等。
pub fn migrate(conn: &Connection) -> Result<(), AppError> {
    let mut version = current_version(conn)?;
    for (idx, sql) in MIGRATIONS.iter().enumerate() {
        let target = idx as i64 + 1;
        if version < target {
            conn.execute_batch("BEGIN")
                .map_err(|e| AppError::Internal(format!("begin: {e}")))?;
            match conn.execute_batch(sql) {
                Ok(_) => {
                    set_version(conn, target)?;
                    conn.execute_batch("COMMIT")
                        .map_err(|e| AppError::Internal(format!("commit: {e}")))?;
                    version = target;
                }
                Err(e) => {
                    let _ = conn.execute_batch("ROLLBACK");
                    return Err(AppError::Internal(format!("migration {target}: {e}")));
                }
            }
        }
    }
    seed_categories(conn)?;
    seed_memo_categories(conn)?;
    Ok(())
}

fn seed_categories(conn: &Connection) -> Result<(), AppError> {
    let now = crate::time::now_ms();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| AppError::Internal(format!("seed tx: {e}")))?;
    for (key, label, color, icon, order) in BUILT_IN_CATEGORIES {
        tx.execute(
            "INSERT OR IGNORE INTO categories(key,label,color,icon,sort_order,is_system,created_at)
             VALUES (?1,?2,?3,?4,?5,1,?6)",
            rusqlite::params![key, label, color, icon, order, now],
        )
        .map_err(|e| AppError::Internal(format!("seed category: {e}")))?;
    }
    tx.commit()
        .map_err(|e| AppError::Internal(format!("seed commit: {e}")))?;
    Ok(())
}

fn seed_memo_categories(conn: &Connection) -> Result<(), AppError> {
    let now = crate::time::now_ms();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| AppError::Internal(format!("seed memo tx: {e}")))?;
    for (key, label, color, order) in BUILT_IN_MEMO_CATEGORIES {
        tx.execute(
            "INSERT OR IGNORE INTO memo_categories(key,label,color,sort_order,created_at) VALUES (?1,?2,?3,?4,?5)",
            rusqlite::params![key, label, color, order, now],
        )
        .map_err(|e| AppError::Internal(format!("seed memo category: {e}")))?;
    }
    tx.commit()
        .map_err(|e| AppError::Internal(format!("seed memo commit: {e}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrate_is_idempotent_and_seeds_categories() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        migrate(&conn).unwrap();
        assert_eq!(current_version(&conn).unwrap(), 6);
        // 再跑一次不应报错、版本不变。
        migrate(&conn).unwrap();
        let n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM categories WHERE is_system=1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 5);
    }
}
