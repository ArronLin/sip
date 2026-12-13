/**
 * [INPUT]: Sip 本地 SQLite 和书架书号。
 * [OUTPUT]: set 写入单书策略，list 返回例外，blocked 保护同步写入。
 * [POS]: 隐藏同时暂停同步。恢复只移除本地策略，不改云端和历史笔记。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::state::SipState;
use anyhow::{Result, ensure};
use rusqlite::{Connection, params};
use serde_json::Value;
use std::collections::HashMap;

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS weread_policy(book_id TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('paused','hidden')));")?;
    Ok(())
}
pub fn blocked(db: &Connection, id: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM weread_policy WHERE book_id=?1)",
        [id],
        |r| r.get(0),
    )?)
}
pub fn list(db: &Connection) -> Result<HashMap<String, String>> {
    let mut q = db.prepare("SELECT book_id,mode FROM weread_policy")?;
    Ok(q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}
fn update(db: &Connection, id: &str, mode: &str) -> Result<()> {
    ensure!(
        !id.is_empty() && matches!(mode, "active" | "paused" | "hidden"),
        "无效的同步选项"
    );
    if mode == "active" {
        db.execute("DELETE FROM weread_policy WHERE book_id=?1", [id])?;
    } else {
        db.execute(
            "INSERT OR REPLACE INTO weread_policy(book_id,mode) VALUES(?1,?2)",
            params![id, mode],
        )?;
    }
    Ok(())
}
pub fn set(state: &SipState, p: &Value) -> Result<Value> {
    crate::weread_sync::ensure_weread_tables(state)?;
    let db = state.rss_db.lock();
    update(
        db.conn(),
        p["bookId"].as_str().unwrap_or(""),
        p["mode"].as_str().unwrap_or(""),
    )?;
    Ok(serde_json::json!({"bookModes":list(db.conn())?}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pause_hide_restore() {
        let db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        for mode in ["paused", "hidden"] {
            update(&db, "a", mode).unwrap();
            init(&db).unwrap();
            assert!(blocked(&db, "a").unwrap());
            assert!(!blocked(&db, "b").unwrap());
            assert_eq!(list(&db).unwrap()["a"], mode);
        }
        update(&db, "a", "active").unwrap();
        assert!(!blocked(&db, "a").unwrap());
        assert!(update(&db, "a", "delete").is_err());
    }
}
