//! 备忘录数据层（移植自 qingji-desktop，舍弃钉屏/浮窗/停靠/提醒通知/计时器）。
//! 正文复用日记 ProseMirror 文档 JSON；子任务以 tasks_json 数组保存；图片经 media_assets + memo_media 关联。

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use crate::error::AppError;
use crate::time;

use super::models::{Memo, MemoCategory, SaveMemoInput};

fn db_err(e: rusqlite::Error) -> AppError {
    AppError::Internal(format!("db: {e}"))
}

fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn row_to_memo(r: &rusqlite::Row) -> rusqlite::Result<Memo> {
    Ok(Memo {
        id: r.get(0)?,
        title: r.get(1)?,
        body_json: r.get(2)?,
        plain_text: r.get(3)?,
        category_key: r.get(4)?,
        tasks_json: r.get(5)?,
        fav: r.get::<_, i64>(6)? != 0,
        pin: r.get::<_, i64>(7)? != 0,
        freq: r.get(8)?,
        fdays: r.get(9)?,
        fmdates: r.get(10)?,
        ftime: r.get(11)?,
        deadline: r.get(12)?,
        done: r.get::<_, i64>(13)? != 0,
        done_at: r.get(14)?,
        revision: r.get(15)?,
        deleted_at: r.get(16)?,
        created_at: r.get(17)?,
        updated_at: r.get(18)?,
        remind: r.get::<_, i64>(19)? != 0,
    })
}

const MEMO_COLS: &str = "id,title,body_json,plain_text,category_key,tasks_json,fav,pin,freq,fdays,fmdates,ftime,deadline,done,done_at,revision,deleted_at,created_at,updated_at,remind";

/// 从 ProseMirror 文档 JSON 中递归收集媒体节点引用的 mediaId。
pub fn extract_media_ids(body_json: &str) -> Vec<String> {
    fn walk(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::Object(map) => {
                if let Some(ty) = map.get("type").and_then(|t| t.as_str()) {
                    if matches!(ty, "image" | "audio" | "video") {
                        if let Some(mid) = map
                            .get("attrs")
                            .and_then(|a| a.get("mediaId"))
                            .and_then(|m| m.as_str())
                        {
                            if !mid.is_empty() {
                                out.push(mid.to_string());
                            }
                        }
                    }
                }
                for vv in map.values() {
                    walk(vv, out);
                }
            }
            Value::Array(arr) => arr.iter().for_each(|x| walk(x, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    if let Ok(v) = serde_json::from_str::<Value>(body_json) {
        walk(&v, &mut out);
    }
    out.sort();
    out.dedup();
    out
}

fn reindex_fts(tx: &Connection, memo_id: &str, plain: &str) -> Result<(), AppError> {
    tx.execute("DELETE FROM memos_fts WHERE memo_id=?1", params![memo_id])
        .map_err(db_err)?;
    tx.execute(
        "INSERT INTO memos_fts(memo_id, plain_text) VALUES (?1,?2)",
        params![memo_id, plain],
    )
    .map_err(db_err)?;
    Ok(())
}

// ---------- 分类 ----------

pub fn list_categories(conn: &Connection) -> Result<Vec<MemoCategory>, AppError> {
    let mut s = conn
        .prepare("SELECT key,label,color,sort_order,hidden FROM memo_categories ORDER BY sort_order")
        .map_err(db_err)?;
    let rows = s
        .query_map([], |r| {
            Ok(MemoCategory {
                key: r.get(0)?,
                label: r.get(1)?,
                color: r.get(2)?,
                sort_order: r.get(3)?,
                hidden: r.get::<_, i64>(4)? != 0,
            })
        })
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

pub fn add_category(conn: &Connection, label: &str, color: &str) -> Result<MemoCategory, AppError> {
    let label = label.trim();
    if label.is_empty() {
        return Err(AppError::ValidationMsg("分类名不能为空".into()));
    }
    let key = new_id();
    let now = time::now_ms();
    let max: i64 = conn
        .query_row("SELECT COALESCE(MAX(sort_order),0) FROM memo_categories", [], |r| r.get(0))
        .unwrap_or(0);
    conn.execute(
        "INSERT INTO memo_categories(key,label,color,sort_order,created_at) VALUES (?1,?2,?3,?4,?5)",
        params![key, label, color, max + 1, now],
    )
    .map_err(db_err)?;
    Ok(MemoCategory {
        key,
        label: label.to_string(),
        color: color.to_string(),
        sort_order: max + 1,
        hidden: false,
    })
}

/// 隐藏 / 显示备忘录分类（仅影响展示，不删除便签）。
pub fn set_category_hidden(conn: &Connection, key: &str, hidden: bool) -> Result<(), AppError> {
    let changed = conn
        .execute(
            "UPDATE memo_categories SET hidden=?1 WHERE key=?2",
            params![if hidden { 1 } else { 0 }, key],
        )
        .map_err(db_err)?;
    if changed == 0 {
        return Err(AppError::NotFound { what: "memo category" });
    }
    Ok(())
}

/// 重命名 / 改色一个备忘录分类。
pub fn rename_category(conn: &Connection, key: &str, label: &str, color: &str) -> Result<(), AppError> {
    let label = label.trim();
    if label.is_empty() {
        return Err(AppError::ValidationMsg("分类名不能为空".into()));
    }
    conn.execute(
        "UPDATE memo_categories SET label=?2, color=?3 WHERE key=?1",
        params![key, label, color],
    )
    .map_err(db_err)?;
    Ok(())
}

/// 删除分类：该分类下便签改为「未分类」（category_key=NULL）。
pub fn delete_category(conn: &Connection, key: &str) -> Result<(), AppError> {
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute(
        "UPDATE memos SET category_key=NULL WHERE category_key=?1",
        params![key],
    )
    .map_err(db_err)?;
    tx.execute("DELETE FROM memo_categories WHERE key=?1", params![key])
        .map_err(db_err)?;
    tx.commit().map_err(db_err)
}

// ---------- 便签 CRUD ----------

/// 列出便签。view: all|fav|recurring|trash（默认 all）。可选分类 / 关键词过滤。
pub fn list_memos(
    conn: &Connection,
    view: &str,
    category: Option<&str>,
    query: Option<&str>,
) -> Result<Vec<Memo>, AppError> {
    let mut sql = format!("SELECT {MEMO_COLS} FROM memos WHERE 1=1");
    let mut args: Vec<String> = Vec::new();
    match view {
        "fav" => sql.push_str(" AND fav=1 AND deleted_at IS NULL"),
        "recurring" => sql.push_str(" AND freq!='none' AND deleted_at IS NULL"),
        "trash" => sql.push_str(" AND deleted_at IS NOT NULL"),
        _ => sql.push_str(" AND deleted_at IS NULL"),
    }
    if let Some(c) = category {
        sql.push_str(" AND category_key=?");
        args.push(c.to_string());
    }
    if let Some(q) = query {
        let q = q.trim();
        if !q.is_empty() {
            sql.push_str(" AND (plain_text LIKE ? OR IFNULL(title,'') LIKE ?)");
            let like = format!("%{q}%");
            args.push(like.clone());
            args.push(like);
        }
    }
    sql.push_str(" ORDER BY pin DESC, updated_at DESC");
    let mut s = conn.prepare(&sql).map_err(db_err)?;
    let rows = s
        .query_map(rusqlite::params_from_iter(args.iter()), row_to_memo)
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

pub fn get_memo(conn: &Connection, id: &str) -> Result<Option<Memo>, AppError> {
    let sql = format!("SELECT {MEMO_COLS} FROM memos WHERE id=?1");
    let mut s = conn.prepare(&sql).map_err(db_err)?;
    s.query_row(params![id], row_to_memo)
        .optional()
        .map_err(db_err)
}

/// 新建空白便签（不落内容，仅建行），返回完整 Memo。
pub fn create_memo(conn: &Connection, category: Option<&str>) -> Result<Memo, AppError> {
    let now = time::now_ms();
    let id = new_id();
    conn.execute(
        "INSERT INTO memos(id,title,body_json,plain_text,category_key,tasks_json,fav,pin,freq,done,revision,created_at,updated_at)
         VALUES (?1,NULL,'{}','',?2,'[]',0,0,'none',0,1,?3,?3)",
        params![id, category, now],
    )
    .map_err(db_err)?;
    get_memo(conn, &id)?.ok_or(AppError::NotFound { what: "memo" })
}

/// 保存便签（新建或更新）。更新走乐观并发：expected_revision 与库中不符则 CONFLICT。
pub fn save_memo(conn: &Connection, input: &SaveMemoInput) -> Result<Memo, AppError> {
    let now = time::now_ms();
    let tx = conn.unchecked_transaction().map_err(db_err)?;

    let id = match input.id.as_deref() {
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO memos(id,title,body_json,plain_text,category_key,tasks_json,fav,pin,freq,fdays,fmdates,ftime,deadline,done,done_at,revision,created_at,updated_at,remind)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,NULL,1,?15,?15,?16)",
                params![
                    id,
                    input.title,
                    input.body_json,
                    input.plain_text,
                    input.category_key,
                    input.tasks_json.clone().unwrap_or_else(|| "[]".into()),
                    input.fav.unwrap_or(false) as i64,
                    input.pin.unwrap_or(false) as i64,
                    input.freq.clone().unwrap_or_else(|| "none".into()),
                    input.fdays,
                    input.fmdates,
                    input.ftime,
                    input.deadline,
                    input.done.unwrap_or(false) as i64,
                    now,
                    input.remind.unwrap_or(true) as i64
                ],
            )
            .map_err(db_err)?;
            id
        }
        Some(id) => {
            let cur: Option<(i64,)> = tx
                .query_row("SELECT revision FROM memos WHERE id=?1", params![id], |r| Ok((r.get(0)?,)))
                .optional()
                .map_err(db_err)?;
            let (cur_rev,) = cur.ok_or(AppError::NotFound { what: "memo" })?;
            if let Some(exp) = input.expected_revision {
                if exp != cur_rev {
                    return Err(AppError::Conflict("便签已在别处修改，请刷新后重试"));
                }
            }
            tx.execute(
                "UPDATE memos SET title=?2,body_json=?3,plain_text=?4,category_key=?5,tasks_json=COALESCE(?6,tasks_json),fav=?7,pin=?8,freq=?9,fdays=?10,fmdates=?11,ftime=?12,deadline=?13,done=?14,remind=?15,revision=revision+1,updated_at=?16 WHERE id=?1",
                params![
                    id,
                    input.title,
                    input.body_json,
                    input.plain_text,
                    input.category_key,
                    input.tasks_json,
                    input.fav.unwrap_or(false) as i64,
                    input.pin.unwrap_or(false) as i64,
                    input.freq.clone().unwrap_or_else(|| "none".into()),
                    input.fdays,
                    input.fmdates,
                    input.ftime,
                    input.deadline,
                    input.done.unwrap_or(false) as i64,
                    input.remind.unwrap_or(true) as i64,
                    now
                ],
            )
            .map_err(db_err)?;
            id.to_string()
        }
    };

    // 完成时间戳维护
    if let Some(true) = input.done {
        tx.execute(
            "UPDATE memos SET done_at=?2 WHERE id=?1 AND done_at IS NULL",
            params![id, now],
        )
        .map_err(db_err)?;
    } else if let Some(false) = input.done {
        tx.execute("UPDATE memos SET done_at=NULL WHERE id=?1", params![id])
            .map_err(db_err)?;
    }

    // FTS：未删除才索引
    let deleted: Option<i64> = tx
        .query_row("SELECT deleted_at FROM memos WHERE id=?1", params![id], |r| r.get(0))
        .map_err(db_err)?;
    if deleted.is_none() {
        reindex_fts(&tx, &id, &input.plain_text)?;
    }

    // 媒体关联：按文档内 mediaId 重建 memo_media。
    let ids = extract_media_ids(&input.body_json);
    tx.execute("DELETE FROM memo_media WHERE memo_id=?1", params![id])
        .map_err(db_err)?;
    for mid in ids {
        let exists: Option<i64> = tx
            .query_row("SELECT 1 FROM media_assets WHERE id=?1", params![mid], |r| r.get::<_, i64>(0))
            .optional()
            .map_err(db_err)?;
        if exists.is_some() {
            tx.execute(
                "INSERT OR IGNORE INTO memo_media(memo_id,media_id) VALUES (?1,?2)",
                params![id, mid],
            )
            .map_err(db_err)?;
        }
    }

    tx.commit().map_err(db_err)?;
    get_memo(conn, &id)?.ok_or(AppError::NotFound { what: "memo" })
}

/// 切换收藏。
pub fn set_fav(conn: &Connection, id: &str, fav: bool) -> Result<(), AppError> {
    conn.execute(
        "UPDATE memos SET fav=?2, updated_at=?3 WHERE id=?1",
        params![id, fav as i64, time::now_ms()],
    )
    .map_err(db_err)?;
    Ok(())
}

/// 切换置顶。
pub fn set_pin(conn: &Connection, id: &str, pin: bool) -> Result<(), AppError> {
    conn.execute(
        "UPDATE memos SET pin=?2, updated_at=?3 WHERE id=?1",
        params![id, pin as i64, time::now_ms()],
    )
    .map_err(db_err)?;
    Ok(())
}

// ---------- 完成切换 ----------

/// 勾选/取消完成（纯切换，与原软件 toggleDone 一致）。
/// 周期便签的「下次自动恢复未完成」由前端按 effectiveDone 在渲染时计算，不改写 deadline。
pub fn set_done(conn: &Connection, id: &str, want_done: bool) -> Result<Memo, AppError> {
    let now = time::now_ms();
    let (done, done_at): (i64, Option<i64>) = if want_done { (1, Some(now)) } else { (0, None) };
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute(
        "UPDATE memos SET done=?2, done_at=?3, revision=revision+1, updated_at=?4 WHERE id=?1",
        params![id, done, done_at, now],
    )
    .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    get_memo(conn, id)?.ok_or(AppError::NotFound { what: "memo" })
}

/// 软删除（进回收站），并从 FTS 移除。
pub fn soft_delete(conn: &Connection, id: &str) -> Result<(), AppError> {
    let now = time::now_ms();
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute(
        "UPDATE memos SET deleted_at=?2, updated_at=?2 WHERE id=?1",
        params![id, now],
    )
    .map_err(db_err)?;
    tx.execute("DELETE FROM memos_fts WHERE memo_id=?1", params![id])
        .map_err(db_err)?;
    tx.commit().map_err(db_err)
}

/// 从回收站恢复。
pub fn restore(conn: &Connection, id: &str) -> Result<(), AppError> {
    let now = time::now_ms();
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute(
        "UPDATE memos SET deleted_at=NULL, updated_at=?2 WHERE id=?1",
        params![id, now],
    )
    .map_err(db_err)?;
    let plain: String = tx
        .query_row("SELECT plain_text FROM memos WHERE id=?1", params![id], |r| r.get(0))
        .map_err(db_err)?;
    reindex_fts(&tx, id, &plain)?;
    tx.commit().map_err(db_err)
}

/// 彻底删除（物理删行 + 关联 + FTS）。媒体文件交由 GC 撤销窗口。
pub fn purge(conn: &Connection, id: &str) -> Result<(), AppError> {
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute("DELETE FROM memo_media WHERE memo_id=?1", params![id])
        .map_err(db_err)?;
    tx.execute("DELETE FROM memos_fts WHERE memo_id=?1", params![id])
        .map_err(db_err)?;
    tx.execute("DELETE FROM memos WHERE id=?1", params![id])
        .map_err(db_err)?;
    tx.commit().map_err(db_err)
}

/// 关键词搜索（trigram 对 ≥3 字符命中，<3 用 LIKE 回退），返回便签。
pub fn search_memos(conn: &Connection, query: &str, limit: i64) -> Result<Vec<Memo>, AppError> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    // 便签数量有限，统一用 LIKE 回退（含两字中文），避免 trigram 对短串的边界。
    let sql = format!("SELECT {MEMO_COLS} FROM memos WHERE deleted_at IS NULL AND (plain_text LIKE ?1 OR IFNULL(title,'') LIKE ?1) ORDER BY updated_at DESC LIMIT ?2");
    let like = format!("%{q}%");
    let mut s = conn.prepare(&sql).map_err(db_err)?;
    let rows = s
        .query_map(params![like, limit], row_to_memo)
        .map_err(db_err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn setup() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        super::super::migrations::migrate(&conn).unwrap();
        conn
    }

    #[test]
    fn create_save_update_with_revision_conflict() {
        let conn = setup();
        let m = create_memo(&conn, Some("c1")).unwrap();
        assert_eq!(m.revision, 1);
        let saved = save_memo(
            &conn,
            &SaveMemoInput {
                id: Some(m.id.clone()),
                title: Some("标题".into()),
                body_json: "{\"type\":\"doc\"}".into(),
                plain_text: "今天去了公园".into(),
                category_key: Some("c1".into()),
                tasks_json: None,
                fav: None,
                pin: None,
                freq: None,
                fdays: None,
                fmdates: None,
                ftime: None,
                remind: None,
                deadline: None,
                done: None,
                expected_revision: Some(1),
            },
        )
        .unwrap();
        assert_eq!(saved.revision, 2);
        assert_eq!(saved.title.as_deref(), Some("标题"));
        // 过期修订 → 冲突
        let err = save_memo(
            &conn,
            &SaveMemoInput {
                id: Some(m.id.clone()),
                title: None,
                body_json: "{}".into(),
                plain_text: "".into(),
                category_key: None,
                tasks_json: None,
                fav: None,
                pin: None,
                freq: None,
                fdays: None,
                fmdates: None,
                ftime: None,
                remind: None,
                deadline: None,
                done: None,
                expected_revision: Some(1),
            },
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict(_)));
    }

    #[test]
    fn new_memo_without_id_is_created() {
        let conn = setup();
        let m = save_memo(
            &conn,
            &SaveMemoInput {
                id: None,
                title: Some("随手记".into()),
                body_json: "{}".into(),
                plain_text: "买牛奶".into(),
                category_key: None,
                tasks_json: Some("[{\"id\":\"t1\",\"text\":\"买牛奶\",\"done\":false}]".into()),
                fav: Some(true),
                pin: None,
                freq: None,
                fdays: None,
                fmdates: None,
                ftime: None,
                remind: None,
                deadline: None,
                done: None,
                expected_revision: None,
            },
        )
        .unwrap();
        assert_eq!(m.fav, true);
        assert!(m.tasks_json.contains("买牛奶"));
    }

    #[test]
    fn views_and_soft_delete_flow() {
        let conn = setup();
        let a = create_memo(&conn, None).unwrap();
        save_memo(
            &conn,
            &SaveMemoInput {
                id: Some(a.id.clone()),
                title: None,
                body_json: "{}".into(),
                plain_text: "每天喝水".into(),
                category_key: None,
                tasks_json: None,
                fav: Some(true),
                pin: None,
                freq: Some("daily".into()),
                fdays: None,
                fmdates: None,
                ftime: None,
                remind: None,
                deadline: None,
                done: None,
                expected_revision: None,
            },
        )
        .unwrap();
        assert_eq!(list_memos(&conn, "fav", None, None).unwrap().len(), 1);
        assert_eq!(list_memos(&conn, "recurring", None, None).unwrap().len(), 1);
        assert_eq!(list_memos(&conn, "all", None, None).unwrap().len(), 1);
        // 软删 → 回收站可见、全部不可见
        soft_delete(&conn, &a.id).unwrap();
        assert_eq!(list_memos(&conn, "all", None, None).unwrap().len(), 0);
        assert_eq!(list_memos(&conn, "trash", None, None).unwrap().len(), 1);
        // 恢复
        restore(&conn, &a.id).unwrap();
        assert_eq!(list_memos(&conn, "all", None, None).unwrap().len(), 1);
        // 彻底删除
        soft_delete(&conn, &a.id).unwrap();
        purge(&conn, &a.id).unwrap();
        assert_eq!(list_memos(&conn, "trash", None, None).unwrap().len(), 0);
    }

    #[test]
    fn category_delete_unassigns_memos() {
        let conn = setup();
        let c = add_category(&conn, "灵感", "var(--sj-cat-study)").unwrap();
        let m = create_memo(&conn, Some(&c.key)).unwrap();
        delete_category(&conn, &c.key).unwrap();
        let got = get_memo(&conn, &m.id).unwrap().unwrap();
        assert!(got.category_key.is_none());
    }

    #[test]
    fn extract_media_ids_from_doc() {
        let json = "{\"type\":\"doc\",\"content\":[{\"type\":\"image\",\"attrs\":{\"mediaId\":\"m1\"}},{\"type\":\"paragraph\",\"content\":[{\"type\":\"video\",\"attrs\":{\"mediaId\":\"m2\"}}]},{\"type\":\"image\",\"attrs\":{\"mediaId\":\"m1\"}}]}";
        let ids = extract_media_ids(json);
        assert_eq!(ids, vec!["m1".to_string(), "m2".to_string()]);
    }

    #[test]
    fn search_two_char_fallback() {
        let conn = setup();
        let a = create_memo(&conn, None).unwrap();
        save_memo(
            &conn,
            &SaveMemoInput {
                id: Some(a.id),
                title: Some("会议".into()),
                body_json: "{}".into(),
                plain_text: "项目同步会议纪要".into(),
                category_key: None,
                tasks_json: None,
                fav: None,
                pin: None,
                freq: None,
                fdays: None,
                fmdates: None,
                ftime: None,
                remind: None,
                deadline: None,
                done: None,
                expected_revision: None,
            },
        )
        .unwrap();
        // 两字中文 → LIKE 命中
        assert_eq!(search_memos(&conn, "同步", 50).unwrap().len(), 1);
        assert_eq!(search_memos(&conn, "不存在词", 50).unwrap().len(), 0);
    }

    #[test]
    fn set_done_is_pure_toggle() {
        let conn = setup();
        let a = create_memo(&conn, None).unwrap();
        let base = 1_700_000_000_000i64;
        save_memo(
            &conn,
            &SaveMemoInput {
                id: Some(a.id.clone()),
                title: Some("喝水".into()),
                body_json: "{}".into(),
                plain_text: "每天喝水".into(),
                category_key: None,
                tasks_json: None,
                fav: None,
                pin: None,
                freq: Some("daily".into()),
                fdays: None,
                fmdates: None,
                ftime: None,
                remind: None,
                deadline: Some(base),
                done: None,
                expected_revision: None,
            },
        )
        .unwrap();
        // 勾选：done=true，deadline 不被改写（顺延由前端 effectiveDone 计算）
        let done = set_done(&conn, &a.id, true).unwrap();
        assert!(done.done);
        assert_eq!(done.deadline, Some(base));
        assert!(done.done_at.is_some());
        // 取消：done=false，done_at 清空
        let undone = set_done(&conn, &a.id, false).unwrap();
        assert!(!undone.done);
        assert!(undone.done_at.is_none());
        assert_eq!(undone.deadline, Some(base));
    }
}
