/**
 * [INPUT]: depends on reqwest, tokio, sha2, base64, regex, serde_json, state::SipState, x_bookmarks, web_archive
 * [OUTPUT]: exports local CLI detector/runner (bird, xurl, tweethoarder, twitter-cli), official X API v2 OAuth 2.0 PKCE login/refresh/sync/unbookmark, JSON file importer, and external link readability archiver
 * [POS]: Multi-source synchronization engine powering X Bookmarks in ext/sip-native
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::state::SipState;
use crate::x_bookmarks::{
    self, ensure_x_tables, ingest_bookmarks, load_x_sync_settings, mark_unbookmark_done,
    mark_unbookmark_failed, parse_bookmarks_json, parse_x_api_v2_response, save_x_sync_settings,
    XBookmarkInput,
};
use anyhow::{anyhow, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

pub const X_OAUTH_PORT: u16 = 41938;
pub const X_OAUTH_REDIRECT_URI: &str = "http://127.0.0.1:41938/x-callback";

static RE_SCRIPT_STYLE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?is)<(script|style|noscript|svg|nav|footer|header|aside)[^>]*>.*?</\1>").unwrap());
static RE_ARTICLE_TAG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?is)<(article|main)\b[^>]*>(.*?)</\1>").unwrap());
static RE_BODY_TAG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?is)<body\b[^>]*>(.*?)</body>").unwrap());
static RE_TITLE_TAG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap());
static RE_ANSI_ESCAPE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]").unwrap());

fn strip_ansi(s: &str) -> String {
    RE_ANSI_ESCAPE.replace_all(s, "").trim().to_string()
}

fn friendly_cli_error(tool: &str, raw_detail: &str) -> String {
    let clean = strip_ansi(raw_detail);
    let low = clean.to_ascii_lowercase();
    if tool == "xurl"
        && (low.contains("noauthmethod")
            || low.contains("no authentication method")
            || low.contains("could not resolve your user id"))
    {
        return "xurl 尚未完成登录授权。请先在终端执行 `xurl auth oauth2` 完成认证，或改用「浏览器剪藏扩展 / JSON 导入 / 官方 X API 授权」。".to_string();
    }
    if tool == "twitter-cli"
        && (low.contains("not_authenticated") || low.contains("no twitter cookies found"))
    {
        return "twitter-cli 未检测到 X 登录 Cookie（需要已在 Chrome/Arc 等浏览器登录 x.com，或配置 X 登录凭证）。".to_string();
    }
    format!(
        "{tool} 执行失败：{}",
        clean.chars().take(300).collect::<String>()
    )
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalXCliStatus {
    pub bird: Option<String>,
    pub xurl: Option<String>,
    pub tweethoarder: Option<String>,
    pub twitter_cli: Option<String>,
    pub install_commands: HashMap<String, String>,
}

#[derive(Clone, Debug, Default)]
struct OAuthPending {
    state_token: String,
    code_verifier: String,
    client_id: String,
    status: String, // waiting | done | error
    message: String,
    username: String,
}

static OAUTH_FLOW: Lazy<Mutex<OAuthPending>> = Lazy::new(|| Mutex::new(OAuthPending::default()));

fn candidate_bin_dirs() -> Vec<PathBuf> {
    let mut dirs_list = Vec::new();
    if let Ok(path_env) = std::env::var("PATH") {
        for p in std::env::split_paths(&path_env) {
            dirs_list.push(p);
        }
    }
    for fixed in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        dirs_list.push(PathBuf::from(fixed));
    }
    if let Some(home) = dirs::home_dir() {
        for rel in [
            ".local/bin",
            ".bun/bin",
            ".cargo/bin",
            "go/bin",
            ".npm-global/bin",
            ".volta/bin",
            ".asdf/shims",
            ".mise/shims",
        ] {
            dirs_list.push(home.join(rel));
        }
        // Include all nvm node bins (newest version first) so global npm tools are always discoverable
        let nvm_versions = home.join(".nvm/versions/node");
        if let Ok(entries) = std::fs::read_dir(&nvm_versions) {
            let mut vers: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path().join("bin"))
                .filter(|p| p.is_dir())
                .collect();
            vers.sort_by(|a, b| b.cmp(a));
            dirs_list.extend(vers);
        }
    }
    dirs_list
}

fn find_bin(name: &str) -> Option<String> {
    for dir in candidate_bin_dirs() {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p.to_string_lossy().into_owned());
        }
    }
    None
}

fn enriched_path_env() -> String {
    let mut seen = HashSet::new();
    let mut parts = Vec::new();
    for d in candidate_bin_dirs() {
        let s = d.to_string_lossy().into_owned();
        if !s.is_empty() && seen.insert(s.clone()) {
            parts.push(s);
        }
    }
    parts.join(":")
}

fn resolve_cli_install_plan(tool: &str) -> Result<(String, Vec<String>, String)> {
    match tool {
        "bird" => {
            // Note: steipete/homebrew-tap removed the `bird` formula (replaced by `birdclaw`),
            // while `@steipete/bird` remains the official npm/bun package providing the `bird` binary.
            if let Some(npm) = find_bin("npm") {
                Ok((
                    npm,
                    vec!["install".into(), "-g".into(), "@steipete/bird".into()],
                    "npm install -g @steipete/bird".into(),
                ))
            } else if let Some(bun) = find_bin("bun") {
                Ok((
                    bun,
                    vec!["install".into(), "-g".into(), "@steipete/bird".into()],
                    "bun install -g @steipete/bird".into(),
                ))
            } else {
                Err(anyhow!(
                    "未检测到 npm 或 bun，请先安装 Node.js（或 Bun）后执行 npm install -g @steipete/bird"
                ))
            }
        }
        "xurl" => {
            if let Some(npm) = find_bin("npm") {
                Ok((
                    npm,
                    vec!["install".into(), "-g".into(), "@xdevplatform/xurl".into()],
                    "npm install -g @xdevplatform/xurl".into(),
                ))
            } else if let Some(bun) = find_bin("bun") {
                Ok((
                    bun,
                    vec!["install".into(), "-g".into(), "@xdevplatform/xurl".into()],
                    "bun install -g @xdevplatform/xurl".into(),
                ))
            } else if let Some(brew) = find_bin("brew") {
                Ok((
                    brew,
                    vec![
                        "install".into(),
                        "--cask".into(),
                        "xdevplatform/tap/xurl".into(),
                    ],
                    "brew install --cask xdevplatform/tap/xurl".into(),
                ))
            } else if let Some(go) = find_bin("go") {
                Ok((
                    go,
                    vec![
                        "install".into(),
                        "github.com/xdevplatform/xurl@latest".into(),
                    ],
                    "go install github.com/xdevplatform/xurl@latest".into(),
                ))
            } else {
                Err(anyhow!(
                    "未检测到 npm / bun / Homebrew / go，请先安装 Node.js 后执行 npm install -g @xdevplatform/xurl"
                ))
            }
        }
        "twitter-cli" => {
            if let Some(uv) = find_bin("uv") {
                Ok((
                    uv,
                    vec!["tool".into(), "install".into(), "twitter-cli".into()],
                    "uv tool install twitter-cli".into(),
                ))
            } else if let Some(pipx) = find_bin("pipx") {
                Ok((
                    pipx,
                    vec!["install".into(), "twitter-cli".into()],
                    "pipx install twitter-cli".into(),
                ))
            } else {
                Err(anyhow!(
                    "未检测到 uv 或 pipx，请先安装 uv 后执行 uv tool install twitter-cli"
                ))
            }
        }
        _ => Err(anyhow!("不支持自动安装的 CLI 工具：{tool}")),
    }
}

pub fn detect_local_x_clis() -> LocalXCliStatus {
    let mut install_commands = HashMap::new();
    install_commands.insert(
        "bird".into(),
        resolve_cli_install_plan("bird")
            .map(|(_, _, display)| display)
            .unwrap_or_else(|_| "npm install -g @steipete/bird".into()),
    );
    install_commands.insert(
        "xurl".into(),
        resolve_cli_install_plan("xurl")
            .map(|(_, _, display)| display)
            .unwrap_or_else(|_| "npm install -g @xdevplatform/xurl".into()),
    );
    install_commands.insert(
        "twitter-cli".into(),
        resolve_cli_install_plan("twitter-cli")
            .map(|(_, _, display)| display)
            .unwrap_or_else(|_| "uv tool install twitter-cli".into()),
    );
    LocalXCliStatus {
        bird: find_bin("bird"),
        xurl: find_bin("xurl"),
        tweethoarder: find_bin("tweethoarder"),
        twitter_cli: find_bin("twitter-cli").or_else(|| find_bin("twitter")),
        install_commands,
    }
}

pub fn install_local_x_cli(tool: &str) -> Result<Value> {
    let (bin, args, display_cmd) = resolve_cli_install_plan(tool)?;
    let output = std::process::Command::new(&bin)
        .env("PATH", enriched_path_env())
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .args(&args)
        .output()
        .map_err(|e| anyhow!("无法启动安装程序（{display_cmd}）：{e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = strip_ansi(if !stderr.is_empty() { &stderr } else { &stdout });
        return Err(anyhow!(
            "安装 {tool} 失败（{display_cmd}）：{}",
            detail.chars().take(320).collect::<String>()
        ));
    }

    let clis = detect_local_x_clis();
    let bin_path = match tool {
        "bird" => clis.bird.clone(),
        "xurl" => clis.xurl.clone(),
        "twitter-cli" => clis.twitter_cli.clone(),
        _ => None,
    };

    Ok(json!({
        "ok": true,
        "tool": tool,
        "command": display_cmd,
        "binPath": bin_path,
        "clis": clis,
        "output": stdout.chars().rev().take(240).collect::<String>().chars().rev().collect::<String>(),
    }))
}

pub fn sync_via_local_cli(
    state: &SipState,
    tool: &str,
    limit: Option<usize>,
    folder_id: Option<&str>,
) -> Result<Value> {
    let clis = detect_local_x_clis();
    let chosen = match tool {
        "bird" => ("bird", clis.bird.clone()),
        "xurl" => ("xurl", clis.xurl.clone()),
        "twitter-cli" => ("twitter-cli", clis.twitter_cli.clone()),
        _ => {
            if clis.bird.is_some() {
                ("bird", clis.bird.clone())
            } else if clis.xurl.is_some() {
                ("xurl", clis.xurl.clone())
            } else if clis.twitter_cli.is_some() {
                ("twitter-cli", clis.twitter_cli.clone())
            } else {
                ("none", None)
            }
        }
    };

    let Some(bin) = chosen.1 else {
        return Err(anyhow!(
            "未检测到可用的本机 X CLI（bird / xurl / twitter-cli）。可先安装 @steipete/bird 或官方 xurl，或直接使用乔木剪藏扩展自动同步。"
        ));
    };

    let n = limit.unwrap_or(60).clamp(1, 500);
    let mut cmd = std::process::Command::new(&bin);
    cmd.env("PATH", enriched_path_env());
    match chosen.0 {
        "bird" => {
            cmd.arg("bookmarks");
            if let Some(fid) = folder_id.map(str::trim).filter(|s| !s.is_empty()) {
                cmd.args(["--folder-id", fid]);
            }
            if limit.is_none() {
                cmd.arg("--all");
            } else {
                cmd.args(["-n", &n.to_string()]);
            }
            cmd.arg("--json");
        }
        "xurl" => {
            cmd.args(["bookmarks", "-n", &n.min(100).to_string()]);
        }
        "twitter-cli" => {
            if let Some(fid) = folder_id.map(str::trim).filter(|s| !s.is_empty()) {
                cmd.args(["bookmarks", "folders", fid, "--json", "--max", &n.to_string()]);
            } else {
                cmd.args(["bookmarks", "--json", "--max", &n.to_string()]);
            }
        }
        _ => return Err(anyhow!("不支持的 CLI 工具：{tool}")),
    }

    // If Sip already holds a local X cookie (e.g. from one-click login), pass it along so
    // bird / twitter-cli can authenticate without scraping Chrome Keychain.
    if let Some(raw_cookie) = state
        .local_keys
        .lock()
        .get("social_x_cookie")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        let mut auth_token = String::new();
        let mut ct0 = String::new();
        if raw_cookie.contains('=') {
            for part in raw_cookie.split(|c| c == ';' || c == '\n') {
                if let Some((k, v)) = part.trim().split_once('=') {
                    let key = k.trim().to_ascii_lowercase();
                    let val = v.trim().trim_matches('"');
                    if key == "auth_token" {
                        auth_token = val.to_string();
                    } else if key == "ct0" {
                        ct0 = val.to_string();
                    }
                }
            }
        } else {
            auth_token = raw_cookie.clone();
        }
        if chosen.0 == "twitter-cli" {
            if raw_cookie.contains('=') {
                cmd.env("TWITTER_COOKIE_STRING", &raw_cookie);
            }
            if !auth_token.is_empty() {
                cmd.env("TWITTER_AUTH_TOKEN", &auth_token);
            }
            if !ct0.is_empty() {
                cmd.env("TWITTER_CT0", &ct0);
            }
        } else if chosen.0 == "bird" {
            if !auth_token.is_empty() {
                cmd.env("AUTH_TOKEN", &auth_token);
            }
            if !ct0.is_empty() {
                cmd.env("CT0", &ct0);
            }
        }
    }

    let output = cmd.output().map_err(|e| anyhow!("启动 {} 失败：{e}", chosen.0))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = if !stderr.is_empty() { &stderr } else { &stdout };
        return Err(anyhow!("{}", friendly_cli_error(chosen.0, detail)));
    }

    let parsed_json: Value = serde_json::from_str(&stdout).map_err(|e| {
        anyhow!(
            "{} 输出不是合法 JSON（请确认已登录授权）：{e}",
            chosen.0
        )
    })?;
    if parsed_json.get("ok") == Some(&Value::Bool(false)) {
        let err_msg = parsed_json
            .pointer("/error/message")
            .or_else(|| parsed_json.pointer("/error/code"))
            .and_then(Value::as_str)
            .unwrap_or("CLI 返回未授权或失败状态");
        return Err(anyhow!("{}", friendly_cli_error(chosen.0, err_msg)));
    }
    let items = parse_bookmarks_json(&parsed_json, chosen.0);
    let mut res = ingest_bookmarks(state, &items, chosen.0, None)?;
    if let Some(obj) = res.as_object_mut() {
        obj.insert("cli".into(), json!(chosen.0));
        obj.insert("fetched".into(), json!(items.len()));
    }
    Ok(res)
}

pub fn try_unbookmark_via_cli(tweet_id: &str) -> Option<Result<String>> {
    let clis = detect_local_x_clis();
    let (tool, bin) = if let Some(b) = clis.xurl {
        ("xurl", b)
    } else if let Some(b) = clis.bird {
        ("bird", b)
    } else {
        return None;
    };

    let output = std::process::Command::new(&bin)
        .env("PATH", enriched_path_env())
        .args(["unbookmark", tweet_id])
        .output();

    match output {
        Ok(out) if out.status.success() => Some(Ok(tool.to_string())),
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Some(Err(anyhow!(
                "{tool} unbookmark 失败：{}",
                err.chars().take(200).collect::<String>()
            )))
        }
        Err(e) => Some(Err(anyhow!("启动 {tool} 失败：{e}"))),
    }
}

pub fn import_bookmarks_from_json_file(state: &SipState, file_path: &str) -> Result<Value> {
    let p = Path::new(file_path.trim());
    if !p.is_file() {
        return Err(anyhow!("文件不存在：{file_path}"));
    }
    let text = std::fs::read_to_string(p).map_err(|e| anyhow!("读取文件失败：{e}"))?;
    let raw: Value = serde_json::from_str(&text)
        .map_err(|e| anyhow!("JSON 解析失败（请确认导出文件格式）：{e}"))?;
    let items = parse_bookmarks_json(&raw, "json_import");
    if items.is_empty() {
        return Err(anyhow!(
            "未在 JSON 中识别出可导入的 X 书签（支持 Clipper / bird / xurl / twitter-web-exporter / xarchive / qiaomu-x-helper 格式）"
        ));
    }
    let mut res = ingest_bookmarks(state, &items, "json_import", None)?;
    if let Some(obj) = res.as_object_mut() {
        obj.insert("parsed".into(), json!(items.len()));
        obj.insert("filePath".into(), json!(p.to_string_lossy()));
    }
    Ok(res)
}

// ── Official X API v2 (BYO Client ID + OAuth 2.0 PKCE) ────────────────────────

fn random_url_token(seed_tag: &str) -> String {
    let mut bytes = Vec::with_capacity(48);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    bytes.extend_from_slice(&nanos.to_le_bytes());
    bytes.extend_from_slice(seed_tag.as_bytes());
    let pid = std::process::id();
    bytes.extend_from_slice(&pid.to_le_bytes());
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        let mut r = [0u8; 32];
        if std::io::Read::read_exact(&mut f, &mut r).is_ok() {
            bytes.extend_from_slice(&r);
        }
    }
    let digest = Sha256::digest(&bytes);
    let digest2 = Sha256::digest([digest.as_slice(), seed_tag.as_bytes()].concat());
    URL_SAFE_NO_PAD.encode([digest.as_slice(), &digest2[..16]].concat())
}

pub fn get_oauth_flow_status() -> Value {
    let f = OAUTH_FLOW.lock();
    json!({
        "status": f.status,
        "message": f.message,
        "username": f.username,
    })
}

pub fn start_x_oauth_pkce(state: Arc<SipState>, client_id: &str) -> Result<Value> {
    let cid = client_id.trim().to_string();
    if cid.is_empty() {
        return Err(anyhow!("请先填写你的 X Developer App Client ID"));
    }
    save_x_sync_settings(&state, &json!({ "apiClientId": cid }))?;

    let state_token = random_url_token("x-oauth-state");
    let code_verifier = random_url_token("x-oauth-pkce-verifier");
    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_hash);

    {
        let mut f = OAUTH_FLOW.lock();
        f.state_token = state_token.clone();
        f.code_verifier = code_verifier.clone();
        f.client_id = cid.clone();
        f.status = "waiting".into();
        f.message = "请在打开的浏览器中完成 X 授权…".into();
        f.username.clear();
    }

    let scopes = "tweet.read users.read bookmark.read bookmark.write offline.access";
    let auth_url = format!(
        "https://x.com/i/oauth2/authorize?response_type=code&client_id={}&redirect_uri={}&scope={}&state={}&code_challenge={}&code_challenge_method=S256",
        urlencoding::encode(&cid),
        urlencoding::encode(X_OAUTH_REDIRECT_URI),
        urlencoding::encode(scopes),
        urlencoding::encode(&state_token),
        urlencoding::encode(&code_challenge),
    );

    let st_clone = Arc::clone(&state);
    let expected_state = state_token.clone();
    let verifier_clone = code_verifier.clone();
    let cid_clone = cid.clone();

    state.rt.spawn(async move {
        let listener = match TcpListener::bind(("127.0.0.1", X_OAUTH_PORT)).await {
            Ok(l) => l,
            Err(e) => {
                let mut f = OAUTH_FLOW.lock();
                f.status = "error".into();
                f.message = format!("无法监听本机回调端口 {X_OAUTH_PORT}：{e}");
                return;
            }
        };

        let accept_res = tokio::time::timeout(Duration::from_secs(300), listener.accept()).await;
        let Ok(Ok((mut stream, _))) = accept_res else {
            let mut f = OAUTH_FLOW.lock();
            if f.status == "waiting" {
                f.status = "error".into();
                f.message = "等待 X 授权回调超时（5 分钟）".into();
            }
            return;
        };

        let mut buf = [0u8; 4096];
        let n = stream.read(&mut buf).await.unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let path = req
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .unwrap_or("");
        let query = path.split_once('?').map(|(_, q)| q).unwrap_or("");
        let mut params_map: HashMap<String, String> = HashMap::new();
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                params_map.insert(
                    k.to_string(),
                    urlencoding::decode(v)
                        .map(|s| s.into_owned())
                        .unwrap_or_else(|_| v.to_string()),
                );
            }
        }

        let reply_html = |ok: bool, msg: &str| -> String {
            let color = if ok { "#16A34A" } else { "#DC2626" };
            let title = if ok { "Sip 已连接 X 书签" } else { "X 授权未完成" };
            let body = format!(
                "<!doctype html><html><head><meta charset='utf-8'><title>{title}</title></head><body style='font-family:-apple-system,sans-serif;max-width:460px;margin:80px auto;padding:24px;color:#181715;'><h2 style='color:{color};'>{title}</h2><p style='line-height:1.6;color:#555;'>{msg}</p><p style='font-size:13px;color:#888;'>你可以关闭此浏览器标签页并回到 Sip。</p></body></html>"
            );
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
        };

        if let Some(err) = params_map.get("error") {
            let desc = params_map.get("error_description").cloned().unwrap_or_default();
            let msg = format!("X 拒绝或取消授权：{err} {desc}");
            let _ = stream.write_all(reply_html(false, &msg).as_bytes()).await;
            let mut f = OAUTH_FLOW.lock();
            f.status = "error".into();
            f.message = msg;
            return;
        }

        if params_map.get("state").map(String::as_str) != Some(expected_state.as_str()) {
            let msg = "OAuth state 校验失败，请回到 Sip 重新发起授权。";
            let _ = stream.write_all(reply_html(false, msg).as_bytes()).await;
            let mut f = OAUTH_FLOW.lock();
            f.status = "error".into();
            f.message = msg.into();
            return;
        }

        let Some(code) = params_map.get("code") else {
            let msg = "回调缺少授权 code。";
            let _ = stream.write_all(reply_html(false, msg).as_bytes()).await;
            let mut f = OAUTH_FLOW.lock();
            f.status = "error".into();
            f.message = msg.into();
            return;
        };

        match exchange_x_oauth_code(&st_clone, &cid_clone, code, &verifier_clone).await {
            Ok(username) => {
                let msg = format!("已成功连接账号 @{username}，现在可以在 Sip 中自动同步与管理 X 书签。");
                let _ = stream.write_all(reply_html(true, &msg).as_bytes()).await;
                let mut f = OAUTH_FLOW.lock();
                f.status = "done".into();
                f.username = username;
                f.message = msg;
            }
            Err(e) => {
                let msg = format!("换取 X 访问令牌失败：{e}");
                let _ = stream.write_all(reply_html(false, &msg).as_bytes()).await;
                let mut f = OAUTH_FLOW.lock();
                f.status = "error".into();
                f.message = msg;
            }
        }
    });

    Ok(json!({
        "ok": true,
        "authUrl": auth_url,
        "redirectUri": X_OAUTH_REDIRECT_URI,
    }))
}

async fn exchange_x_oauth_code(
    state: &SipState,
    client_id: &str,
    code: &str,
    code_verifier: &str,
) -> Result<String> {
    let resp = state
        .http
        .post("https://api.x.com/2/oauth2/token")
        .form(&[
            ("code", code),
            ("grant_type", "authorization_code"),
            ("client_id", client_id),
            ("redirect_uri", X_OAUTH_REDIRECT_URI),
            ("code_verifier", code_verifier),
        ])
        .send()
        .await?;
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        return Err(anyhow!(
            "HTTP {status}: {}",
            body.get("error_description")
                .or_else(|| body.get("error"))
                .and_then(Value::as_str)
                .unwrap_or("token exchange failed")
        ));
    }

    let access_token = body
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("响应缺少 access_token"))?;
    let refresh_token = body
        .get("refresh_token")
        .and_then(Value::as_str)
        .unwrap_or("");
    let expires_in = body.get("expires_in").and_then(Value::as_i64).unwrap_or(7200);
    let expires_at = chrono::Utc::now().timestamp() + expires_in - 120;

    state.set_local_api_key("x_oauth_access_token", access_token)?;
    if !refresh_token.is_empty() {
        state.set_local_api_key("x_oauth_refresh_token", refresh_token)?;
    }
    state.set_local_api_key("x_oauth_expires_at", &expires_at.to_string())?;

    // Fetch /2/users/me
    let me_resp = state
        .http
        .get("https://api.x.com/2/users/me")
        .bearer_auth(access_token)
        .send()
        .await?;
    let me: Value = me_resp.json().await.unwrap_or_else(|_| json!({}));
    let uid = me
        .pointer("/data/id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let username = me
        .pointer("/data/username")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    save_x_sync_settings(
        state,
        &json!({
            "apiUserId": uid,
            "apiUsername": username,
        }),
    )?;
    Ok(username)
}

pub fn disconnect_x_oauth(state: &SipState) -> Result<()> {
    let _ = state.set_local_api_key("x_oauth_access_token", "");
    let _ = state.set_local_api_key("x_oauth_refresh_token", "");
    let _ = state.set_local_api_key("x_oauth_expires_at", "");
    let _ = save_x_sync_settings(state, &json!({ "apiUserId": "", "apiUsername": "" }));
    Ok(())
}

async fn ensure_fresh_x_api_token(state: &SipState) -> Result<(String, String, String)> {
    let settings = load_x_sync_settings(state);
    let (access, refresh, exp) = {
        let keys = state.local_keys.lock();
        (
            keys.get("x_oauth_access_token").cloned().unwrap_or_default(),
            keys.get("x_oauth_refresh_token").cloned().unwrap_or_default(),
            keys.get("x_oauth_expires_at")
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0),
        )
    };
    if access.trim().is_empty() {
        return Err(anyhow!("尚未授权连接官方 X API v2"));
    }
    let now = chrono::Utc::now().timestamp();
    let token = if exp > 0 && now >= exp && !refresh.trim().is_empty() && !settings.api_client_id.is_empty() {
        let resp = state
            .http
            .post("https://api.x.com/2/oauth2/token")
            .form(&[
                ("refresh_token", refresh.as_str()),
                ("grant_type", "refresh_token"),
                ("client_id", settings.api_client_id.as_str()),
            ])
            .send()
            .await?;
        if resp.status().is_success() {
            let body: Value = resp.json().await.unwrap_or_else(|_| json!({}));
            if let Some(new_access) = body.get("access_token").and_then(Value::as_str) {
                let expires_in = body.get("expires_in").and_then(Value::as_i64).unwrap_or(7200);
                let _ = state.set_local_api_key("x_oauth_access_token", new_access);
                if let Some(new_ref) = body.get("refresh_token").and_then(Value::as_str) {
                    let _ = state.set_local_api_key("x_oauth_refresh_token", new_ref);
                }
                let _ = state.set_local_api_key(
                    "x_oauth_expires_at",
                    &(chrono::Utc::now().timestamp() + expires_in - 120).to_string(),
                );
                new_access.to_string()
            } else {
                access
            }
        } else {
            access
        }
    } else {
        access
    };

    let uid = if !settings.api_user_id.is_empty() {
        settings.api_user_id
    } else {
        let me: Value = state
            .http
            .get("https://api.x.com/2/users/me")
            .bearer_auth(&token)
            .send()
            .await?
            .json()
            .await?;
        let id = me
            .pointer("/data/id")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow!("无法获取当前 X 用户 ID"))?
            .to_string();
        let uname = me
            .pointer("/data/username")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let _ = save_x_sync_settings(state, &json!({ "apiUserId": id, "apiUsername": uname }));
        id
    };
    Ok((token, uid, settings.api_username))
}

pub async fn sync_via_x_api_v2(state: &SipState, max_pages: usize) -> Result<Value> {
    ensure_x_tables(state)?;
    let (token, uid, username) = ensure_fresh_x_api_token(state).await?;

    // Known IDs for early-stop to minimize Pay-Per-Use read cost
    let known_ids: HashSet<String> = {
        let db = state.rss_db.lock();
        let mut stmt = db
            .conn()
            .prepare("SELECT tweet_id FROM x_bookmarks_meta")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.filter_map(|r| r.ok()).collect()
    };

    // Optional: fetch bookmark folders (best-effort; requires X Premium on some accounts)
    let mut folder_tweet_map: HashMap<String, (String, String)> = HashMap::new();
    if let Ok(resp) = state
        .http
        .get(format!("https://api.x.com/2/users/{uid}/bookmarks/folders"))
        .bearer_auth(&token)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(v) = resp.json::<Value>().await {
                if let Some(folders) = v.get("data").and_then(Value::as_array) {
                    for f in folders.iter().take(20) {
                        let fid = f.get("id").and_then(Value::as_str).unwrap_or("");
                        let fname = f.get("name").and_then(Value::as_str).unwrap_or("");
                        if fid.is_empty() || fname.is_empty() {
                            continue;
                        }
                        if let Ok(fr) = state
                            .http
                            .get(format!(
                                "https://api.x.com/2/users/{uid}/bookmarks/folders/{fid}"
                            ))
                            .bearer_auth(&token)
                            .send()
                            .await
                        {
                            if let Ok(fv) = fr.json::<Value>().await {
                                if let Some(arr) = fv.get("data").and_then(Value::as_array) {
                                    for item in arr {
                                        if let Some(tid) = item.get("id").and_then(Value::as_str) {
                                            folder_tweet_map.insert(
                                                tid.to_string(),
                                                (fid.to_string(), fname.to_string()),
                                            );
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut all_items: Vec<XBookmarkInput> = Vec::new();
    let mut next_token: Option<String> = None;
    let pages_limit = max_pages.clamp(1, 10);

    for _ in 0..pages_limit {
        let mut url = format!(
            "https://api.x.com/2/users/{uid}/bookmarks?max_results=100&tweet.fields=id,text,note_tweet,created_at,author_id,entities,attachments,referenced_tweets,public_metrics&expansions=author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id&user.fields=name,username,profile_image_url&media.fields=url,preview_image_url,type,alt_text,variants"
        );
        if let Some(ref pt) = next_token {
            url.push_str("&pagination_token=");
            url.push_str(&urlencoding::encode(pt));
        }

        let resp = state.http.get(&url).bearer_auth(&token).send().await?;
        let status = resp.status();
        let body: Value = resp.json().await.unwrap_or_else(|_| json!({}));
        if !status.is_success() {
            let detail = body
                .get("detail")
                .or_else(|| body.get("title"))
                .and_then(Value::as_str)
                .unwrap_or("X API 请求失败");
            return Err(anyhow!("X API v2 HTTP {status}: {detail}"));
        }

        let mut page_items = parse_x_api_v2_response(
            &body,
            if username.is_empty() { None } else { Some(username.as_str()) },
            "x_api_v2",
        );

        let mut hit_known = false;
        for it in &mut page_items {
            if let Some((fid, fname)) = folder_tweet_map.get(&it.tweet_id) {
                it.folder_id = Some(fid.clone());
                it.folder_name = Some(fname.clone());
            }
            if known_ids.contains(&it.tweet_id) {
                hit_known = true;
            }
        }
        all_items.extend(page_items);

        next_token = body
            .pointer("/meta/next_token")
            .and_then(Value::as_str)
            .map(str::to_string);
        if next_token.is_none() || (hit_known && pages_limit <= 2) {
            break;
        }
    }

    let mut res = ingest_bookmarks(
        state,
        &all_items,
        "x_api_v2",
        if username.is_empty() { None } else { Some(username.as_str()) },
    )?;
    if let Some(obj) = res.as_object_mut() {
        obj.insert("fetched".into(), json!(all_items.len()));
    }
    Ok(res)
}

pub async fn unbookmark_via_x_api_v2(state: &SipState, tweet_id: &str) -> Result<()> {
    let (token, uid, _) = ensure_fresh_x_api_token(state).await?;
    let resp = state
        .http
        .delete(format!(
            "https://api.x.com/2/users/{uid}/bookmarks/{}",
            tweet_id.trim()
        ))
        .bearer_auth(&token)
        .send()
        .await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(anyhow!(
            "X API v2 取消书签失败 HTTP {status}: {}",
            text.chars().take(180).collect::<String>()
        ));
    }
    Ok(())
}

/// Unified delete + optional immediate remote unbookmark (X API v2 → CLI → fallback queue for Clipper).
pub async fn delete_and_maybe_unbookmark(
    state: &SipState,
    article_or_tweet_id: &str,
    also_unbookmark_remote: bool,
) -> Result<Value> {
    let (tweet_id, _acc, _title) =
        x_bookmarks::delete_x_bookmark_local(state, article_or_tweet_id, also_unbookmark_remote)?;

    if !also_unbookmark_remote {
        return Ok(json!({
            "ok": true,
            "tweetId": tweet_id,
            "remoteStatus": "local_only",
            "message": "已从 Sip 移除并加入忽略列表，后续同步不会重复导入",
        }));
    }

    // 1. Try Official X API v2 if connected
    let has_api = state
        .local_keys
        .lock()
        .get("x_oauth_access_token")
        .is_some_and(|s| !s.trim().is_empty());
    if has_api {
        match unbookmark_via_x_api_v2(state, &tweet_id).await {
            Ok(()) => {
                let _ = mark_unbookmark_done(state, &tweet_id);
                return Ok(json!({
                    "ok": true,
                    "tweetId": tweet_id,
                    "remoteStatus": "removed_via_api",
                    "message": "已从 Sip 移除，并通过 X API v2 同步取消 X 端书签",
                }));
            }
            Err(e) => {
                let _ = mark_unbookmark_failed(state, &tweet_id, &e.to_string());
            }
        }
    }

    // 2. Try local CLI (xurl / bird) if installed
    if let Some(cli_res) = try_unbookmark_via_cli(&tweet_id) {
        match cli_res {
            Ok(tool) => {
                let _ = mark_unbookmark_done(state, &tweet_id);
                return Ok(json!({
                    "ok": true,
                    "tweetId": tweet_id,
                    "remoteStatus": format!("removed_via_{tool}"),
                    "message": format!("已从 Sip 移除，并通过 {tool} 同步取消 X 端书签"),
                }));
            }
            Err(e) => {
                let _ = mark_unbookmark_failed(state, &tweet_id, &e.to_string());
            }
        }
    }

    // 3. Keep queued for qiaomu-clipper Chrome extension next time user opens X
    Ok(json!({
        "ok": true,
        "tweetId": tweet_id,
        "remoteStatus": "queued_for_extension",
        "message": "已从 Sip 移除；取消 X 端书签已加入队列，下次在浏览器打开 X 时将由乔木剪藏自动执行",
    }))
}

/// Fetches the linked external web article of an X bookmark, appends readable HTML to the bookmark,
/// and creates a single-file offline HTML archive with inlined images.
pub async fn enrich_x_bookmark_external_link(state: &SipState, article_id: &str) -> Result<Value> {
    let url = x_bookmarks::get_x_bookmark_external_url(state, article_id)?
        .ok_or_else(|| anyhow!("这条书签没有可抓取的外部网页链接"))?;

    let resp = state
        .http
        .get(&url)
        .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")
        .send()
        .await
        .map_err(|e| anyhow!("拉取外链网页失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(anyhow!("外链网页返回 HTTP {}", resp.status()));
    }
    let raw_html = resp.text().await?;
    let page_title = RE_TITLE_TAG
        .captures(&raw_html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .unwrap_or_else(|| url.clone());

    let stripped = RE_SCRIPT_STYLE.replace_all(&raw_html, "");
    let main_fragment = RE_ARTICLE_TAG
        .captures(&stripped)
        .and_then(|c| c.get(2))
        .or_else(|| RE_BODY_TAG.captures(&stripped).and_then(|c| c.get(1)))
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| stripped.into_owned());

    let clipped: String = main_fragment.chars().take(60_000).collect();

    let existing_html = state
        .rss_db
        .lock()
        .get_article(article_id)?
        .and_then(|a| a.content_html)
        .unwrap_or_default();

    let marker = "<!-- sip:x-external-article -->";
    let base_html = existing_html
        .split(marker)
        .next()
        .unwrap_or(&existing_html);

    let merged_html = format!(
        "{base_html}\n{marker}\n<hr/>\n<h2>关联外链全文 · {}</h2>\n<p><a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\">{}</a></p>\n<div class=\"x-external-article\">{clipped}</div>",
        page_title.replace('<', "&lt;").replace('>', "&gt;"),
        url.replace('"', "&quot;"),
        url.replace('<', "&lt;"),
    );

    state.rss_db.lock().update_article_versions(
        article_id,
        Some(&merged_html),
        None,
        None,
        None,
    )?;

    let archive = crate::web_archive::archive_article_offline(state, article_id).await.ok();
    let updated = state.rss_db.lock().get_article(article_id)?;

    Ok(json!({
        "ok": true,
        "url": url,
        "pageTitle": page_title,
        "archive": archive,
        "article": updated,
    }))
}
