/**
 * [INPUT]: pack-hackerbooks.py 生成的精简/示例目录快照、flate2 与 SipState。
 * [OUTPUT]: 发现页秒级离线读取全量书目与榜单；单本详情与封面首次浏览按需拉取并永久缓存本地磁盘。
 * [POS]: Sip 的 Hacker Books 分层静态+按需数据源。用户清单仍由 book_discovery 写入 SQLite。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::state::SipState;
use anyhow::{Result, anyhow};
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use once_cell::sync::Lazy;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::sync::Semaphore;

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

static COVER_SEM: Lazy<Semaphore> = Lazy::new(|| Semaphore::new(8));

fn valid_work_id(id: &str) -> Option<&str> {
    let trimmed = id.trim();
    if trimmed.starts_with("OL")
        && trimmed.ends_with('W')
        && trimmed.len() >= 4
        && trimmed.len() <= 32
        && trimmed.chars().all(|c| c.is_ascii_alphanumeric())
    {
        Some(trimmed)
    } else {
        None
    }
}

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
            .and_then(valid_work_id)
            .ok_or_else(|| anyhow!("无效的 Hacker Books 书目 ID"))?,
        _ => return Err(anyhow!("不支持的 Hacker Books 数据类型：{kind}")),
    };
    Ok(serde_json::from_reader(GzDecoder::new(entry(key)?))?)
}

fn atomic_write_bytes(dest: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = dest.with_extension(format!(
        "tmp.{}.{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    ));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, dest)?;
    Ok(())
}

fn detail_cache_path(data_dir: &Path, work_id: &str) -> PathBuf {
    data_dir
        .join("cache")
        .join("hackerbooks")
        .join("detail")
        .join(format!("{work_id}.json.gz"))
}

fn normalize_detail(work_id: &str, src: &Value) -> Value {
    let desc = src
        .get("dz")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .or_else(|| src.get("desc").and_then(Value::as_str))
        .unwrap_or("");
    let why = src
        .get("why")
        .and_then(|w| w.get("why"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let comments: Vec<Value> = src
        .get("comments")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .take(3)
                .map(|c| {
                    let text = c
                        .get("zh")
                        .and_then(Value::as_str)
                        .filter(|s| !s.trim().is_empty())
                        .or_else(|| c.get("x").and_then(Value::as_str))
                        .unwrap_or("");
                    json!({
                        "id": c.get("id").cloned().unwrap_or(Value::Null),
                        "by": c.get("by").cloned().unwrap_or(Value::Null),
                        "sv": c.get("sv").cloned().unwrap_or(Value::Null),
                        "x": text,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    json!({
        "id": work_id,
        "desc": desc,
        "why": { "why": why },
        "comments": comments,
    })
}

pub async fn fetch_detail(state: &SipState, book_id: Option<&str>) -> Result<Value> {
    let work_id = book_id
        .and_then(valid_work_id)
        .ok_or_else(|| anyhow!("无效的 Hacker Books 书目 ID"))?
        .to_string();

    if let Ok(embedded) = fetch("detail", Some(&work_id)) {
        return Ok(embedded);
    }

    let cache_path = detail_cache_path(&state.data_dir, &work_id);
    if let Ok(gz_bytes) = tokio::fs::read(&cache_path).await {
        if let Ok(val) = serde_json::from_reader::<_, Value>(GzDecoder::new(gz_bytes.as_slice())) {
            return Ok(val);
        }
    }

    let primary_url = format!("https://hackerbooks.qiaomu.ai/data/book/{work_id}.json");
    let mut normalized: Option<Value> = None;
    if let Ok(resp) = state
        .http()
        .get(&primary_url)
        .timeout(Duration::from_secs(10))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(raw_json) = resp.json::<Value>().await {
                normalized = Some(normalize_detail(&work_id, &raw_json));
            }
        }
    }

    if normalized.is_none() {
        let ol_url = format!("https://openlibrary.org/works/{work_id}.json");
        if let Ok(resp) = state
            .http()
            .get(&ol_url)
            .timeout(Duration::from_secs(8))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(ol) = resp.json::<Value>().await {
                    let desc = ol
                        .get("description")
                        .and_then(|d| {
                            d.as_str()
                                .or_else(|| d.get("value").and_then(Value::as_str))
                        })
                        .unwrap_or("");
                    if !desc.trim().is_empty() {
                        normalized = Some(json!({
                            "id": work_id,
                            "desc": desc,
                            "why": { "why": [] },
                            "comments": [],
                        }));
                    }
                }
            }
        }
    }

    if let Some(val) = normalized {
        if let Ok(raw) = serde_json::to_vec(&val) {
            let mut enc = GzEncoder::new(Vec::new(), Compression::default());
            if enc.write_all(&raw).is_ok() {
                if let Ok(gz) = enc.finish() {
                    let path_clone = cache_path.clone();
                    let _ = tokio::task::spawn_blocking(move || atomic_write_bytes(&path_clone, &gz)).await;
                }
            }
        }
        return Ok(val);
    }

    Ok(json!({
        "id": work_id,
        "desc": "",
        "why": { "why": [] },
        "comments": [],
    }))
}

fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 3 && &bytes[0..3] == b"\xFF\xD8\xFF" {
        Some("image/jpeg")
    } else if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        Some("image/png")
    } else {
        None
    }
}

pub async fn fetch_cover(
    data_dir: &Path,
    http: &reqwest::Client,
    id: u64,
) -> Option<(Vec<u8>, &'static str)> {
    if id == 0 {
        return None;
    }
    if let Some(embedded) = cover(id) {
        let mime = detect_image_mime(embedded).unwrap_or("image/webp");
        return Some((embedded.to_vec(), mime));
    }

    let covers_dir = data_dir.join("cache").join("hackerbooks").join("covers");
    for (ext, mime) in [("webp", "image/webp"), ("jpg", "image/jpeg"), ("png", "image/png")] {
        let path = covers_dir.join(format!("{id}.{ext}"));
        if let Ok(bytes) = tokio::fs::read(&path).await {
            if detect_image_mime(&bytes).is_some() {
                return Some((bytes, mime));
            }
        }
    }

    let _permit = COVER_SEM.acquire().await.ok()?;
    for (ext, mime) in [("webp", "image/webp"), ("jpg", "image/jpeg"), ("png", "image/png")] {
        let path = covers_dir.join(format!("{id}.{ext}"));
        if let Ok(bytes) = tokio::fs::read(&path).await {
            if detect_image_mime(&bytes).is_some() {
                return Some((bytes, mime));
            }
        }
    }

    let candidates = [
        format!("https://hackerbooks.qiaomu.ai/covers/{id}.webp"),
        format!("https://covers.openlibrary.org/b/id/{id}-M.jpg"),
    ];
    for url in candidates {
        let Ok(resp) = http.get(&url).timeout(Duration::from_secs(10)).send().await else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(bytes) = resp.bytes().await else {
            continue;
        };
        let Some(mime) = detect_image_mime(&bytes) else {
            continue;
        };
        let ext = match mime {
            "image/jpeg" => "jpg",
            "image/png" => "png",
            _ => "webp",
        };
        let dest = covers_dir.join(format!("{id}.{ext}"));
        let vec_bytes = bytes.to_vec();
        let bytes_for_disk = vec_bytes.clone();
        let _ = tokio::task::spawn_blocking(move || atomic_write_bytes(&dest, &bytes_for_disk)).await;
        return Some((vec_bytes, mime));
    }
    None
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
        let is_sample = INDEX.as_ref().unwrap().contains_key("sample");
        if is_sample {
            assert_eq!(items.len(), 6);
            assert!(items.iter().all(|book| book.get("c").is_none()));
        } else {
            assert_eq!(items.len(), 15362);
        }
        assert!(!top().is_empty());
        assert!(!fetch("topics", None)?.as_array().unwrap().is_empty());
        assert!(fetch("paths", None)?.is_object() || fetch("paths", None)?.is_array());
        assert!(fetch("co-index", None)?.is_object());
        assert!(fetch("detail", Some("OL../W")).is_err());
        assert!(valid_work_id("OL../W").is_none());
        assert!(valid_work_id("OL257263W").is_some());
        if is_sample {
            for book in items.iter().chain(top()) {
                let id = book["id"].as_str().unwrap();
                let detail = fetch("detail", Some(id))?;
                assert_eq!(detail["id"], id);
            }
        }
        Ok(())
    }
}
