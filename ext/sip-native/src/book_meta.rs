/**
 * [INPUT]: depends on state::SipState, book_db::{sha256_bytes, supported_book_format, BookItem}, book_discovery::import_downloaded_book, book_tools::import_book_from_path, kindle_sync::expand_tilde, reqwest, regex, serde_json
 * [OUTPUT]: exports search_book_metadata (Douban + Google Books + Open Library), apply_book_metadata (with cover download & persistence), and scan_watch_folder (多目录及子文件夹递归扫描、按内容去重和增量检查)
 * [POS]: Multi-source book metadata enrichment and local watch-folder auto-import engine for Sip Bookshelf
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::book_db::{sha256_bytes, supported_book_format};
use crate::book_discovery::import_downloaded_book;
use crate::book_tools::import_book_from_path;
use crate::kindle_sync::expand_tilde;
use crate::state::SipState;
use anyhow::{anyhow, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataCandidate {
    pub source: String, // "douban" | "google" | "openlibrary"
    pub source_label: String,
    pub title: String,
    pub author: String,
    pub publisher: String,
    pub year: String,
    pub isbn: String,
    pub description: String,
    pub tags: Vec<String>,
    pub cover_url: String,
    pub rating: f64,
    pub detail_url: String,
}

fn contains_cjk(s: &str) -> bool {
    s.chars()
        .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c) || ('\u{3400}'..='\u{4dbf}').contains(&c))
}

fn build_meta_client() -> Result<reqwest::Client> {
    let builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(7))
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36");
    crate::http_client::build_with_proxy(builder)
}

fn strip_html_tags(raw: &str) -> String {
    let re = Regex::new(r"<[^>]+>").unwrap();
    let plain = re.replace_all(raw, " ");
    plain
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

async fn search_douban(client: &reqwest::Client, query: &str) -> Vec<MetadataCandidate> {
    let url = format!(
        "https://book.douban.com/j/subject_suggest?q={}",
        urlencoding::encode(query)
    );
    let Ok(resp) = client
        .get(&url)
        .header("Referer", "https://book.douban.com/")
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(arr) = resp.json::<Vec<Value>>().await else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in arr.into_iter().take(6) {
        let title = item
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if title.is_empty() {
            continue;
        }
        let author = item
            .get("author_name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let year = item
            .get("year")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let pic = item
            .get("pic")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .replace("/s/public/", "/l/public/")
            .replace("/spic/", "/lpic/");
        let detail_url = item
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();

        out.push(MetadataCandidate {
            source: "douban".to_string(),
            source_label: "豆瓣读书".to_string(),
            title,
            author,
            publisher: String::new(),
            year,
            isbn: String::new(),
            description: String::new(),
            tags: Vec::new(),
            cover_url: pic,
            rating: 0.0,
            detail_url,
        });
    }

    // Best-effort enrich the top 1 Douban hit with description/publisher/rating from its public page
    if let Some(first) = out.first_mut() {
        if !first.detail_url.is_empty() {
            if let Ok(r) = client
                .get(&first.detail_url)
                .header("Referer", "https://book.douban.com/")
                .timeout(Duration::from_secs(4))
                .send()
                .await
            {
                if let Ok(html) = r.text().await {
                    enrich_douban_from_html(first, &html);
                }
            }
        }
    }
    out
}

fn enrich_douban_from_html(cand: &mut MetadataCandidate, html: &str) {
    if let Ok(re) = Regex::new(r#"<strong[^>]*property="v:average"[^>]*>\s*([0-9.]+)\s*</strong>"#) {
        if let Some(cap) = re.captures(html) {
            if let Ok(v) = cap[1].parse::<f64>() {
                cand.rating = v;
            }
        }
    }
    if let Ok(re) = Regex::new(r#"出版社:</span>\s*([^<\n]+)"#) {
        if let Some(cap) = re.captures(html) {
            cand.publisher = strip_html_tags(&cap[1]);
        }
    }
    if let Ok(re) = Regex::new(r#"ISBN:</span>\s*([0-9Xx-]+)"#) {
        if let Some(cap) = re.captures(html) {
            cand.isbn = cap[1].trim().to_string();
        }
    }
    if let Ok(re) = Regex::new(r#"(?s)<div class="intro">(.*?)</div>"#) {
        if let Some(cap) = re.captures(html) {
            let desc = strip_html_tags(&cap[1]);
            if desc.chars().count() >= 10 {
                cand.description = desc.chars().take(360).collect();
            }
        }
    }
    if let Ok(re) = Regex::new(r#"<a[^>]*class="[^"]*\btag\b[^"]*"[^>]*>([^<]+)</a>"#) {
        let mut tags = Vec::new();
        for cap in re.captures_iter(html).take(6) {
            let t = cap[1].trim().to_string();
            if !t.is_empty() && !tags.contains(&t) {
                tags.push(t);
            }
        }
        if !tags.is_empty() {
            cand.tags = tags;
        }
    }
}

async fn search_google_books(client: &reqwest::Client, query: &str) -> Vec<MetadataCandidate> {
    let url = format!(
        "https://www.googleapis.com/books/v1/volumes?q={}&maxResults=6",
        urlencoding::encode(query)
    );
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let Some(items) = json.get("items").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in items {
        let Some(info) = item.get("volumeInfo") else {
            continue;
        };
        let title = info
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if title.is_empty() {
            continue;
        }
        let author = info
            .get("authors")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        let publisher = info
            .get("publisher")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let year = info
            .get("publishedDate")
            .and_then(Value::as_str)
            .unwrap_or("")
            .chars()
            .take(4)
            .collect();
        let description = info
            .get("description")
            .and_then(Value::as_str)
            .map(|d| strip_html_tags(d).chars().take(360).collect::<String>())
            .unwrap_or_default();
        let tags: Vec<String> = info
            .get("categories")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .take(5)
                    .collect()
            })
            .unwrap_or_default();
        let isbn = info
            .get("industryIdentifiers")
            .and_then(Value::as_array)
            .and_then(|arr| {
                arr.iter()
                    .find(|x| x.get("type").and_then(Value::as_str) == Some("ISBN_13"))
                    .or_else(|| arr.first())
                    .and_then(|x| x.get("identifier").and_then(Value::as_str))
            })
            .unwrap_or("")
            .to_string();
        let cover_url = info
            .get("imageLinks")
            .and_then(|imgs| {
                imgs.get("large")
                    .or_else(|| imgs.get("medium"))
                    .or_else(|| imgs.get("thumbnail"))
                    .or_else(|| imgs.get("smallThumbnail"))
            })
            .and_then(Value::as_str)
            .map(|u| u.replace("http://", "https://").replace("&edge=curl", ""))
            .unwrap_or_default();
        let rating = info
            .get("averageRating")
            .and_then(Value::as_f64)
            .map(|r| (r * 2.0 * 10.0).round() / 10.0) // normalize 5-star to 10-point scale
            .unwrap_or(0.0);
        let detail_url = info
            .get("infoLink")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        out.push(MetadataCandidate {
            source: "google".to_string(),
            source_label: "Google Books".to_string(),
            title,
            author,
            publisher,
            year,
            isbn,
            description,
            tags,
            cover_url,
            rating,
            detail_url,
        });
    }
    out
}

async fn search_open_library(client: &reqwest::Client, query: &str) -> Vec<MetadataCandidate> {
    let url = format!(
        "https://openlibrary.org/search.json?q={}&limit=6&fields=key,title,author_name,publisher,first_publish_year,isbn,cover_i,subject",
        urlencoding::encode(query)
    );
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let Some(docs) = json.get("docs").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for doc in docs {
        let title = doc
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if title.is_empty() {
            continue;
        }
        let author = doc
            .get("author_name")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .take(3)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        let publisher = doc
            .get("publisher")
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let year = doc
            .get("first_publish_year")
            .and_then(Value::as_i64)
            .map(|y| y.to_string())
            .unwrap_or_default();
        let isbn = doc
            .get("isbn")
            .and_then(Value::as_array)
            .and_then(|a| a.iter().find_map(|v| v.as_str().filter(|s| s.len() == 13)).or_else(|| a.first().and_then(Value::as_str)))
            .unwrap_or("")
            .to_string();
        let cover_url = doc
            .get("cover_i")
            .and_then(Value::as_i64)
            .map(|id| format!("https://covers.openlibrary.org/b/id/{id}-L.jpg"))
            .unwrap_or_default();
        let tags: Vec<String> = doc
            .get("subject")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty() && s.len() <= 28)
                    .take(5)
                    .collect()
            })
            .unwrap_or_default();
        let detail_url = doc
            .get("key")
            .and_then(Value::as_str)
            .map(|k| format!("https://openlibrary.org{k}"))
            .unwrap_or_default();

        out.push(MetadataCandidate {
            source: "openlibrary".to_string(),
            source_label: "Open Library".to_string(),
            title,
            author,
            publisher,
            year,
            isbn,
            description: String::new(),
            tags,
            cover_url,
            rating: 0.0,
            detail_url,
        });
    }
    out
}

/// Searches Douban, Google Books, and Open Library concurrently for book metadata candidates.
pub async fn search_book_metadata(query: &str, source_filter: Option<&str>) -> Result<Value> {
    let q = query.trim();
    if q.is_empty() {
        return Err(anyhow!("请输入书名、作者或 ISBN"));
    }
    let client = build_meta_client()?;
    let sf = source_filter.unwrap_or("all");

    let (douban, google, openlib) = tokio::join!(
        async {
            if sf == "all" || sf == "douban" {
                search_douban(&client, q).await
            } else {
                Vec::new()
            }
        },
        async {
            if sf == "all" || sf == "google" {
                search_google_books(&client, q).await
            } else {
                Vec::new()
            }
        },
        async {
            if sf == "all" || sf == "openlibrary" {
                search_open_library(&client, q).await
            } else {
                Vec::new()
            }
        },
    );

    let mut combined = Vec::new();
    if contains_cjk(q) {
        combined.extend(douban);
        combined.extend(google);
        combined.extend(openlib);
    } else {
        combined.extend(google);
        combined.extend(openlib);
        combined.extend(douban);
    }

    Ok(json!({
        "query": q,
        "candidates": combined,
    }))
}

async fn download_cover_bytes(cover_url: &str) -> Option<(Vec<u8>, &'static str)> {
    let url = cover_url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return None;
    }
    let client = build_meta_client().ok()?;
    let mut req = client.get(url);
    if url.contains("douban") {
        req = req.header("Referer", "https://book.douban.com/");
    }
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let bytes = resp.bytes().await.ok()?.to_vec();
    if bytes.len() < 400 {
        return None;
    }
    let ext = if ct.contains("png") || bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "png"
    } else if ct.contains("webp") {
        "webp"
    } else {
        "jpg"
    };
    Some((bytes, ext))
}

/// Applies selected metadata candidate (including cover download) onto a Sip Bookshelf book.
pub async fn apply_book_metadata(state: &SipState, payload: &Value) -> Result<Value> {
    let book_id = payload
        .get("bookId")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("缺少 bookId"))?;

    let title = payload.get("title").and_then(Value::as_str);
    let author = payload.get("author").and_then(Value::as_str);
    let publisher = payload.get("publisher").and_then(Value::as_str);
    let isbn = payload.get("isbn").and_then(Value::as_str);
    let description = payload.get("description").and_then(Value::as_str);
    let rating = payload.get("rating").and_then(Value::as_f64);
    let cover_url = payload.get("coverUrl").and_then(Value::as_str).unwrap_or("");
    let tags_str: Option<String> = payload.get("tags").and_then(|v| {
        if let Some(s) = v.as_str() {
            Some(s.to_string())
        } else if let Some(arr) = v.as_array() {
            let joined = arr
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(", ");
            Some(joined)
        } else {
            None
        }
    });

    let mut saved_cover_path: Option<String> = None;
    if !cover_url.trim().is_empty() {
        if let Some((bytes, ext)) = download_cover_bytes(cover_url).await {
            let covers_dir = state.book_db.lock().covers_dir();
            let dst = covers_dir.join(format!(
                "meta-{}-{}.{ext}",
                book_id.replace(':', "_"),
                chrono::Utc::now().timestamp_millis()
            ));
            if std::fs::write(&dst, &bytes).is_ok() {
                saved_cover_path = Some(dst.to_string_lossy().to_string());
            }
        }
    }

    {
        let db = state.book_db.lock();
        db.update_book_meta(book_id, title, author, None, None, saved_cover_path.as_deref())?;
        db.update_book_rich_meta(
            book_id,
            description,
            tags_str.as_deref(),
            publisher,
            isbn,
            rating,
        )?;
    }

    let book = state
        .book_db
        .lock()
        .get_book(book_id)?
        .ok_or_else(|| anyhow!("书籍不存在"))?;
    Ok(json!({
        "ok": true,
        "book": book,
        "coverUpdated": saved_cover_path.is_some(),
        "coverUrl": state.book_server.cover_url(book_id),
    }))
}

const MAX_WATCH_DEPTH: usize = 16;

fn should_skip_watch_dir(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|v| v.to_str()) else {
        return true;
    };
    if name.starts_with('.') {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "node_modules" | "__pycache__" | "target"
    ) || lower.ends_with(".app")
        || lower.ends_with(".pkg")
        || lower.ends_with(".framework")
        || lower.ends_with(".bundle")
        || lower.ends_with(".photoslibrary")
}

/// Recursively collects supported book files under `root` (up to `MAX_WATCH_DEPTH`).
/// Returns `false` only when `root` itself cannot be opened.
fn collect_watch_folder_books(root: &Path, out: &mut std::collections::BTreeSet<PathBuf>) -> bool {
    let Ok(root_entries) = std::fs::read_dir(root) else {
        return false;
    };
    let mut visited_dirs: HashSet<PathBuf> = HashSet::new();
    if let Ok(canon) = std::fs::canonicalize(root) {
        visited_dirs.insert(canon);
    }
    let mut stack: Vec<(std::fs::ReadDir, usize)> = vec![(root_entries, 0)];
    while let Some((entries, depth)) = stack.pop() {
        for entry in entries.flatten() {
            let path = entry.path();
            if path
                .file_name()
                .and_then(|v| v.to_str())
                .is_some_and(|n| n.starts_with('.'))
            {
                continue;
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_dir() {
                if depth >= MAX_WATCH_DEPTH || should_skip_watch_dir(&path) {
                    continue;
                }
                if let Ok(canon) = std::fs::canonicalize(&path) {
                    if !visited_dirs.insert(canon) {
                        continue;
                    }
                }
                if let Ok(sub_entries) = std::fs::read_dir(&path) {
                    stack.push((sub_entries, depth + 1));
                }
            } else if (ft.is_file() || (ft.is_symlink() && path.is_file()))
                && path
                    .extension()
                    .and_then(|v| v.to_str())
                    .and_then(supported_book_format)
                    .is_some()
            {
                out.insert(path);
            }
        }
    }
    true
}

// 同一时间只允许一次批量导入。旧版单目录保持可读。
pub async fn scan_watch_folder(state: &SipState, folder_override: Option<&str>) -> Result<Value> {
    static SCAN:tokio::sync::Mutex<()>=tokio::sync::Mutex::const_new(());
    let _guard=SCAN.try_lock().map_err(|_|anyhow!("正在检查文件夹"))?;
    let appearance = state.book_db.lock().get_appearance();
    let mut folders=appearance.watch_folders;
    if let Some(s)=folder_override.filter(|s|!s.trim().is_empty()) {
        folders=vec![s.trim().to_owned()];
    } else if folders.is_empty() && !appearance.watch_folder.trim().is_empty(){
        folders.push(appearance.watch_folder.trim().to_owned());
    }
    let mut unavailable=Vec::new();
    let mut candidates=std::collections::BTreeSet::new();
    for folder in &folders {
        let dir=expand_tilde(folder);
        if !collect_watch_folder_books(&dir, &mut candidates) {
            unavailable.push(folder);
        }
    }
    if !folders.is_empty() && unavailable.len()==folders.len(){return Err(anyhow!("无法打开文件夹，请检查路径和权限"));}
    // 指纹只缓存成功导入或已存在的文件。未变动文件不再逐本读取。
    type Index=std::collections::HashMap<String,(u64,u128)>;
    let old:Index=state.book_db.lock().get_kv("watch_files_v1").and_then(|s|serde_json::from_str(&s).ok()).unwrap_or_default();
    let mut index=Index::new();
    let link_only = appearance.import_mode == "link";
    let auto_scrape = appearance.watch_auto_scrape;

    let mut existing_hashes: HashSet<String> = state
        .book_db
        .lock()
        .list_books()?
        .into_iter()
        .map(|b| b.file_hash)
        .filter(|h| !h.is_empty())
        .collect();

    let mut scanned = 0usize;
    let mut imported_books = Vec::new();
    let mut skipped = 0usize;
    let mut scraped = 0usize;

    for path in candidates {
        scanned+=1;
        let key=path.to_string_lossy().to_string();
        let stamp=std::fs::metadata(&path).ok().and_then(|m|Some((m.len(),m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos())));
        if let Some(stamp)=stamp {
            if old.get(&key)==Some(&stamp) {
                index.insert(key,stamp);
                skipped+=1;
                continue;
            }
        }
        let Ok(bytes) = std::fs::read(&path) else {
            skipped += 1;
            continue;
        };
        let hash = sha256_bytes(&bytes);
        if existing_hashes.contains(&hash) {
            if let Some(stamp)=stamp {index.insert(key,stamp);}
            skipped += 1;
            continue;
        }
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("book.epub");
        let imported = if link_only {
            import_book_from_path(state, &path.to_string_lossy(), true)
                .ok()
                .and_then(|v| serde_json::from_value::<crate::book_db::BookItem>(v.get("book")?.clone()).ok())
        } else {
            import_downloaded_book(state, &bytes, file_name, "", "", "watch-folder", None).ok()
        };

        let Some(mut book) = imported else {
            skipped += 1;
            continue;
        };

        existing_hashes.insert(hash);
        if let Some(stamp)=stamp {index.insert(key,stamp);}
        if auto_scrape && (book.cover_path.is_none() || book.author.trim().is_empty()) && scraped < 8 {
            if let Ok(res) = search_book_metadata(&book.title, Some("all")).await {
                if let Some(first) = res
                    .get("candidates")
                    .and_then(Value::as_array)
                    .and_then(|a| a.first())
                {
                    let mut apply_payload = first.clone();
                    apply_payload["bookId"] = json!(book.id);
                    if let Ok(applied) = apply_book_metadata(state, &apply_payload).await {
                        if let Some(updated) = applied
                            .get("book")
                            .and_then(|b| serde_json::from_value(b.clone()).ok())
                        {
                            book = updated;
                            scraped += 1;
                        }
                    }
                }
            }
        }
        imported_books.push(book);
    }

    if folder_override.is_none() && index!=old {
        state.book_db.lock().set_kv("watch_files_v1",&serde_json::to_string(&index)?)?;
    }
    Ok(json!({
        "ok": true,
        "configured": !folders.is_empty(),
        "unavailable":unavailable,
        "folder": folders.first(),
        "scanned": scanned,
        "imported": imported_books.len(),
        "skipped": skipped,
        "scraped": scraped,
        "books": imported_books,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enriches_douban_html_fields() {
        let html = r#"
            <strong class="ll rating_num " property="v:average"> 8.9 </strong>
            <span class="pl">出版社:</span> 中信出版社<br/>
            <span class="pl">ISBN:</span> 9787521741124<br/>
            <div class="intro"><p>致富不是靠运气，而是靠判断力与杠杆。</p></div>
            <a class="  tag" href="/tag/投资">投资</a>
            <a class="  tag" href="/tag/哲学">哲学</a>
        "#;
        let mut c = MetadataCandidate {
            source: "douban".into(),
            source_label: "豆瓣读书".into(),
            title: "纳瓦尔宝典".into(),
            author: "埃里克".into(),
            publisher: String::new(),
            year: "2022".into(),
            isbn: String::new(),
            description: String::new(),
            tags: Vec::new(),
            cover_url: String::new(),
            rating: 0.0,
            detail_url: String::new(),
        };
        enrich_douban_from_html(&mut c, html);
        assert!((c.rating - 8.9).abs() < 1e-6);
        assert_eq!(c.publisher, "中信出版社");
        assert_eq!(c.isbn, "9787521741124");
        assert!(c.description.contains("判断力"));
        assert_eq!(c.tags, vec!["投资", "哲学"]);
    }

    #[test]
    fn collect_watch_folder_books_recurses_subfolders_and_skips_hidden() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let root = std::env::temp_dir().join(format!(
            "sip-watch-recurse-{}-{stamp}",
            std::process::id()
        ));
        let sub1 = root.join("哲学");
        let sub2 = sub1.join("经典");
        let hidden = root.join(".hidden");
        let app_bundle = root.join("Fake.app");
        std::fs::create_dir_all(&sub2).unwrap();
        std::fs::create_dir_all(&hidden).unwrap();
        std::fs::create_dir_all(&app_bundle).unwrap();

        let top_book = root.join("top.epub");
        let nested_pdf = sub1.join("nested.pdf");
        let deep_txt = sub2.join("deep.txt");
        let ignored_jpg = sub2.join("cover.jpg");
        let hidden_book = hidden.join("secret.epub");
        let hidden_file = root.join(".draft.epub");
        let bundle_book = app_bundle.join("inside.epub");

        for p in [
            &top_book,
            &nested_pdf,
            &deep_txt,
            &ignored_jpg,
            &hidden_book,
            &hidden_file,
            &bundle_book,
        ] {
            std::fs::write(p, b"sample").unwrap();
        }

        let mut found = std::collections::BTreeSet::new();
        assert!(collect_watch_folder_books(&root, &mut found));
        assert!(found.contains(&top_book));
        assert!(found.contains(&nested_pdf));
        assert!(found.contains(&deep_txt));
        assert!(!found.contains(&ignored_jpg));
        assert!(!found.contains(&hidden_book));
        assert!(!found.contains(&hidden_file));
        assert!(!found.contains(&bundle_book));
        assert_eq!(found.len(), 3);

        let _ = std::fs::remove_dir_all(&root);
    }
}
