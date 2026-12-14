/**
 * [INPUT]: depends on reqwest, roxmltree, base64, urlencoding, tokio, anyhow
 * [OUTPUT]: exports WebDavClient, WebDavEntry, WebDavHead, WebDavTestResult implementing RFC 4918 WebDAV over HTTP/1.1
 * [POS]: Pure protocol transport layer for ext/sip-native book WebDAV synchronization, with Nutstore/Alist/Nextcloud/Synology compatibility and rate-limit backoff
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use anyhow::{anyhow, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use reqwest::{Client, Method, StatusCode};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, Semaphore};

#[derive(Clone, Debug)]
#[allow(dead_code)]
pub struct WebDavEntry {
    pub name: String,
    pub rel_path: String,
    pub is_dir: bool,
    pub size: i64,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

#[derive(Clone, Debug)]
#[allow(dead_code)]
pub struct WebDavHead {
    pub etag: Option<String>,
    pub content_length: Option<i64>,
}

#[derive(Clone, Debug)]
pub struct WebDavTestResult {
    pub latency_ms: u64,
    pub root_created: bool,
    pub entries: Vec<WebDavEntry>,
}

#[derive(Clone)]
pub struct WebDavClient {
    http: Client,
    base_url: String,
    root_dir: String,
    auth_header: String,
    semaphore: Arc<Semaphore>,
    last_req: Arc<Mutex<Option<Instant>>>,
    pace_ms: u64,
}

pub fn normalize_base_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(anyhow!("请先填写网盘地址"));
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err(anyhow!("网盘地址需以 https:// 或 http:// 开头"));
    }
    Ok(trimmed.to_string())
}

pub fn normalize_remote_dir(raw: &str) -> String {
    let segs: Vec<&str> = raw
        .trim()
        .split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .collect();
    if segs.is_empty() {
        "/".to_string()
    } else {
        format!("/{}", segs.join("/"))
    }
}

fn encode_rel_segments(path: &str) -> String {
    path.split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|seg| urlencoding::encode(seg).into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

fn is_loopback_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://[::1]")
}

fn extract_url_path(url: &str) -> String {
    let after_scheme = url
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(url);
    match after_scheme.find('/') {
        Some(idx) => {
            let p = &after_scheme[idx..];
            let p = p.split('?').next().unwrap_or(p);
            p.trim_end_matches('/').to_string()
        }
        None => String::new(),
    }
}

fn decode_href_path(href: &str) -> String {
    let path_only = if href.contains("://") {
        extract_url_path(href)
    } else {
        href.split('?').next().unwrap_or(href).to_string()
    };
    let decoded = urlencoding::decode(&path_only)
        .map(|c| c.into_owned())
        .unwrap_or(path_only);
    let trimmed = decoded.trim_end_matches('/');
    if trimmed.is_empty() {
        "/".to_string()
    } else if trimmed.starts_with('/') {
        trimmed.to_string()
    } else {
        format!("/{trimmed}")
    }
}

impl WebDavClient {
    pub fn new(base_url: &str, remote_dir: &str, username: &str, password: &str) -> Result<Self> {
        let base_url = normalize_base_url(base_url)?;
        let mut root_dir = normalize_remote_dir(remote_dir);
        // Prevent double-appending when user pastes full folder URL into base_url (e.g. .../dav/SipBooks + /SipBooks)
        if root_dir != "/" && extract_url_path(&base_url).ends_with(&root_dir) {
            root_dir = "/".to_string();
        }
        let pace_ms = if is_loopback_url(&base_url) { 0 } else { 180 };

        let http = Client::builder()
            .user_agent("Sip-WebDAV/1.0 (macOS)")
            .http1_only()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(180))
            .timeout(Duration::from_secs(900))
            .pool_max_idle_per_host(2)
            .build()?;

        let auth_header = if !username.trim().is_empty() || !password.is_empty() {
            let token = B64.encode(format!("{}:{}", username.trim(), password));
            format!("Basic {token}")
        } else {
            String::new()
        };

        Ok(Self {
            http,
            base_url,
            root_dir,
            auth_header,
            semaphore: Arc::new(Semaphore::new(2)),
            last_req: Arc::new(Mutex::new(None)),
            pace_ms,
        })
    }

    pub fn root_url(&self) -> String {
        let root_enc = encode_rel_segments(&self.root_dir);
        if root_enc.is_empty() {
            self.base_url.clone()
        } else {
            format!("{}/{}", self.base_url, root_enc)
        }
    }

    pub fn build_url(&self, rel_path: &str, trailing_slash: bool) -> String {
        let root_enc = encode_rel_segments(&self.root_dir);
        let rel_enc = encode_rel_segments(rel_path);
        let mut out = self.base_url.clone();
        if !root_enc.is_empty() {
            out.push('/');
            out.push_str(&root_enc);
        }
        if !rel_enc.is_empty() {
            out.push('/');
            out.push_str(&rel_enc);
        }
        if trailing_slash && !out.ends_with('/') {
            out.push('/');
        }
        out
    }

    async fn pace(&self) {
        if self.pace_ms == 0 {
            return;
        }
        let mut guard = self.last_req.lock().await;
        if let Some(prev) = *guard {
            let elapsed = prev.elapsed();
            let target = Duration::from_millis(self.pace_ms);
            if elapsed < target {
                tokio::time::sleep(target - elapsed).await;
            }
        }
        *guard = Some(Instant::now());
    }

    async fn send_with_retry(
        &self,
        method: Method,
        url: &str,
        extra_headers: &[(&str, &str)],
        body: Option<Vec<u8>>,
    ) -> Result<reqwest::Response> {
        let _permit = self
            .semaphore
            .acquire()
            .await
            .map_err(|_| anyhow!("WebDAV 并发调度器已关闭"))?;

        let max_retries = 4u32;
        let mut attempt = 0u32;

        loop {
            self.pace().await;

            let mut req = self.http.request(method.clone(), url);
            if !self.auth_header.is_empty() {
                req = req.header("Authorization", &self.auth_header);
            }
            for (k, v) in extra_headers {
                req = req.header(*k, *v);
            }
            if let Some(ref payload) = body {
                req = req.body(payload.clone());
            }

            match req.send().await {
                Ok(resp) => {
                    let status = resp.status();
                    if status == StatusCode::UNAUTHORIZED {
                        return Err(anyhow!("账号或密码不对，请检查（坚果云需填写网页版生成的「应用密码」）"));
                    }
                    if status == StatusCode::TOO_MANY_REQUESTS
                        || status == StatusCode::SERVICE_UNAVAILABLE
                    {
                        attempt += 1;
                        if attempt > max_retries {
                            return Err(anyhow!(
                                "网盘请求过于频繁（{}），请稍后再试",
                                status.as_u16()
                            ));
                        }
                        let retry_secs = resp
                            .headers()
                            .get("Retry-After")
                            .and_then(|v| v.to_str().ok())
                            .and_then(|s| s.trim().parse::<u64>().ok())
                            .unwrap_or_else(|| if self.pace_ms == 0 { 1 } else { 2u64.pow(attempt) })
                            .min(30);
                        let sleep_dur = if self.pace_ms == 0 {
                            Duration::from_millis(60 * u64::from(attempt))
                        } else {
                            Duration::from_secs(retry_secs)
                        };
                        tokio::time::sleep(sleep_dur).await;
                        continue;
                    }
                    return Ok(resp);
                }
                Err(err) => {
                    attempt += 1;
                    if attempt > max_retries {
                        return Err(anyhow!("WebDAV 网络请求失败：{err}"));
                    }
                    let sleep_dur = if self.pace_ms == 0 {
                        Duration::from_millis(50)
                    } else {
                        Duration::from_secs(2u64.pow(attempt).min(16))
                    };
                    tokio::time::sleep(sleep_dur).await;
                }
            }
        }
    }

    pub async fn ensure_root_dir(&self) -> Result<bool> {
        let segs: Vec<&str> = self
            .root_dir
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if segs.is_empty() {
            return Ok(false);
        }
        let mut created = false;
        let mut cur = self.base_url.clone();
        for seg in segs {
            cur.push('/');
            cur.push_str(&urlencoding::encode(seg));
            let resp = self
                .send_with_retry(Method::from_bytes(b"MKCOL")?, &format!("{cur}/"), &[], None)
                .await?;
            match resp.status() {
                StatusCode::CREATED | StatusCode::OK | StatusCode::NO_CONTENT => created = true,
                StatusCode::METHOD_NOT_ALLOWED
                | StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::CONFLICT => {}
                s if s.is_success() => created = true,
                StatusCode::FORBIDDEN => {
                    // Some providers (e.g. Nutstore root) return 403 on MKCOL if dir already exists
                }
                other => {
                    return Err(anyhow!(
                        "创建远程目录 {} 失败（HTTP {}）",
                        self.root_dir,
                        other.as_u16()
                    ));
                }
            }
        }
        Ok(created)
    }

    pub async fn ensure_dir(&self, rel_dir: &str) -> Result<()> {
        let segs: Vec<&str> = rel_dir
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        let mut acc = String::new();
        for seg in segs {
            if !acc.is_empty() {
                acc.push('/');
            }
            acc.push_str(seg);
            let url = self.build_url(&acc, true);
            let resp = self
                .send_with_retry(Method::from_bytes(b"MKCOL")?, &url, &[], None)
                .await?;
            match resp.status() {
                StatusCode::CREATED
                | StatusCode::OK
                | StatusCode::NO_CONTENT
                | StatusCode::METHOD_NOT_ALLOWED
                | StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::CONFLICT => {}
                s if s.is_success() => {}
                other => {
                    return Err(anyhow!(
                        "创建 WebDAV 目录 /{acc} 失败（HTTP {}）",
                        other.as_u16()
                    ));
                }
            }
        }
        Ok(())
    }

    pub async fn test_connection(&self) -> Result<WebDavTestResult> {
        let started = Instant::now();
        let mut root_created = false;
        let entries = match self.propfind("", "1").await {
            Ok(list) => list,
            Err(first_err) => {
                // If root_dir doesn't exist yet, try creating it once then retry PROPFIND.
                let err_text = format!("{first_err:#}");
                if err_text.contains("404") || err_text.contains("不存在") {
                    root_created = self.ensure_root_dir().await?;
                    self.propfind("", "1").await?
                } else {
                    return Err(first_err);
                }
            }
        };
        Ok(WebDavTestResult {
            latency_ms: started.elapsed().as_millis() as u64,
            root_created,
            entries,
        })
    }

    pub async fn propfind(&self, rel_path: &str, depth: &str) -> Result<Vec<WebDavEntry>> {
        let url = self.build_url(rel_path, true);
        let xml_body = br#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getetag/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>"#
            .to_vec();

        let resp = self
            .send_with_retry(
                Method::from_bytes(b"PROPFIND")?,
                &url,
                &[
                    ("Depth", depth),
                    ("Content-Type", "application/xml; charset=utf-8"),
                ],
                Some(xml_body),
            )
            .await?;

        let status = resp.status();
        if status == StatusCode::NOT_FOUND {
            return Err(anyhow!("找不到这个同步文件夹（404），请检查网盘地址和文件夹名"));
        }
        if status == StatusCode::FORBIDDEN {
            return Err(anyhow!("没有权限访问该文件夹（403），请检查账号权限或应用密码"));
        }
        if status != StatusCode::MULTI_STATUS && !status.is_success() {
            return Err(anyhow!("无法读取网盘目录（状态码 {}），请检查网盘地址是否正确", status.as_u16()));
        }

        let text = resp.text().await?;
        let base_decoded_path = decode_href_path(&self.root_url());
        let target_decoded_path = decode_href_path(&url);
        parse_propfind_xml(&text, &base_decoded_path, &target_decoded_path)
    }

    pub async fn head(&self, rel_path: &str) -> Result<Option<WebDavHead>> {
        let url = self.build_url(rel_path, false);
        let resp = self.send_with_retry(Method::HEAD, &url, &[], None).await?;
        let status = resp.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(anyhow!(
                "HEAD {rel_path} 失败（HTTP {}）",
                status.as_u16()
            ));
        }
        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let content_length = resp
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<i64>().ok());
        Ok(Some(WebDavHead {
            etag,
            content_length,
        }))
    }

    pub async fn get_bytes(&self, rel_path: &str) -> Result<Option<(Vec<u8>, Option<String>)>> {
        let url = self.build_url(rel_path, false);
        let resp = self.send_with_retry(Method::GET, &url, &[], None).await?;
        let status = resp.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(anyhow!("下载 {rel_path} 失败（HTTP {}）", status.as_u16()));
        }
        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let bytes = resp.bytes().await?.to_vec();
        Ok(Some((bytes, etag)))
    }

    pub async fn put_bytes(
        &self,
        rel_path: &str,
        bytes: Vec<u8>,
        content_type: &str,
    ) -> Result<Option<String>> {
        let url = self.build_url(rel_path, false);
        let resp = self
            .send_with_retry(
                Method::PUT,
                &url,
                &[("Content-Type", content_type)],
                Some(bytes),
            )
            .await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(anyhow!("上传 {rel_path} 失败（HTTP {}）", status.as_u16()));
        }
        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        Ok(etag)
    }

    pub async fn delete(&self, rel_path: &str) -> Result<()> {
        let url = self.build_url(rel_path, false);
        let resp = self.send_with_retry(Method::DELETE, &url, &[], None).await?;
        let status = resp.status();
        if status == StatusCode::NOT_FOUND || status.is_success() {
            return Ok(());
        }
        Err(anyhow!("删除 {rel_path} 失败（HTTP {}）", status.as_u16()))
    }
}

fn parse_propfind_xml(
    xml: &str,
    root_path: &str,
    queried_path: &str,
) -> Result<Vec<WebDavEntry>> {
    let doc = roxmltree::Document::parse(xml)
        .map_err(|e| anyhow!("解析 WebDAV PROPFIND 响应失败：{e}"))?;
    let root_norm = root_path.trim_end_matches('/');
    let queried_norm = queried_path.trim_end_matches('/');
    let mut entries = Vec::new();

    for node in doc.descendants().filter(|n| n.is_element() && n.tag_name().name() == "response") {
        let Some(href_raw) = node
            .children()
            .find(|c| c.is_element() && c.tag_name().name() == "href")
            .and_then(|c| c.text())
        else {
            continue;
        };
        let href_decoded = decode_href_path(href_raw);
        let href_norm = href_decoded.trim_end_matches('/');
        // Skip the directory itself
        if href_norm == queried_norm {
            continue;
        }

        let mut is_dir = href_raw.ends_with('/');
        let mut size = 0i64;
        let mut etag = None;
        let mut last_modified = None;

        for propstat in node
            .children()
            .filter(|c| c.is_element() && c.tag_name().name() == "propstat")
        {
            let status_ok = propstat
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "status")
                .and_then(|c| c.text())
                .map(|t| t.contains(" 200 "))
                .unwrap_or(true);
            if !status_ok {
                continue;
            }
            if let Some(prop) = propstat
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "prop")
            {
                for field in prop.children().filter(|c| c.is_element()) {
                    match field.tag_name().name() {
                        "resourcetype" => {
                            if field
                                .children()
                                .any(|c| c.is_element() && c.tag_name().name() == "collection")
                            {
                                is_dir = true;
                            }
                        }
                        "getcontentlength" => {
                            if let Some(t) = field.text() {
                                if let Ok(v) = t.trim().parse::<i64>() {
                                    size = v;
                                }
                            }
                        }
                        "getetag" => {
                            if let Some(t) = field.text() {
                                let clean = t.trim();
                                if !clean.is_empty() {
                                    etag = Some(clean.to_string());
                                }
                            }
                        }
                        "getlastmodified" => {
                            if let Some(t) = field.text() {
                                let clean = t.trim();
                                if !clean.is_empty() {
                                    last_modified = Some(clean.to_string());
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        let rel = if !root_norm.is_empty() && href_norm.starts_with(root_norm) {
            href_norm[root_norm.len()..].trim_start_matches('/').to_string()
        } else {
            href_norm.trim_start_matches('/').to_string()
        };
        if rel.is_empty() {
            continue;
        }
        let name = rel.rsplit('/').next().unwrap_or(&rel).to_string();
        entries.push(WebDavEntry {
            name,
            rel_path: rel,
            is_dir,
            size,
            etag,
            last_modified,
        });
    }

    Ok(entries)
}
