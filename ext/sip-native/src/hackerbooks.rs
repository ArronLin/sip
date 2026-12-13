/**
 * [INPUT]: pack-hackerbooks.py 生成的示例或完整只读快照与 flate2。
 * [OUTPUT]: 发现页按需解压书目与单本详情，推荐池复用热门榜，封面服务借用原始字节。
 * [POS]: Sip 的 Hacker Books 静态数据源。用户清单仍由 book_discovery 写入 SQLite。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use anyhow::{Result, anyhow};
use flate2::read::GzDecoder;
use once_cell::sync::Lazy;
use serde_json::Value;
use std::collections::HashMap;

static DATA: &[u8] = include_bytes!("../assets/hackerbooks.bin");
type Index = HashMap<String, (usize, usize)>;

static INDEX: Lazy<Result<Index>> = Lazy::new(|| {
    let (body, footer) = DATA
        .split_last_chunk::<4>()
        .ok_or_else(|| anyhow!("缺少书目索引"))?;
    let len = u32::from_le_bytes(*footer) as usize;
    let pos = body
        .len()
        .checked_sub(len)
        .ok_or_else(|| anyhow!("书目索引越界"))?;
    Ok(serde_json::from_reader(GzDecoder::new(&body[pos..]))?)
});

fn entry(key: &str) -> Result<&'static [u8]> {
    let index = INDEX
        .as_ref()
        .map_err(|e| anyhow!("无法读取书目索引：{e}"))?;
    let &(start, len) = index.get(key).ok_or_else(|| anyhow!("找不到书目：{key}"))?;
    DATA.get(start..start.saturating_add(len))
        .ok_or_else(|| anyhow!("书目偏移越界"))
}

pub fn cover(id: u64) -> Option<&'static [u8]> {
    entry(&format!("cover/{id}")).ok()
}

pub fn fetch(kind: &str, book_id: Option<&str>) -> Result<Value> {
    let key = match kind {
        "books" | "books-top" | "topics" | "paths" | "co-index" => kind,
        "detail" => book_id
            .filter(|s| s.starts_with("OL") && s.ends_with('W'))
            .ok_or_else(|| anyhow!("无效的 Hacker Books 书目 ID"))?,
        _ => return Err(anyhow!("不支持的 Hacker Books 数据类型：{kind}")),
    };
    Ok(serde_json::from_reader(GzDecoder::new(entry(key)?))?)
}

pub fn top() -> &'static [Value] {
    static TOP: Lazy<Result<Value>> = Lazy::new(|| fetch("books-top", None));
    TOP.as_ref()
        .ok()
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_catalog_is_complete() -> Result<()> {
        let books = fetch("books", None)?;
        let items = books.as_array().unwrap();
        if INDEX.as_ref().unwrap().contains_key("sample") {
            assert_eq!(items.len(), 6);
            assert!(items.iter().all(|book| book.get("c").is_none()));
        } else {
            assert_eq!(items.len(), 15362);
        }
        assert!(!top().is_empty());
        assert!(!fetch("topics", None)?.as_array().unwrap().is_empty());
        assert!(fetch("detail", Some("OL../W")).is_err());
        assert!(fetch("cover/136600", None).is_err());
        for book in items.iter().chain(top()) {
            let id = book["id"].as_str().unwrap();
            let detail = fetch("detail", Some(id))?;
            assert_eq!(detail["id"], id);
            if let Some(c) = book["c"].as_u64().filter(|c| *c > 0) {
                assert_eq!(cover(c).and_then(|b| b.get(8..12)), Some(&b"WEBP"[..]));
            }
        }
        Ok(())
    }
}
