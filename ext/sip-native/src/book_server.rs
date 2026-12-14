/**
 * [INPUT]: depends on tokio::net::TcpListener, tokio::io, book_db::BookDb, hackerbooks::cover, assets/book-engine/, assets/fonts/ 和 Joka 离线脚本
 * [OUTPUT]: 提供 /img-proxy 防盗链图片代理（微博/X/公众号）。exports BookAssetServer serving embedded offline book engine, fonts, covers, and HTTP Range-streamed book files on 127.0.0.1
 * [POS]: Zero-CORS local loopback HTTP server powering WKWebView book canvas and native Bookshelf cover images
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::book_db::BookDb;
use anyhow::Result;
use parking_lot::Mutex;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const ENGINE_HTML: &[u8] = include_bytes!("../assets/book-engine/index.html");
const ENGINE_JS: &[u8] = include_bytes!("../assets/book-engine/book-engine.js");
const ENGINE_CSS: &[u8] = include_bytes!("../assets/book-engine/book-engine.css");

const FONT_WENKAI: &[u8] = include_bytes!("../assets/fonts/wenkai.ttf");
const FONT_SERIF: &[u8] = include_bytes!("../assets/fonts/notoserif.otf");
const FONT_SANS: &[u8] = include_bytes!("../assets/fonts/notosans.otf");
const FONT_ZHUQUE: &[u8] = include_bytes!("../assets/fonts/zhuque.woff2");

pub struct BookAssetServer {
    pub port: u16,
    pub token: String,
    vault_roots: Arc<Mutex<Vec<String>>>,
}

impl BookAssetServer {
    pub fn start(
        rt: &tokio::runtime::Runtime,
        book_db: Arc<Mutex<BookDb>>,
        http: reqwest::Client,
    ) -> Result<Self> {
        let token = format!(
            "{:x}{:x}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(1),
            std::process::id()
        );
        let vault_roots: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let tok_clone = token.clone();
        let roots_clone = Arc::clone(&vault_roots);
        let port = rt.block_on(async move {
            let listener = TcpListener::bind("127.0.0.1:0").await?;
            let port = listener.local_addr()?.port();
            tokio::spawn(async move {
                loop {
                    let Ok((stream, _)) = listener.accept().await else {
                        continue;
                    };
                    let db = Arc::clone(&book_db);
                    let tok = tok_clone.clone();
                    let roots = Arc::clone(&roots_clone);
                    let client = http.clone();
                    tokio::spawn(async move {
                        let _ = handle_conn(stream, db, &tok, roots, client).await;
                    });
                }
            });
            Ok::<u16, anyhow::Error>(port)
        })?;
        Ok(Self {
            port,
            token,
            vault_roots,
        })
    }

    pub fn set_vault_roots(&self, roots: Vec<String>) {
        *self.vault_roots.lock() = roots;
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    pub fn engine_url(&self) -> String {
        format!("http://127.0.0.1:{}/engine/index.html?token={}", self.port, self.token)
    }

    pub fn book_url(&self, book_id: &str) -> String {
        format!(
            "http://127.0.0.1:{}/book/{}?token={}",
            self.port,
            urlencoding::encode(book_id),
            self.token
        )
    }

    pub fn cover_url(&self, book_id: &str) -> String {
        format!(
            "http://127.0.0.1:{}/cover/{}",
            self.port,
            urlencoding::encode(book_id)
        )
    }

    pub fn audio_url(&self, book_id: &str) -> String {
        format!(
            "http://127.0.0.1:{}/book-audio/{}?token={}",
            self.port,
            urlencoding::encode(book_id),
            self.token
        )
    }

    pub fn proxy_image_url(&self, raw_url: &str) -> String {
        format!(
            "http://127.0.0.1:{}/img-proxy?url={}&token={}",
            self.port,
            urlencoding::encode(raw_url),
            self.token
        )
    }
}

fn allowed_proxy_referer(url: &str) -> Option<&'static str> {
    let parsed = reqwest::Url::parse(url).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host.ends_with("sinaimg.cn")
        || host.ends_with("weibo.cn")
        || host.ends_with("weibocdn.com")
        || host.ends_with("weibo.com")
    {
        return Some("https://weibo.com/");
    }
    if host.ends_with("twimg.com") || host.ends_with("x.com") || host.ends_with("twitter.com") {
        return Some("https://x.com/");
    }
    if host.ends_with("qpic.cn") || host.ends_with("qlogo.cn") {
        return Some("https://mp.weixin.qq.com/");
    }
    if host.ends_with("bsky.app") || host.ends_with("bsky.network") {
        return Some("https://bsky.app/");
    }
    if host.ends_with("ruguoapp.com") || host.ends_with("okjike.com") {
        return Some("https://web.okjike.com/");
    }
    None
}

fn parse_query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == key {
            return Some(urlencoding::decode(v).unwrap_or_default().into_owned());
        }
    }
    None
}

async fn write_bytes_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    extra_headers: &str,
) -> Result<()> {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-cache\r\nConnection: close\r\n{extra_headers}\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.flush().await?;
    Ok(())
}

async fn serve_file_with_range(
    stream: &mut TcpStream,
    path: &Path,
    content_type: &str,
    range_header: Option<&str>,
) -> Result<()> {
    let mut file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(_) => {
            return write_bytes_response(stream, "404 Not Found", "text/plain", b"Not Found", "").await;
        }
    };
    let total = file.metadata()?.len();
    if let Some(rh) = range_header.and_then(|r| r.strip_prefix("bytes=")) {
        let (s_str, e_str) = rh.split_once('-').unwrap_or((rh, ""));
        let start = s_str.trim().parse::<u64>().unwrap_or(0);
        let end = e_str
            .trim()
            .parse::<u64>()
            .unwrap_or(total.saturating_sub(1))
            .min(total.saturating_sub(1));
        if start <= end && start < total {
            let len = (end - start + 1) as usize;
            let mut buf = vec![0u8; len];
            file.seek(SeekFrom::Start(start))?;
            file.read_exact(&mut buf)?;
            let extra = format!("Accept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{total}\r\n");
            return write_bytes_response(stream, "206 Partial Content", content_type, &buf, &extra).await;
        }
    }
    let mut buf = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
    file.read_to_end(&mut buf)?;
    write_bytes_response(stream, "200 OK", content_type, &buf, "Accept-Ranges: bytes\r\n").await
}

async fn handle_conn(
    mut stream: TcpStream,
    book_db: Arc<Mutex<BookDb>>,
    expected_token: &str,
    vault_roots: Arc<Mutex<Vec<String>>>,
    http: reqwest::Client,
) -> Result<()> {
    let mut req_buf = vec![0u8; 8192];
    let n = stream.read(&mut req_buf).await?;
    if n == 0 {
        return Ok(());
    }
    let req_str = String::from_utf8_lossy(&req_buf[..n]);
    let mut lines = req_str.lines();
    let first_line = lines.next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_target = parts.next().unwrap_or("/");

    if method == "OPTIONS" {
        return write_bytes_response(
            &mut stream,
            "204 No Content",
            "text/plain",
            b"",
            "Access-Control-Allow-Methods: GET, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\n",
        )
        .await;
    }

    let mut range_hdr: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("range") {
                range_hdr = Some(v.trim().to_string());
            }
        }
    }

    let (path_only, query) = raw_target.split_once('?').unwrap_or((raw_target, ""));

    match path_only {
        "/joka/index.html" => {
            let page = br#"<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; font-src 'self'; img-src 'self'"><script src="/joka/renderer.js"></script>"#;
            return write_bytes_response(&mut stream, "200 OK", "text/html; charset=utf-8", page, "").await;
        }
        "/joka/renderer.js" => {
            return write_bytes_response(&mut stream, "200 OK", "application/javascript; charset=utf-8", include_bytes!("../assets/sip-joka.js"), "").await;
        }
        "/joka/logo.png" => {
            return write_bytes_response(&mut stream, "200 OK", "image/png", include_bytes!("../../../assets/sip-logo.png"), "").await;
        }
        "/fonts/smiley.ttf" => {
            return write_bytes_response(&mut stream, "200 OK", "font/ttf", include_bytes!("../assets/fonts/smiley.ttf"), "").await;
        }
        "/engine/index.html" | "/" => {
            return write_bytes_response(&mut stream, "200 OK", "text/html; charset=utf-8", ENGINE_HTML, "").await;
        }
        "/engine/book-engine.js" => {
            return write_bytes_response(&mut stream, "200 OK", "application/javascript; charset=utf-8", ENGINE_JS, "").await;
        }
        "/engine/book-engine.css" => {
            return write_bytes_response(&mut stream, "200 OK", "text/css; charset=utf-8", ENGINE_CSS, "").await;
        }
        "/fonts/wenkai.ttf" => {
            return write_bytes_response(&mut stream, "200 OK", "font/ttf", FONT_WENKAI, "").await;
        }
        "/fonts/notoserif.otf" => {
            return write_bytes_response(&mut stream, "200 OK", "font/otf", FONT_SERIF, "").await;
        }
        "/fonts/notosans.otf" => {
            return write_bytes_response(&mut stream, "200 OK", "font/otf", FONT_SANS, "").await;
        }
        "/fonts/zhuque.woff2" => {
            return write_bytes_response(&mut stream, "200 OK", "font/woff2", FONT_ZHUQUE, "").await;
        }
        _ => {}
    }

    if let Some(font_id) = path_only.strip_prefix("/fonts/custom/") {
        let decoded = urlencoding::decode(font_id).unwrap_or_default();
        let font_path = {
            let db = book_db.lock();
            db.get_appearance()
                .custom_fonts
                .into_iter()
                .find(|f| f.id == decoded.as_ref())
                .map(|f| f.file_path)
        };
        if let Some(fp) = font_path {
            let p = Path::new(&fp);
            let mime = match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
                "woff2" => "font/woff2",
                "woff" => "font/woff",
                "otf" => "font/otf",
                _ => "font/ttf",
            };
            return serve_file_with_range(&mut stream, p, mime, None).await;
        }
        return write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"Font not found", "").await;
    }

    if let Some(id) = path_only.strip_prefix("/hackerbooks/") {
        if let Some(data) = id.parse().ok().and_then(crate::hackerbooks::cover) {
            return write_bytes_response(&mut stream, "200 OK", "image/webp", data, "Cache-Control: private, max-age=86400\r\n").await;
        }
        return write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"No cover", "").await;
    }

    if let Some(enc_id) = path_only.strip_prefix("/cover/") {
        let book_id = urlencoding::decode(enc_id).unwrap_or_default();
        let cover_path = {
            let db = book_db.lock();
            db.get_book(&book_id).ok().flatten().and_then(|b| b.cover_path)
        };
        if let Some(cp) = cover_path {
            let p = Path::new(&cp);
            let mime = if cp.ends_with(".png") { "image/png" } else if cp.ends_with(".webp") { "image/webp" } else { "image/jpeg" };
            return serve_file_with_range(&mut stream, p, mime, None).await;
        }
        return write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"No cover", "").await;
    }

    if let Some(enc_id) = path_only.strip_prefix("/book/") {
        let tok = parse_query_param(query, "token").unwrap_or_default();
        if tok != expected_token {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden", "").await;
        }
        let book_id = urlencoding::decode(enc_id).unwrap_or_default();
        let book_opt = {
            let db = book_db.lock();
            db.get_book(&book_id).ok().flatten()
        };
        if let Some(book) = book_opt {
            let mime = match book.format.as_str() {
                "pdf" => "application/pdf",
                "epub" => "application/epub+zip",
                "html" => "text/html; charset=utf-8",
                "txt" | "md" => "text/plain; charset=utf-8",
                _ => "application/octet-stream",
            };
            return serve_file_with_range(&mut stream, Path::new(&book.file_path), mime, range_hdr.as_deref()).await;
        }
        return write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"Book not found", "").await;
    }

    if let Some(enc_id) = path_only.strip_prefix("/book-audio/") {
        let tok = parse_query_param(query, "token").unwrap_or_default();
        if tok != expected_token {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden", "").await;
        }
        let book_id = urlencoding::decode(enc_id).unwrap_or_default();
        let audio_path = {
            let db = book_db.lock();
            db.get_book(&book_id)
                .ok()
                .flatten()
                .map(|b| b.audio_path)
                .filter(|p| !p.trim().is_empty())
        };
        if let Some(ap) = audio_path {
            let p = Path::new(&ap);
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            let mime = crate::book_read_along::supported_audio_ext(ext)
                .unwrap_or("application/octet-stream");
            return serve_file_with_range(&mut stream, p, mime, range_hdr.as_deref()).await;
        }
        return write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"Audio not found", "").await;
    }

    if path_only == "/vault-asset" {
        let tok = parse_query_param(query, "token").unwrap_or_default();
        if tok != expected_token {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden", "").await;
        }
        let raw_path = parse_query_param(query, "path").unwrap_or_default();
        if raw_path.is_empty() {
            return write_bytes_response(&mut stream, "400 Bad Request", "text/plain", b"Missing path", "").await;
        }
        let Ok(canon_file) = std::fs::canonicalize(&raw_path) else {
            return write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"Asset not found", "").await;
        };
        let allowed = {
            let roots = vault_roots.lock();
            roots.iter().any(|r| {
                std::fs::canonicalize(r)
                    .map(|cr| canon_file.starts_with(&cr))
                    .unwrap_or(false)
            })
        };
        if !allowed || !canon_file.is_file() {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Path outside mounted vaults", "").await;
        }
        let mime = match canon_file
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "svg" => "image/svg+xml",
            "avif" => "image/avif",
            _ => "application/octet-stream",
        };
        return serve_file_with_range(&mut stream, &canon_file, mime, None).await;
    }

    if path_only == "/media-proxy" {
        let tok = parse_query_param(query, "token").unwrap_or_default();
        if tok != expected_token {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden", "").await;
        }
        let target_url = parse_query_param(query, "url").unwrap_or_default();
        let Some(referer) = allowed_proxy_referer(&target_url) else {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Host not allowed", "").await;
        };
        let mut req = http
            .get(&target_url)
            .header("Referer", referer)
            .header("Accept", "*/*");
        if let Some(ref r) = range_hdr {
            req = req.header("Range", r.as_str());
        }
        match req.send().await {
            Ok(resp) if resp.status().is_success() || resp.status().as_u16() == 206 => {
                let code = resp.status().as_u16();
                let status_line = if code == 206 { "206 Partial Content" } else { "200 OK" };
                let mime = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("video/mp4")
                    .to_string();
                let mut extra = String::from("Accept-Ranges: bytes\r\n");
                if let Some(cr) = resp
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                {
                    extra.push_str(&format!("Content-Range: {cr}\r\n"));
                }
                match resp.bytes().await {
                    Ok(bytes) if bytes.len() <= 64 * 1024 * 1024 => {
                        return write_bytes_response(&mut stream, status_line, &mime, &bytes, &extra).await;
                    }
                    _ => {
                        return write_bytes_response(&mut stream, "502 Bad Gateway", "text/plain", b"Media too large or unreadable", "").await;
                    }
                }
            }
            _ => {
                return write_bytes_response(&mut stream, "502 Bad Gateway", "text/plain", b"Upstream media error", "").await;
            }
        }
    }

    if path_only == "/img-proxy" {
        let tok = parse_query_param(query, "token").unwrap_or_default();
        if tok != expected_token {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden", "").await;
        }
        let target_url = parse_query_param(query, "url").unwrap_or_default();
        let Some(referer) = allowed_proxy_referer(&target_url) else {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Host not allowed", "").await;
        };
        let req = http
            .get(&target_url)
            .header("Referer", referer)
            .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8");
        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                let mime = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("image/jpeg")
                    .to_string();
                match resp.bytes().await {
                    Ok(bytes) if bytes.len() <= 8 * 1024 * 1024 => {
                        return write_bytes_response(
                            &mut stream,
                            "200 OK",
                            &mime,
                            &bytes,
                            "Cache-Control: private, max-age=86400\r\n",
                        )
                        .await;
                    }
                    _ => {
                        return write_bytes_response(&mut stream, "502 Bad Gateway", "text/plain", b"Image too large or unreadable", "").await;
                    }
                }
            }
            _ => {
                return write_bytes_response(&mut stream, "502 Bad Gateway", "text/plain", b"Upstream image error", "").await;
            }
        }
    }

    if let Some(enc_id) = path_only.strip_prefix("/archive/") {
        let tok = parse_query_param(query, "token").unwrap_or_default();
        if tok != expected_token {
            return write_bytes_response(&mut stream, "403 Forbidden", "text/plain", b"Forbidden", "").await;
        }
        let article_id = urlencoding::decode(enc_id).unwrap_or_default();
        if let Ok(data_dir) = crate::state::sip_data_dir() {
            let hash = crate::rss_api::sha256_short(&article_id);
            let p = data_dir.join("archives").join(format!("{hash}.html"));
            if p.is_file() {
                return serve_file_with_range(&mut stream, &p, "text/html; charset=utf-8", None).await;
            }
        }
        return write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"Archive not found", "").await;
    }

    write_bytes_response(&mut stream, "404 Not Found", "text/plain", b"Not Found", "").await
}
