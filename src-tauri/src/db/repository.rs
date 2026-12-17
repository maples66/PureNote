//! 领域仓储：所有写操作走事务，返回领域 DTO 或 AppError。
//! 命令层（`commands.rs`）只调用这里，不直接写 SQL。

use rusqlite::{params, Connection, OptionalExtension};

use super::models::{
    CalendarDay, CalendarDot, CalendarEntryBrief, Category, Entry, MonthStats, SearchFilter,
    SearchHit, SearchResultPage, TimelineEntry,
};
use crate::error::AppError;
use crate::time;

fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn count_words(text: &str) -> i64 {
    text.chars().filter(|c| !c.is_whitespace()).count() as i64
}

pub fn map_entry(row: &rusqlite::Row) -> rusqlite::Result<Entry> {
    Ok(Entry {
        id: row.get("id")?,
        entry_date: row.get("entry_date")?,
        category_key: row.get("category_key")?,
        title: row.get("title")?,
        body_json: row.get("body_json")?,
        word_count: row.get("word_count")?,
        is_conflict: row.get::<_, i64>("is_conflict")? != 0,
        deleted_at: row.get("deleted_at")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        revision: row.get("revision")?,
    })
}

const ENTRY_COLS: &str =
    "id, entry_date, category_key, title, body_json, word_count, is_conflict, deleted_at, created_at, updated_at, revision";

// ---------- 分类 ----------

pub fn list_categories(conn: &Connection) -> Result<Vec<Category>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT key,label,color,icon,sort_order,is_system,hidden FROM categories ORDER BY sort_order",
        )
        .map_err(db_err)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Category {
                key: r.get(0)?,
                label: r.get(1)?,
                color: r.get(2)?,
                icon: r.get(3)?,
                sort_order: r.get(4)?,
                is_system: r.get::<_, i64>(5)? != 0,
                hidden: r.get::<_, i64>(6)? != 0,
            })
        })
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

fn category_exists(conn: &Connection, key: &str) -> Result<bool, AppError> {
    let found: Option<i64> = conn
        .query_row("SELECT 1 FROM categories WHERE key=?1", params![key], |r| {
            r.get(0)
        })
        .optional()
        .map_err(db_err)?;
    Ok(found.is_some())
}

pub fn add_category(
    conn: &Connection,
    label: &str,
    color: &str,
    icon: &str,
) -> Result<Category, AppError> {
    if label.trim().is_empty() {
        return Err(AppError::Validation("分类名不能为空"));
    }
    let key = new_id();
    let order: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(sort_order),0)+1 FROM categories",
            [],
            |r| r.get(0),
        )
        .map_err(db_err)?;
    conn.execute(
        "INSERT INTO categories(key,label,color,icon,sort_order,is_system,created_at) VALUES (?1,?2,?3,?4,?5,0,?6)",
        params![key, label, color, icon, order, time::now_ms()],
    )
    .map_err(db_err)?;
    Ok(Category {
        key,
        label: label.to_string(),
        color: color.to_string(),
        icon: icon.to_string(),
        sort_order: order,
        is_system: false,
        hidden: false,
    })
}

/// 更新分类颜色（内置与自定义分类均可改色）。
pub fn update_category_color(
    conn: &Connection,
    key: &str,
    color: &str,
) -> Result<Category, AppError> {
    if color.trim().is_empty() {
        return Err(AppError::Validation("颜色不能为空"));
    }
    let changed = conn
        .execute(
            "UPDATE categories SET color=?1 WHERE key=?2",
            params![color, key],
        )
        .map_err(db_err)?;
    if changed == 0 {
        return Err(AppError::NotFound { what: "category" });
    }
    conn.query_row(
        "SELECT key,label,color,icon,sort_order,is_system,hidden FROM categories WHERE key=?1",
        params![key],
        |r| {
            Ok(Category {
                key: r.get(0)?,
                label: r.get(1)?,
                color: r.get(2)?,
                icon: r.get(3)?,
                sort_order: r.get(4)?,
                is_system: r.get::<_, i64>(5)? != 0,
                hidden: r.get::<_, i64>(6)? != 0,
            })
        },
    )
    .map_err(db_err)
}

/// 隐藏 / 显示分类（仅影响书写界面是否展示，不删除数据）。
pub fn set_category_hidden(
    conn: &Connection,
    key: &str,
    hidden: bool,
) -> Result<Category, AppError> {
    let changed = conn
        .execute(
            "UPDATE categories SET hidden=?1 WHERE key=?2",
            params![if hidden { 1 } else { 0 }, key],
        )
        .map_err(db_err)?;
    if changed == 0 {
        return Err(AppError::NotFound { what: "category" });
    }
    conn.query_row(
        "SELECT key,label,color,icon,sort_order,is_system,hidden FROM categories WHERE key=?1",
        params![key],
        |r| {
            Ok(Category {
                key: r.get(0)?,
                label: r.get(1)?,
                color: r.get(2)?,
                icon: r.get(3)?,
                sort_order: r.get(4)?,
                is_system: r.get::<_, i64>(5)? != 0,
                hidden: r.get::<_, i64>(6)? != 0,
            })
        },
    )
    .map_err(db_err)
}

/// 删除自定义分类：把其日记迁移到 `target_key`。目标同日已有日记的条目降级为冲突副本。
pub fn delete_category(
    conn: &Connection,
    source_key: &str,
    target_key: &str,
) -> Result<u64, AppError> {
    if source_key == target_key {
        return Err(AppError::Validation("不能迁移到自身"));
    }
    let sys: i64 = conn
        .query_row(
            "SELECT is_system FROM categories WHERE key=?1",
            params![source_key],
            |r| r.get(0),
        )
        .optional()
        .map_err(db_err)?
        .ok_or(AppError::NotFound {
            what: "source category",
        })?;
    if sys == 1 {
        return Err(AppError::Conflict("内置分类不可删除"));
    }
    if !category_exists(conn, target_key)? {
        return Err(AppError::NotFound {
            what: "target category",
        });
    }
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let dates: Vec<(String, String, i64)> = {
        let mut s = tx
            .prepare("SELECT id, entry_date, is_conflict FROM entries WHERE category_key=?1")
            .map_err(db_err)?;
        let rows = s
            .query_map(params![source_key], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
    };
    let now = time::now_ms();
    for (id, date, was_conflict) in &dates {
        let is_conflict = if *was_conflict == 1 {
            1 // 本就是冲突副本：迁移后仍为副本
        } else {
            let collision: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM entries WHERE entry_date=?1 AND category_key=?2 AND is_conflict=0 AND deleted_at IS NULL AND id!=?3",
                    params![date, target_key, id],
                    |r| r.get(0),
                )
                .map_err(db_err)?;
            if collision > 0 {
                1
            } else {
                0
            }
        };
        tx.execute(
            "UPDATE entries SET category_key=?2, is_conflict=?3, updated_at=?4 WHERE id=?1",
            params![id, target_key, is_conflict, now],
        )
        .map_err(db_err)?;
    }
    tx.execute("DELETE FROM categories WHERE key=?1", params![source_key])
        .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(dates.len() as u64)
}

// ---------- 日记 ----------

/// 取或建：同一天同一分类的唯一正式日记。
pub fn entry_get_or_create(
    conn: &Connection,
    entry_date: &str,
    category_key: &str,
) -> Result<Entry, AppError> {
    if !time::is_valid_date(entry_date) {
        return Err(AppError::Validation("日期格式应为 YYYY-MM-DD"));
    }
    if !category_exists(conn, category_key)? {
        return Err(AppError::NotFound { what: "category" });
    }
    let existing: Option<Entry> = conn
        .query_row(
            &format!("SELECT {ENTRY_COLS} FROM entries WHERE entry_date=?1 AND category_key=?2 AND is_conflict=0 AND deleted_at IS NULL"),
            params![entry_date, category_key],
            map_entry,
        )
        .optional()
        .map_err(db_err)?;
    if let Some(e) = existing {
        return Ok(e);
    }
    let id = new_id();
    let now = time::now_ms();
    conn.execute(
        "INSERT INTO entries(id,entry_date,category_key,body_json,word_count,is_conflict,created_at,updated_at,revision)
         VALUES (?1,?2,?3,'{}',0,0,?4,?4,1)",
        params![id, entry_date, category_key, now],
    )
    .map_err(|e| {
        if is_unique(&e) {
            AppError::Conflict("同日同分类已存在日记")
        } else {
            db_err(e)
        }
    })?;
    get_entry(conn, &id)
}

/// 只读取某天某分类的现有正式日记；不存在则返回 None（**不创建**，供懒建模式使用）。
pub fn get_entry_by_date_category(
    conn: &Connection,
    date: &str,
    category_key: &str,
) -> Result<Option<Entry>, AppError> {
    conn.query_row(
        &format!("SELECT {ENTRY_COLS} FROM entries WHERE entry_date=?1 AND category_key=?2 AND is_conflict=0 AND deleted_at IS NULL"),
        params![date, category_key],
        map_entry,
    )
    .optional()
    .map_err(db_err)
}

pub fn get_entry(conn: &Connection, id: &str) -> Result<Entry, AppError> {
    conn.query_row(
        &format!("SELECT {ENTRY_COLS} FROM entries WHERE id=?1"),
        params![id],
        map_entry,
    )
    .optional()
    .map_err(db_err)?
    .ok_or(AppError::NotFound { what: "entry" })
}

/// 保存正文：乐观并发（expected_revision 不匹配 → CONFLICT），更新 FTS 索引与修订记录。
pub fn save_entry(
    conn: &Connection,
    input: &super::models::SaveEntryInput,
) -> Result<Entry, AppError> {
    let current = get_entry(conn, &input.id)?;
    if let Some(exp) = input.expected_revision {
        if exp != current.revision {
            return Err(AppError::Conflict("内容已在别处更新，请先刷新"));
        }
    }
    let now = time::now_ms();
    let new_rev = current.revision + 1;
    let words = count_words(&input.plain_text);
    let hay = match &input.title {
        Some(t) => format!("{t} {}", input.plain_text),
        None => input.plain_text.clone(),
    };
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute(
        "UPDATE entries SET title=?1, body_json=?2, word_count=?3, search_text=?4, updated_at=?5, revision=?6 WHERE id=?7",
        params![input.title, input.body_json, words, hay, now, new_rev, input.id],
    )
    .map_err(db_err)?;
    tx.execute(
        "INSERT INTO revisions(id,entry_id,revision,body_json,created_at) VALUES (?1,?2,?3,?4,?5)",
        params![new_id(), input.id, new_rev, input.body_json, now],
    )
    .map_err(db_err)?;
    index_fts(&tx, &input.id, &hay)?;
    // P0-4/M2：正文节点引用的 mediaId 同步到 entry_media（新增/删除差量），
    // 使媒体计数、含媒体筛选、日历标记、时间轴封面生效。悬挂 mediaId 跳过（不破坏 FK）。
    sync_entry_media(&tx, &input.id, &collect_media_ids(&input.body_json))?;
    tx.commit().map_err(db_err)?;
    get_entry(conn, &input.id)
}

/// 递归收集正文里 image/audio/video 节点的 mediaId（去重）。
fn collect_media_ids(body_json: &str) -> Vec<String> {
    let v: serde_json::Value = match serde_json::from_str(body_json) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    let mut out: Vec<String> = Vec::new();
    walk_media(&v, &mut out);
    out.sort();
    out.dedup();
    out
}

fn walk_media(node: &serde_json::Value, out: &mut Vec<String>) {
    if let Some(arr) = node.get("content").and_then(|c| c.as_array()) {
        for ch in arr {
            let ty = ch.get("type").and_then(|t| t.as_str()).unwrap_or("");
            if matches!(ty, "image" | "audio" | "video") {
                if let Some(id) = ch
                    .get("attrs")
                    .and_then(|a| a.get("mediaId"))
                    .and_then(|m| m.as_str())
                {
                    if !id.is_empty() {
                        out.push(id.to_string());
                    }
                }
            }
            walk_media(ch, out);
        }
    }
}

/// 差量同步 entry↔media 关联；仅关联真实存在的媒体（避免悬挂引用触发 FK 失败）。
fn sync_entry_media(conn: &Connection, entry_id: &str, ids: &[String]) -> Result<(), AppError> {
    if ids.is_empty() {
        conn.execute(
            "DELETE FROM entry_media WHERE entry_id=?1",
            params![entry_id],
        )
        .map_err(db_err)?;
        return Ok(());
    }
    let placeholders = vec!["?"; ids.len()].join(",");
    let sql =
        format!("DELETE FROM entry_media WHERE entry_id=? AND media_id NOT IN ({placeholders})");
    let eid = entry_id.to_string();
    let mut del = conn.prepare(&sql).map_err(db_err)?;
    let mut params: Vec<&dyn rusqlite::ToSql> = vec![&eid];
    for id in ids {
        params.push(id);
    }
    del.execute(rusqlite::params_from_iter(params))
        .map_err(db_err)?;
    drop(del);
    for id in ids {
        conn.execute(
            "INSERT OR IGNORE INTO entry_media(entry_id, media_id) SELECT ?1, ?2 WHERE EXISTS(SELECT 1 FROM media_assets WHERE id=?2)",
            params![entry_id, id],
        )
        .map_err(db_err)?;
    }
    Ok(())
}

fn index_fts(conn: &Connection, entry_id: &str, hay: &str) -> Result<(), AppError> {
    conn.execute(
        "DELETE FROM entries_fts WHERE entry_id=?1",
        params![entry_id],
    )
    .map_err(db_err)?;
    conn.execute(
        "INSERT INTO entries_fts(entry_id, search_text) VALUES (?1, ?2)",
        params![entry_id, hay],
    )
    .map_err(db_err)?;
    Ok(())
}

pub fn soft_delete(conn: &Connection, id: &str) -> Result<(), AppError> {
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let n = tx
        .execute(
            "UPDATE entries SET deleted_at=?2, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL",
            params![id, time::now_ms()],
        )
        .map_err(db_err)?;
    if n == 0 {
        return Err(AppError::NotFound { what: "entry" });
    }
    tx.execute("DELETE FROM entries_fts WHERE entry_id=?1", params![id])
        .map_err(db_err)?;
    tx.commit().map_err(db_err)
}

pub fn list_trash(conn: &Connection) -> Result<Vec<Entry>, AppError> {
    let mut stmt = conn
        .prepare(&format!("SELECT {ENTRY_COLS} FROM entries WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC"))
        .map_err(db_err)?;
    let rows = stmt.query_map([], map_entry).map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

/// F10：清空所有数据 —— 单事务把全部未删除的日记与备忘录移入回收站（软删除，30 天可恢复），并清 FTS。
/// 返回移入回收站的条目数（日记 + 备忘录）。不物理删除、不碰媒体（媒体随条目撤销窗口由 GC 处理）。
pub fn soft_delete_all(conn: &Connection) -> Result<u64, AppError> {
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let now = time::now_ms();
    let n_entries = tx
        .execute(
            "UPDATE entries SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL",
            params![now],
        )
        .map_err(db_err)?;
    tx.execute(
        "DELETE FROM entries_fts WHERE entry_id IN (SELECT id FROM entries WHERE deleted_at IS NOT NULL)",
        [],
    )
    .map_err(db_err)?;
    // 备忘录同样进入回收站（30 天可恢复），并同步清出 FTS 索引。
    let n_memos = tx
        .execute(
            "UPDATE memos SET deleted_at=?1, updated_at=?1 WHERE deleted_at IS NULL",
            params![now],
        )
        .map_err(db_err)?;
    tx.execute(
        "DELETE FROM memos_fts WHERE memo_id IN (SELECT id FROM memos WHERE deleted_at IS NOT NULL)",
        [],
    )
    .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok((n_entries + n_memos) as u64)
}

/// 「全量备份（读取）」用：彻底清空本地日记与备忘录数据（含回收站），仅保留分类/设置/设备/云端配置。
/// 媒体二进制文件不在此删（交由 GC 撤销窗口），但 media_assets 关联行会清空。
pub fn wipe_journal_data(conn: &Connection) -> Result<u64, AppError> {
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let n: i64 = tx
        .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
        .map_err(db_err)?;
    tx.execute("DELETE FROM entries_fts", []).map_err(db_err)?;
    tx.execute("DELETE FROM entry_media", []).map_err(db_err)?;
    tx.execute("DELETE FROM revisions", []).map_err(db_err)?;
    tx.execute("DELETE FROM drafts", []).map_err(db_err)?;
    tx.execute("DELETE FROM media_assets", []).map_err(db_err)?;
    tx.execute("DELETE FROM entries", []).map_err(db_err)?;
    // 备忘录：清空正文/关联/索引/分类，使全量还原严格反映云端快照（避免残留旧行冲突）。
    tx.execute("DELETE FROM memos_fts", []).map_err(db_err)?;
    tx.execute("DELETE FROM memo_media", []).map_err(db_err)?;
    tx.execute("DELETE FROM memos", []).map_err(db_err)?;
    tx.execute("DELETE FROM memo_categories", []).map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(n as u64)
}

/// 从回收站恢复：若目标同日同分类已有正式日记，则恢复件降级为冲突副本。
/// F20：恢复后在事务内重建该条目的 FTS 索引（此前恢复/导入不重建导致搜索漏项）。
pub fn restore_entry(conn: &Connection, id: &str) -> Result<Entry, AppError> {
    let e = get_entry(conn, id)?;
    if e.deleted_at.is_none() {
        return Err(AppError::Validation("该日记未被删除"));
    }
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let collision: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE entry_date=?1 AND category_key=?2 AND is_conflict=0 AND deleted_at IS NULL AND id!=?3",
            params![e.entry_date, e.category_key, id],
            |r| r.get(0),
        )
        .map_err(db_err)?;
    let is_conflict = if collision > 0 { 1 } else { 0 };
    tx.execute(
        "UPDATE entries SET deleted_at=NULL, is_conflict=?2, updated_at=?3 WHERE id=?1",
        params![id, is_conflict, time::now_ms()],
    )
    .map_err(db_err)?;
    index_fts(
        &tx,
        id,
        &tx.query_row(
            "SELECT search_text FROM entries WHERE id=?1",
            params![id],
            |r| r.get::<_, String>(0),
        )
        .map_err(db_err)?,
    )?;
    tx.commit().map_err(db_err)?;
    get_entry(conn, id)
}

/// F12：彻底删除回收站条目（物理删行 + 关联 + 修订），仅对已软删除条目生效。
/// 媒体文件不在此处物理删（交由 §5.6 的 GC 撤销窗口统一处理）。
pub fn purge_entry(conn: &Connection, id: &str) -> Result<(), AppError> {
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let deleted: i64 = tx
        .query_row(
            "SELECT COALESCE(deleted_at IS NOT NULL, 0) FROM entries WHERE id=?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(db_err)?
        .unwrap_or(0);
    if deleted == 0 {
        return Err(AppError::Validation("仅回收站中的条目可彻底删除"));
    }
    tx.execute("DELETE FROM entry_media WHERE entry_id=?1", params![id])
        .map_err(db_err)?;
    tx.execute("DELETE FROM revisions WHERE entry_id=?1", params![id])
        .map_err(db_err)?;
    tx.execute("DELETE FROM entries_fts WHERE entry_id=?1", params![id])
        .map_err(db_err)?;
    tx.execute("DELETE FROM entries WHERE id=?1", params![id])
        .map_err(db_err)?;
    tx.commit().map_err(db_err)
}

/// F7：列出冲突副本（is_conflict=1 且未删除），供专门入口查看/合并/删除。
pub fn list_conflicts(conn: &Connection) -> Result<Vec<Entry>, AppError> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {ENTRY_COLS} FROM entries WHERE is_conflict=1 AND deleted_at IS NULL ORDER BY entry_date DESC, updated_at DESC"
        ))
        .map_err(db_err)?;
    let rows = stmt.query_map([], map_entry).map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

/// F8：草稿键列表（`date:category`），供启动时检测未保存草稿并主动提示恢复。
pub fn draft_keys(conn: &Connection) -> Result<Vec<String>, AppError> {
    let mut stmt = conn
        .prepare("SELECT draft_key FROM drafts ORDER BY saved_at DESC")
        .map_err(db_err)?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

pub fn list_entries_by_category(
    conn: &Connection,
    category_key: &str,
) -> Result<Vec<Entry>, AppError> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {ENTRY_COLS} FROM entries WHERE category_key=?1 AND deleted_at IS NULL AND is_conflict=0 ORDER BY entry_date DESC"
        ))
        .map_err(db_err)?;
    let rows = stmt
        .query_map(params![category_key], map_entry)
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

// ---------- 草稿 ----------

pub fn save_draft(
    conn: &Connection,
    key: &str,
    body_json: &str,
    base_revision: Option<i64>,
) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO drafts(draft_key,body_json,base_revision,saved_at) VALUES (?1,?2,?3,?4)
         ON CONFLICT(draft_key) DO UPDATE SET body_json=excluded.body_json, base_revision=excluded.base_revision, saved_at=excluded.saved_at",
        params![key, body_json, base_revision, time::now_ms()],
    )
    .map_err(db_err)?;
    Ok(())
}

pub fn load_draft(conn: &Connection, key: &str) -> Result<Option<(String, Option<i64>)>, AppError> {
    let row: Option<(String, Option<i64>)> = conn
        .query_row(
            "SELECT body_json, base_revision FROM drafts WHERE draft_key=?1",
            params![key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db_err)?;
    Ok(row)
}

pub fn clear_draft(conn: &Connection, key: &str) -> Result<(), AppError> {
    conn.execute("DELETE FROM drafts WHERE draft_key=?1", params![key])
        .map_err(db_err)
        .map(|_| ())
}

// ---------- 搜索 ----------

/// 转义 LIKE 通配符。
fn escape_like(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// 生成带 `<mark>` 高亮的摘要片段（围绕首个命中，大小写不敏感）。
/// S2：原文一律 HTML 转义，只有 `<mark>` 标签是可信的，杜绝正文里的标签/事件注入。
fn build_snippet(hay: &str, query: &str) -> String {
    fn esc(c: char, out: &mut String) {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    let lower_hay = hay.to_lowercase();
    let lower_q = query.to_lowercase();
    match lower_hay.find(&lower_q) {
        Some(byte_idx) => {
            // 以字符为单位取窗口，避免多字节截断。
            let chars: Vec<char> = hay.chars().collect();
            let hit_char = hay[..byte_idx].chars().count();
            let start = hit_char.saturating_sub(24);
            let end = (hit_char + query.chars().count() + 40).min(chars.len());
            let mut res = String::new();
            if start > 0 {
                res.push('…');
            }
            for (i, c) in chars.iter().enumerate().take(end).skip(start) {
                if i >= hit_char && i < hit_char + query.chars().count() {
                    if i == hit_char {
                        res.push_str("<mark>");
                    }
                    esc(*c, &mut res);
                    if i + 1 == hit_char + query.chars().count() {
                        res.push_str("</mark>");
                    }
                } else {
                    esc(*c, &mut res);
                }
            }
            if end < chars.len() {
                res.push('…');
            }
            res
        }
        None => {
            let mut res = String::new();
            for c in hay.chars().take(60) {
                esc(c, &mut res);
            }
            res
        }
    }
}

// ---------- 搜索分页 + 筛选 ----------

/// 带筛选与游标分页的搜索（design-spec §5.4：日期/分类/媒体筛选、结果分页）。
pub fn search_page(
    conn: &Connection,
    query: &str,
    filter: &SearchFilter,
    offset: i64,
    limit: i64,
) -> Result<SearchResultPage, AppError> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(SearchResultPage {
            hits: Vec::new(),
            has_more: false,
        });
    }
    let fetch = limit + 1;

    // 公共过滤（参数从 ?2 起编号）
    let mut where_parts: Vec<String> = vec!["e.deleted_at IS NULL".to_string()];
    let mut vals: Vec<String> = Vec::new();
    let mut idx = 2usize;
    if let Some(c) = &filter.category {
        where_parts.push(format!("e.category_key = ?{idx}"));
        vals.push(c.clone());
        idx += 1;
    }
    if let Some(f) = &filter.date_from {
        where_parts.push(format!("e.entry_date >= ?{idx}"));
        vals.push(f.clone());
        idx += 1;
    }
    if let Some(t) = &filter.date_to {
        where_parts.push(format!("e.entry_date <= ?{idx}"));
        vals.push(t.clone());
        idx += 1;
    }
    if let Some(m) = &filter.media {
        where_parts.push(format!(
            "EXISTS(SELECT 1 FROM entry_media em JOIN media_assets ma ON ma.id=em.media_id WHERE em.entry_id=e.id AND (?{idx}='any' OR ma.kind=?{idx}))"
        ));
        vals.push(m.clone());
        idx += 1;
    }
    let where_sql = where_parts.join(" AND ");
    let limit_ph = format!("?{idx}");
    let offset_ph = format!("?{}", idx + 1);

    // FTS 路径（≥3 字符）
    if q.chars().count() >= 3 {
        let fts_q = format!("\"{}\"", q.replace('"', "\"\""));
        let sql = format!(
            "SELECT e.id, e.entry_date, e.category_key, e.title, e.search_text, e.is_conflict
             FROM entries_fts JOIN entries e ON e.id = entries_fts.entry_id
             WHERE entries_fts MATCH ?1 AND {where_sql}
             ORDER BY rank LIMIT {limit_ph} OFFSET {offset_ph}"
        );
        let mut params: Vec<&dyn rusqlite::ToSql> = vec![&fts_q];
        for v in &vals {
            params.push(v);
        }
        params.push(&fetch);
        params.push(&offset);
        let mut stmt = conn.prepare(&sql).map_err(db_err)?;
        let hits = stmt
            .query_map(rusqlite::params_from_iter(params), |r| {
                let hay: String = r.get(4)?;
                Ok(SearchHit {
                    entry_id: r.get(0)?,
                    entry_date: r.get(1)?,
                    category_key: r.get(2)?,
                    title: r.get(3)?,
                    snippet: build_snippet(&hay, q),
                    is_conflict: r.get::<_, i64>(5)? != 0,
                })
            })
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        if !hits.is_empty() {
            let has_more = hits.len() as i64 > limit;
            let mut h = hits;
            h.truncate(limit as usize);
            return Ok(SearchResultPage { hits: h, has_more });
        }
    }

    // LIKE 回退（含两字中文与筛选）
    let pattern = format!("%{}%", escape_like(q));
    let sql = format!(
        "SELECT e.id, e.entry_date, e.category_key, e.title, e.search_text, e.is_conflict
         FROM entries e
         WHERE (e.search_text LIKE ?1 ESCAPE '\\' OR e.title LIKE ?1 ESCAPE '\\') AND {where_sql}
         ORDER BY e.entry_date DESC LIMIT {limit_ph} OFFSET {offset_ph}"
    );
    let mut params: Vec<&dyn rusqlite::ToSql> = vec![&pattern];
    for v in &vals {
        params.push(v);
    }
    params.push(&fetch);
    params.push(&offset);
    let mut stmt = conn.prepare(&sql).map_err(db_err)?;
    let hits = stmt
        .query_map(rusqlite::params_from_iter(params), |r| {
            let hay: String = r.get(4)?;
            Ok(SearchHit {
                entry_id: r.get(0)?,
                entry_date: r.get(1)?,
                category_key: r.get(2)?,
                title: r.get(3)?,
                snippet: build_snippet(&hay, q),
                is_conflict: r.get::<_, i64>(5)? != 0,
            })
        })
        .map_err(db_err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_err)?;
    let has_more = hits.len() as i64 > limit;
    let mut h = hits;
    h.truncate(limit as usize);
    Ok(SearchResultPage { hits: h, has_more })
}

// ---------- 日历聚合 ----------

/// 某月每日聚合：分类色点（最多 3 个 +N）、是否含媒体。仅统计正式日记（非冲突、未删除）。
/// 按 [first,last] 日期区间聚合每日分类色点与条目摘要（封面 video>image>audio）。
/// `max_entries` 控制每日条目摘要上限（月视图 3；周/日视图更大以便展开）。
fn collect_days(
    conn: &Connection,
    first: &str,
    last: &str,
    max_entries: usize,
) -> Result<Vec<CalendarDay>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT e.entry_date, c.key, c.color,
                    (SELECT COUNT(*) FROM entry_media em WHERE em.entry_id = e.id) AS mc,
                    e.id, e.title, substr(e.search_text, 1, 120), e.word_count,
                    (SELECT ma.kind FROM entry_media em JOIN media_assets ma ON ma.id = em.media_id
                      WHERE em.entry_id = e.id GROUP BY ma.kind
                      ORDER BY CASE ma.kind WHEN 'video' THEN 0 WHEN 'image' THEN 1 ELSE 2 END
                      LIMIT 1),
                    (SELECT ma.path FROM entry_media em JOIN media_assets ma ON ma.id = em.media_id
                      WHERE em.entry_id = e.id GROUP BY ma.kind
                      ORDER BY CASE ma.kind WHEN 'video' THEN 0 WHEN 'image' THEN 1 ELSE 2 END
                      LIMIT 1)
             FROM entries e JOIN categories c ON c.key = e.category_key
             WHERE e.deleted_at IS NULL AND e.is_conflict = 0 AND e.entry_date BETWEEN ?1 AND ?2
             ORDER BY e.entry_date ASC, c.sort_order ASC, e.created_at ASC",
        )
        .map_err(db_err)?;
    let rows = stmt
        .query_map(params![first, last], |r| {
            let key: String = r.get(1)?;
            let color: String = r.get(2)?;
            let mc: i64 = r.get(3)?;
            let brief = CalendarEntryBrief {
                id: r.get(4)?,
                title: r.get(5)?,
                snippet: r.get(6)?,
                media_count: mc,
                category_key: key.clone(),
                category_color: color.clone(),
                cover_kind: r.get(8)?,
                cover_path: r.get(9)?,
                word_count: r.get(7)?,
            };
            Ok((r.get::<_, String>(0)?, key, color, mc, brief))
        })
        .map_err(db_err)?;

    let mut days: Vec<CalendarDay> = Vec::new();
    for row in rows {
        let (date, key, color, mc, brief) = row.map_err(db_err)?;
        match days.last_mut() {
            Some(day) if day.date == date => {
                if !day.dots.iter().any(|d| d.key == key) {
                    day.dots.push(CalendarDot {
                        key: key.clone(),
                        color,
                    });
                    day.category_keys.push(key);
                }
                if mc > 0 {
                    day.has_media = true;
                }
                day.entries.push(brief);
            }
            _ => days.push(CalendarDay {
                date,
                dots: vec![CalendarDot {
                    key: key.clone(),
                    color,
                }],
                extra: 0,
                has_media: mc > 0,
                category_keys: vec![key],
                entries: vec![brief],
            }),
        }
    }
    for day in days.iter_mut() {
        if day.dots.len() > 3 {
            day.extra = (day.dots.len() - 3) as u32;
            day.dots.truncate(3);
        }
        if day.entries.len() > max_entries {
            day.entries.truncate(max_entries);
        }
    }
    Ok(days)
}

pub fn calendar_month(
    conn: &Connection,
    year: i32,
    month: i32,
) -> Result<Vec<CalendarDay>, AppError> {
    let first = format!("{:04}-{:02}-01", year, month);
    let last = format!("{:04}-{:02}-31", year, month);
    collect_days(conn, &first, &last, 3)
}

/// 按日期区间取数（周视图 / 日视图）。start/end 为 `YYYY-MM-DD`。
pub fn calendar_range(
    conn: &Connection,
    start: &str,
    end: &str,
) -> Result<Vec<CalendarDay>, AppError> {
    if !time::is_valid_date(start) || !time::is_valid_date(end) {
        return Err(AppError::Validation("日期格式应为 YYYY-MM-DD"));
    }
    collect_days(conn, start, end, 50)
}

/// 某月写作统计（篇数 + 总字数）。
pub fn month_stats(conn: &Connection, year: i32, month: i32) -> Result<MonthStats, AppError> {
    let first = format!("{:04}-{:02}-01", year, month);
    let last = format!("{:04}-{:02}-31", year, month);
    conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(word_count), 0) FROM entries
         WHERE deleted_at IS NULL AND is_conflict = 0 AND entry_date BETWEEN ?1 AND ?2",
        params![first, last],
        |r| {
            Ok(MonthStats {
                entries_count: r.get(0)?,
                total_words: r.get(1)?,
            })
        },
    )
    .map_err(db_err)
}

// ---------- 时间轴 ----------

/// 时间轴分页（复合游标 `before_date/before_created_at/before_id`；返回按日期倒序的一页）。
/// 封面优先级 video>image>audio。同日多分类用 (entry_date, created_at, id) 稳定翻页，不漏项。
pub fn timeline_page(
    conn: &Connection,
    before_date: Option<&str>,
    before_created_at: Option<i64>,
    before_id: Option<&str>,
    limit: i64,
) -> Result<Vec<TimelineEntry>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT e.id, e.entry_date, c.key, c.color, c.icon, e.title, e.search_text,
                    (SELECT COUNT(*) FROM entry_media em WHERE em.entry_id = e.id) AS mc,
                    (SELECT ma.kind FROM entry_media em JOIN media_assets ma ON ma.id = em.media_id
                      WHERE em.entry_id = e.id
                      GROUP BY ma.kind
                      ORDER BY CASE ma.kind WHEN 'video' THEN 0 WHEN 'image' THEN 1 ELSE 2 END
                      LIMIT 1) AS cover,
                    (SELECT ma.path FROM entry_media em JOIN media_assets ma ON ma.id = em.media_id
                      WHERE em.entry_id = e.id
                      GROUP BY ma.kind
                      ORDER BY CASE ma.kind WHEN 'video' THEN 0 WHEN 'image' THEN 1 ELSE 2 END
                      LIMIT 1) AS cover_path,
                    e.created_at
             FROM entries e JOIN categories c ON c.key = e.category_key
             WHERE e.deleted_at IS NULL AND e.is_conflict = 0
               AND (?1 IS NULL OR (e.entry_date, e.created_at, e.id) < (?1, ?2, ?3))
             ORDER BY e.entry_date DESC, e.created_at DESC, e.id DESC
             LIMIT ?4",
        )
        .map_err(db_err)?;
    let rows = stmt
        .query_map(
            params![before_date, before_created_at, before_id, limit],
            |r| {
                let hay: String = r.get(6)?;
                Ok(TimelineEntry {
                    id: r.get(0)?,
                    entry_date: r.get(1)?,
                    created_at: r.get(10)?,
                    category_key: r.get(2)?,
                    category_color: r.get(3)?,
                    category_icon: r.get(4)?,
                    title: r.get(5)?,
                    snippet: hay.chars().take(120).collect(),
                    media_count: r.get(7)?,
                    cover_kind: r.get(8)?,
                    cover_path: r.get(9)?,
                })
            },
        )
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

/// 追加一篇（冲突副本）：用于同键已有正式日记时用户选择“追加”。不受唯一索引限制。
pub fn append_conflict_copy(
    conn: &Connection,
    entry_date: &str,
    category_key: &str,
) -> Result<Entry, AppError> {
    if !time::is_valid_date(entry_date) {
        return Err(AppError::Validation("日期格式应为 YYYY-MM-DD"));
    }
    if !category_exists(conn, category_key)? {
        return Err(AppError::NotFound { what: "category" });
    }
    let id = new_id();
    let now = time::now_ms();
    conn.execute(
        "INSERT INTO entries(id,entry_date,category_key,body_json,word_count,is_conflict,created_at,updated_at,revision)
         VALUES (?1,?2,?3,'{}',0,1,?4,?4,1)",
        params![id, entry_date, category_key, now],
    )
    .map_err(db_err)?;
    get_entry(conn, &id)
}

/// 某天各分类的正式日记数量（供“当日已有”标注与冲突提示）。
pub fn today_category_counts(
    conn: &Connection,
    date: &str,
) -> Result<Vec<(String, i64)>, AppError> {
    let mut stmt = conn
        .prepare(
            "SELECT category_key, COUNT(*) FROM entries
             WHERE entry_date = ?1 AND is_conflict = 0 AND deleted_at IS NULL
             GROUP BY category_key",
        )
        .map_err(db_err)?;
    let rows = stmt
        .query_map(params![date], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

// ---------- 错误映射 ----------

fn db_err(e: rusqlite::Error) -> AppError {
    AppError::Internal(format!("db: {e}"))
}

fn is_unique(e: &rusqlite::Error) -> bool {
    matches!(e, rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use crate::db::models::SaveEntryInput;

    fn fresh() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        migrations::migrate(&conn).unwrap();
        conn
    }

    fn hits_of(c: &Connection, q: &str) -> Vec<SearchHit> {
        search_page(c, q, &SearchFilter::default(), 0, 50)
            .unwrap()
            .hits
    }

    #[test]
    fn get_or_create_is_idempotent() {
        let c = fresh();
        let a = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        let b = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        assert_eq!(a.id, b.id);
    }

    #[test]
    fn different_category_same_date_is_separate() {
        let c = fresh();
        let a = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        let b = entry_get_or_create(&c, "2026-12-09", "work").unwrap();
        assert_ne!(a.id, b.id);
    }

    #[test]
    fn partial_unique_index_blocks_second_active() {
        let c = fresh();
        entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        let e = c.execute(
            "INSERT INTO entries(id,entry_date,category_key,body_json,created_at,updated_at) VALUES ('x','2026-12-09','life','{}',0,0)",
            [],
        );
        assert!(e.map(|_| ()).is_err_and(|err| is_unique(&err)));
    }

    #[test]
    fn rejects_invalid_date_and_unknown_category() {
        let c = fresh();
        assert!(matches!(
            entry_get_or_create(&c, "2026-13-40", "life"),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            entry_get_or_create(&c, "2026-12-09", "ghost"),
            Err(AppError::NotFound { .. })
        ));
    }

    #[test]
    fn save_updates_revision_words_and_detects_conflict() {
        let c = fresh();
        let e = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        let input = SaveEntryInput {
            id: e.id.clone(),
            title: Some("散步".into()),
            body_json: "{\"type\":\"doc\"}".into(),
            plain_text: "今天讨论 sync 模块的同步机制".into(),
            expected_revision: Some(1),
        };
        let saved = save_entry(&c, &input).unwrap();
        assert_eq!(saved.revision, 2);
        assert_eq!(saved.word_count, 15); // 去空格字符数（今天讨论=4 sync=4 模块的同步机制=7）
                                          // 陈旧修订应冲突
        let stale = SaveEntryInput {
            expected_revision: Some(1),
            ..input.clone()
        };
        assert!(matches!(save_entry(&c, &stale), Err(AppError::Conflict(_))));
    }

    #[test]
    fn save_syncs_entry_media_from_body() {
        let c = fresh();
        let e = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        c.execute(
            "INSERT INTO media_assets(id,sha256,kind,path,created_at) VALUES('m1','aa','image','p',0)",
            [],
        )
        .unwrap();
        let body =
            "{\"type\":\"doc\",\"content\":[{\"type\":\"image\",\"attrs\":{\"mediaId\":\"m1\"}}]}";
        save_entry(
            &c,
            &SaveEntryInput {
                id: e.id.clone(),
                title: None,
                body_json: body.into(),
                plain_text: "图".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let n: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM entry_media WHERE entry_id=?1",
                params![e.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 1, "正文图片应写入 entry_media");
        // 移除图片节点 → 关联应被清除
        save_entry(
            &c,
            &SaveEntryInput {
                id: e.id.clone(),
                title: None,
                body_json: "{\"type\":\"doc\"}".into(),
                plain_text: "".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let n2: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM entry_media WHERE entry_id=?1",
                params![e.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n2, 0, "删除图片节点应清除关联");
    }

    #[test]
    fn search_snippet_escapes_html() {
        let c = fresh();
        let e = entry_get_or_create(&c, "2026-12-05", "life").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: e.id.clone(),
                title: None,
                body_json: "{}".into(),
                plain_text: "前<img src=x onerror=alert(1)>关键词后".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let hits = hits_of(&c, "关键词");
        let snip = &hits[0].snippet;
        assert!(snip.contains("<mark>关键词</mark>"), "{snip}");
        assert!(!snip.contains("<img"), "不得回显原始标签: {snip}");
        assert!(!snip.contains("<script"), "{snip}");
        // 用户内容里的 < > 必须被转义，唯一可信标签是我们插入的 <mark>。
        let without_mark = snip.replace("<mark>", "").replace("</mark>", "");
        assert!(
            !without_mark.contains('<') && !without_mark.contains('>'),
            "残留未转义尖括号: {snip}"
        );
    }

    #[test]
    fn fts_search_matches_multi_char_and_excludes_deleted() {
        let c = fresh();
        let e = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: e.id.clone(),
                title: None,
                body_json: "{}".into(),
                plain_text: "讨论 sync 模块的同步机制".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        // trigram 需要 >=3 字符（2 字中文检索的已知风险点，见实施计划 §6.2）
        let hits = hits_of(&c, "同步机");
        assert!(hits.iter().any(|h| h.entry_id == e.id));
        soft_delete(&c, &e.id).unwrap();
        assert!(hits_of(&c, "同步机").is_empty());
    }

    #[test]
    fn list_conflicts_and_draft_keys() {
        let c = fresh();
        let a = entry_get_or_create(&c, "2026-08-01", "life").unwrap();
        append_conflict_copy(&c, "2026-08-01", "life").unwrap();
        let conflicts = list_conflicts(&c).unwrap();
        assert_eq!(conflicts.len(), 1);
        assert!(conflicts[0].is_conflict);
        assert_ne!(conflicts[0].id, a.id);

        save_draft(&c, "2026-08-01:life", "{\"d\":1}", Some(1)).unwrap();
        save_draft(&c, "2026-08-02:work", "{\"d\":2}", Some(1)).unwrap();
        let keys = draft_keys(&c).unwrap();
        assert_eq!(keys.len(), 2);
        assert!(keys.iter().any(|k| k == "2026-08-01:life"));
    }

    #[test]
    fn soft_delete_all_moves_entries_and_memos_to_trash() {
        let c = fresh();
        for (d, cat) in [
            ("2026-07-01", "life"),
            ("2026-07-02", "work"),
            ("2026-07-03", "life"),
        ] {
            let e = entry_get_or_create(&c, d, cat).unwrap();
            save_entry(
                &c,
                &SaveEntryInput {
                    id: e.id,
                    title: None,
                    body_json: "{}".into(),
                    plain_text: "内容".into(),
                    expected_revision: None,
                },
            )
            .unwrap();
        }
        crate::db::memo::create_memo(&c, None).unwrap();
        crate::db::memo::create_memo(&c, Some("life")).unwrap();
        let moved = soft_delete_all(&c).unwrap();
        assert_eq!(moved, 5); // 3 篇日记 + 2 条备忘录
        assert_eq!(list_trash(&c).unwrap().len(), 3);
        assert_eq!(
            crate::db::memo::list_memos(&c, "trash", None, None)
                .unwrap()
                .len(),
            2
        );
        // 再清一次没有新增（幂等）
        assert_eq!(soft_delete_all(&c).unwrap(), 0);
    }

    #[test]
    fn soft_delete_trash_restore_with_conflict_copy() {
        let c = fresh();
        let a = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        soft_delete(&c, &a.id).unwrap();
        assert_eq!(list_trash(&c).unwrap().len(), 1);
        // 删除后新建同日同分类，恢复旧的应降级为冲突副本
        let _b = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        let restored = restore_entry(&c, &a.id).unwrap();
        assert!(restored.is_conflict);
        assert!(restored.deleted_at.is_none());
    }

    #[test]
    fn delete_category_migrates_and_conflicts() {
        let c = fresh();
        let custom = add_category(&c, "自定义", "var(--sj-cat-custom)", "bookmark").unwrap();
        let _e1 = entry_get_or_create(&c, "2026-12-01", &custom.key).unwrap();
        let _e2 = entry_get_or_create(&c, "2026-12-01", "life").unwrap(); // 目标同日冲突
        let moved = delete_category(&c, &custom.key, "life").unwrap();
        assert_eq!(moved, 1);
        // 源分类已删除
        assert!(!category_exists(&c, &custom.key).unwrap());
        // 迁移来的条目因冲突降级为副本，life 当日应有 1 正式 + 1 冲突
        let conflict_count: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM entries WHERE category_key='life' AND entry_date='2026-12-01' AND is_conflict=1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(conflict_count, 1);
        assert_eq!(list_entries_by_category(&c, "life").unwrap().len(), 1);
    }

    #[test]
    fn builtin_category_cannot_be_deleted() {
        let c = fresh();
        assert!(matches!(
            delete_category(&c, "life", "work"),
            Err(AppError::Conflict(_))
        ));
    }

    #[test]
    fn drafts_upsert_and_clear() {
        let c = fresh();
        save_draft(&c, "2026-12-09:life", "{\"draft\":1}", Some(3)).unwrap();
        let got = load_draft(&c, "2026-12-09:life").unwrap();
        assert_eq!(got.unwrap().0, "{\"draft\":1}");
        save_draft(&c, "2026-12-09:life", "{\"draft\":2}", Some(4)).unwrap();
        assert_eq!(
            load_draft(&c, "2026-12-09:life").unwrap().unwrap().0,
            "{\"draft\":2}"
        );
        clear_draft(&c, "2026-12-09:life").unwrap();
        assert!(load_draft(&c, "2026-12-09:life").unwrap().is_none());
    }

    // ---- M2 ----

    fn add_media(c: &Connection, entry_id: &str, kind: &str, sha: &str) {
        let mid = format!("media-{sha}");
        c.execute(
            "INSERT OR IGNORE INTO media_assets(id,sha256,kind,path,created_at) VALUES(?1,?2,?3,'p',0)",
            params![mid, sha, kind],
        )
        .unwrap();
        c.execute(
            "INSERT OR IGNORE INTO entry_media(entry_id,media_id) VALUES(?1,?2)",
            params![entry_id, mid],
        )
        .unwrap();
    }

    #[test]
    fn calendar_month_caps_dots_and_media() {
        let c = fresh();
        for cat in ["work", "life", "study", "mood", "travel"] {
            let e = entry_get_or_create(&c, "2026-12-09", cat).unwrap();
            save_entry(
                &c,
                &SaveEntryInput {
                    id: e.id,
                    title: None,
                    body_json: "{}".into(),
                    plain_text: "x".into(),
                    expected_revision: None,
                },
            )
            .unwrap();
        }
        // 给 work 当日条目挂一张图
        let w = entry_get_or_create(&c, "2026-12-09", "work").unwrap();
        add_media(&c, &w.id, "image", "sha1");

        let days = calendar_month(&c, 2026, 12).unwrap();
        assert_eq!(days.len(), 1);
        let day = &days[0];
        assert_eq!(day.dots.len(), 3); // 上限 3
        assert_eq!(day.extra, 2); // 5 类 → +2
        assert_eq!(day.category_keys.len(), 5); // 完整分类不截断
        assert!(day.has_media);
    }

    #[test]
    fn calendar_range_covers_days_with_cover_and_words() {
        let c = fresh();
        let a = entry_get_or_create(&c, "2026-12-10", "life").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: a.id.clone(),
                title: Some("标题A".into()),
                body_json: "{}".into(),
                plain_text: "今天去了公园".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        add_media(&c, &a.id, "image", "sha-img");
        let b = entry_get_or_create(&c, "2026-12-11", "work").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: b.id,
                title: None,
                body_json: "{}".into(),
                plain_text: "工作".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let days = calendar_range(&c, "2026-12-10", "2026-12-11").unwrap();
        assert_eq!(days.len(), 2);
        let d10 = days.iter().find(|d| d.date == "2026-12-10").unwrap();
        assert_eq!(d10.entries[0].cover_kind.as_deref(), Some("image"));
        assert_eq!(d10.entries[0].category_key, "life");
        assert_eq!(d10.entries[0].word_count, 6);
    }

    #[test]
    fn month_stats_counts_entries_and_words() {
        let c = fresh();
        let a = entry_get_or_create(&c, "2026-12-01", "life").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: a.id,
                title: None,
                body_json: "{}".into(),
                plain_text: "一二三四".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let b = entry_get_or_create(&c, "2026-12-02", "work").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: b.id,
                title: None,
                body_json: "{}".into(),
                plain_text: "五六".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let s = month_stats(&c, 2026, 12).unwrap();
        assert_eq!(s.entries_count, 2);
        assert_eq!(s.total_words, 6);
    }

    #[test]
    fn timeline_page_orders_and_picks_cover_priority() {
        let c = fresh();
        let d1 = entry_get_or_create(&c, "2026-12-01", "life").unwrap();
        let d2 = entry_get_or_create(&c, "2026-12-02", "work").unwrap();
        for (e, txt) in [(&d1, "一"), (&d2, "二")] {
            save_entry(
                &c,
                &SaveEntryInput {
                    id: e.id.clone(),
                    title: Some(format!("T{}", txt)),
                    body_json: "{}".into(),
                    plain_text: txt.to_string(),
                    expected_revision: None,
                },
            )
            .unwrap();
        }
        // d1 同时有视频与图片 → 封面应为 video
        add_media(&c, &d1.id, "image", "s-img");
        add_media(&c, &d1.id, "video", "s-vid");

        let all = timeline_page(&c, None, None, None, 50).unwrap();
        assert_eq!(all[0].entry_date, "2026-12-02"); // 倒序
        assert_eq!(all[1].cover_kind.as_deref(), Some("video"));
        assert_eq!(all[1].media_count, 2);
        // 复合游标分页：取一页后以 (date, created_at, id) 续翻，不漏 12-01。
        let p1 = timeline_page(&c, None, None, None, 1).unwrap();
        assert_eq!(p1.len(), 1);
        assert_eq!(p1[0].entry_date, "2026-12-02");
        let last = &p1[0];
        let p2 = timeline_page(
            &c,
            Some(&last.entry_date),
            Some(last.created_at),
            Some(&last.id),
            1,
        )
        .unwrap();
        assert_eq!(p2.len(), 1);
        assert_eq!(p2[0].entry_date, "2026-12-01");
        assert_eq!(p2[0].id, all[1].id); // 与全量第二项一致，证明游标未漏/未重
    }

    #[test]
    fn search_two_char_chinese_falls_back_to_like() {
        let c = fresh();
        let e = entry_get_or_create(&c, "2026-12-05", "life").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: e.id.clone(),
                title: None,
                body_json: "{}".into(),
                plain_text: "讨论同步机制与备份".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        // 两字中文：trigram 命中不了，应经 LIKE 回退命中
        let hits2 = hits_of(&c, "同步");
        assert!(hits2.iter().any(|h| h.entry_id == e.id));
        assert!(hits2[0].snippet.contains("<mark>同步</mark>"));
        // 三字：走 FTS 也应命中
        let hits3 = hits_of(&c, "同步机");
        assert!(hits3.iter().any(|h| h.entry_id == e.id));
        // 空查询返回空
        assert!(hits_of(&c, "   ").is_empty());
    }

    #[test]
    fn search_page_filters_and_pagination() {
        let c = fresh();
        // 三个条目：life 12-01(带图)、work 12-02、life 12-03
        let a = entry_get_or_create(&c, "2026-12-01", "life").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: a.id.clone(),
                title: None,
                body_json: "{}".into(),
                plain_text: "同步机制A".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        add_media(&c, &a.id, "image", "shaA");
        let b = entry_get_or_create(&c, "2026-12-02", "work").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: b.id.clone(),
                title: None,
                body_json: "{}".into(),
                plain_text: "同步机制B".into(),
                expected_revision: None,
            },
        )
        .unwrap();
        let d = entry_get_or_create(&c, "2026-12-03", "life").unwrap();
        save_entry(
            &c,
            &SaveEntryInput {
                id: d.id.clone(),
                title: None,
                body_json: "{}".into(),
                plain_text: "同步机制C".into(),
                expected_revision: None,
            },
        )
        .unwrap();

        let all = search_page(&c, "同步机制", &SearchFilter::default(), 0, 10).unwrap();
        assert_eq!(all.hits.len(), 3);
        assert!(!all.has_more);

        // 分类筛选 life → 2 条
        let f = SearchFilter {
            category: Some("life".into()),
            ..Default::default()
        };
        let only_life = search_page(&c, "同步机制", &f, 0, 10).unwrap();
        assert_eq!(only_life.hits.len(), 2);

        // 媒体筛选 any → 1 条（仅 a 有媒体）
        let fm = SearchFilter {
            media: Some("any".into()),
            ..Default::default()
        };
        assert_eq!(
            search_page(&c, "同步机制", &fm, 0, 10).unwrap().hits.len(),
            1
        );

        // 日期范围 12-02..12-03 → 2 条
        let fd = SearchFilter {
            date_from: Some("2026-12-02".into()),
            date_to: Some("2026-12-03".into()),
            ..Default::default()
        };
        assert_eq!(
            search_page(&c, "同步机制", &fd, 0, 10).unwrap().hits.len(),
            2
        );

        // 分页：limit 2 → 第一页 2 条 has_more，第二页 1 条
        let p0 = search_page(&c, "同步机制", &SearchFilter::default(), 0, 2).unwrap();
        assert_eq!(p0.hits.len(), 2);
        assert!(p0.has_more);
        let p1 = search_page(&c, "同步机制", &SearchFilter::default(), 2, 2).unwrap();
        assert_eq!(p1.hits.len(), 1);
        assert!(!p1.has_more);
    }

    #[test]
    fn today_category_counts_per_category() {
        let c = fresh();
        entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        entry_get_or_create(&c, "2026-12-09", "work").unwrap();
        append_conflict_copy(&c, "2026-12-09", "life").unwrap(); // 冲突副本不计入
        entry_get_or_create(&c, "2026-12-10", "life").unwrap(); // 非今日不计入
        let counts = today_category_counts(&c, "2026-12-09").unwrap();
        let find = |k: &str| counts.iter().find(|(key, _)| key == k).map(|(_, n)| *n);
        assert_eq!(find("life"), Some(1));
        assert_eq!(find("work"), Some(1));
        assert_eq!(find("study"), None);
    }

    #[test]
    fn get_entry_by_date_category_does_not_create() {
        let c = fresh();
        // 不存在时返回 None，且不产生任何行
        assert!(get_entry_by_date_category(&c, "2026-12-09", "work")
            .unwrap()
            .is_none());
        let n: i64 = c
            .query_row("SELECT COUNT(*) FROM entries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
        // 创建后可读到
        let e = entry_get_or_create(&c, "2026-12-09", "work").unwrap();
        let got = get_entry_by_date_category(&c, "2026-12-09", "work")
            .unwrap()
            .expect("should exist");
        assert_eq!(got.id, e.id);
    }

    #[test]
    fn append_conflict_copy_bypasses_unique() {
        let c = fresh();
        let a = entry_get_or_create(&c, "2026-12-09", "life").unwrap();
        let b = append_conflict_copy(&c, "2026-12-09", "life").unwrap();
        assert_ne!(a.id, b.id);
        assert!(b.is_conflict);
        // 再追加一篇也应成功（不受唯一索引约束）
        let _c2 = append_conflict_copy(&c, "2026-12-09", "life").unwrap();
    }

    #[test]
    fn perf_10k_calendar_and_timeline() {
        use std::time::Instant;
        let c = fresh();
        let t0 = Instant::now();
        for i in 0usize..10_000 {
            let day = format!("2026-{:02}-{:02}", (i % 12) + 1, (i % 28) + 1);
            let cat = ["work", "life", "study", "mood", "travel"][i % 5];
            let e = entry_get_or_create(&c, &day, cat).unwrap();
            save_entry(
                &c,
                &SaveEntryInput {
                    id: e.id,
                    title: Some(format!("Day{}", i)),
                    body_json: "{}".into(),
                    plain_text: format!("内容{}", i),
                    expected_revision: None,
                },
            )
            .unwrap();
        }
        let seed = t0.elapsed();
        let t1 = Instant::now();
        let days = calendar_month(&c, 2026, 6).unwrap();
        let cal_ms = t1.elapsed().as_millis();
        let t2 = Instant::now();
        let page = timeline_page(&c, None, None, None, 50).unwrap();
        let tl_ms = t2.elapsed().as_millis();
        // 合理数据规模下查询应远快于种子写入
        assert!(page.len() <= 50);
        assert!(!days.is_empty(), "该月应有聚合结果");
        eprintln!("perf: seed={seed:?} calendar={cal_ms}ms timeline={tl_ms}ms");
        assert!(cal_ms < 2000, "calendar_month 过慢: {cal_ms}ms");
        assert!(tl_ms < 2000, "timeline_page 过慢: {tl_ms}ms");
    }
}
