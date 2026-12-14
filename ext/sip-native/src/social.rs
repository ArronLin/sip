/**
 * [INPUT]: depends on state::SipState, rss_db::{PersonalFeed, RssArticle}, rss_api::{parse_feed_xml, sha256_short}, x_client, reqwest, regex, serde_json, chrono
 * [OUTPUT]: exports X / Weibo / Bluesky / RSSHub social target resolver, live person search, tiered direct/Cookie/RSSHub fetchers, credential & circuit-breaker management, and connection test
 * [POS]: Native social subscription engine in ext/sip-native unifying micro-posts into Sip's local RSS/Knowledge pipeline
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::rss_api::{parse_feed_xml, sha256_short};
use crate::rss_db::{PersonalFeed, RssArticle};
use crate::state::SipState;
use anyhow::{anyhow, Result};
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const KEY_WEIBO_COOKIE: &str = "social_weibo_cookie";
pub const KEY_TWITTERAPI_KEY: &str = "social_twitterapi_key";
pub const KEY_X_COOKIE: &str = "social_x_cookie";
pub const KEY_RSSHUB_KEY: &str = "social_rsshub_key";

const MOBILE_UA: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const DESKTOP_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15";

fn extract_xsrf_from_cookie(cookie: &str) -> Option<String> {
    for part in cookie.split(';') {
        if let Some((k, v)) = part.trim().split_once('=') {
            if k.trim().eq_ignore_ascii_case("XSRF-TOKEN") {
                let val = v.trim();
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialQuotedPost {
    pub author: String,
    pub handle: String,
    pub text: String,
    pub url: Option<String>,
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPostMeta {
    pub platform: String, // "x" | "weibo" | "bluesky" | "mastodon" | "rsshub"
    pub author: String,
    pub handle: String,
    pub avatar: Option<String>,
    #[serde(default)]
    pub images: Vec<String>,
    pub quoted: Option<SocialQuotedPost>,
    #[serde(default)]
    pub likes: i64,
    #[serde(default)]
    pub reposts: i64,
    #[serde(default)]
    pub replies: i64,
    #[serde(default)]
    pub is_repost: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialSearchPerson {
    pub id: String,
    pub platform: String, // "x" | "weibo" | "bluesky" | "rsshub"
    pub name: String,
    pub handle: String,
    pub bio: String,
    pub avatar: Option<String>,
    pub followers: Option<String>,
    pub input_url: String,
    pub category: String,
    pub curated: bool,
    pub subscribed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SocialTarget {
    X { handle: String },
    WeiboUid { uid: String },
    WeiboName { name: String },
    Bluesky { handle: String },
    RssHub { route: String },
    DirectFeed { url: String, platform: String, handle: String },
}

impl SocialTarget {
    pub fn canonical_url(&self) -> String {
        match self {
            SocialTarget::X { handle } => format!("https://x.com/{handle}"),
            SocialTarget::WeiboUid { uid } => format!("https://weibo.com/u/{uid}"),
            SocialTarget::WeiboName { name } => format!("https://weibo.com/n/{name}"),
            SocialTarget::Bluesky { handle } => format!("https://bsky.app/profile/{handle}"),
            SocialTarget::RssHub { route } => format!("rsshub://{}", route.trim_start_matches('/')),
            SocialTarget::DirectFeed { url, .. } => url.clone(),
        }
    }

    pub fn platform(&self) -> &'static str {
        match self {
            SocialTarget::X { .. } => "x",
            SocialTarget::WeiboUid { .. } | SocialTarget::WeiboName { .. } => "weibo",
            SocialTarget::Bluesky { .. } => "bluesky",
            SocialTarget::RssHub { route } => {
                let r = route.trim_start_matches('/').to_ascii_lowercase();
                if r.starts_with("twitter/") || r.starts_with("x/") {
                    "x"
                } else if r.starts_with("weibo/") {
                    "weibo"
                } else if r.starts_with("bsky/") || r.starts_with("bluesky/") {
                    "bluesky"
                } else {
                    "rsshub"
                }
            }
            SocialTarget::DirectFeed { platform, .. } => match platform.as_str() {
                "mastodon" => "mastodon",
                "x" => "x",
                "weibo" => "weibo",
                "bluesky" => "bluesky",
                _ => "rsshub",
            },
        }
    }

    pub fn handle_label(&self) -> String {
        match self {
            SocialTarget::X { handle } => format!("@{handle}"),
            SocialTarget::WeiboUid { uid } => format!("uid:{uid}"),
            SocialTarget::WeiboName { name } => name.clone(),
            SocialTarget::Bluesky { handle } => format!("@{handle}"),
            SocialTarget::RssHub { route } => format!("rsshub://{}", route.trim_start_matches('/')),
            SocialTarget::DirectFeed { handle, .. } => handle.clone(),
        }
    }
}

pub fn resolve_social_target(raw: &str) -> Option<SocialTarget> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let low = trimmed.to_ascii_lowercase();

    // rsshub://twitter/user/vista8 or rsshub://weibo/user/1749127163
    if let Some(rest) = trimmed
        .strip_prefix("rsshub://")
        .or_else(|| trimmed.strip_prefix("RSSHUB://"))
    {
        let route = rest.trim().trim_start_matches('/');
        if !route.is_empty() {
            return Some(SocialTarget::RssHub {
                route: route.to_string(),
            });
        }
    }

    // Explicit platform prefixes: x:@handle / x:handle / weibo:123456 / bsky:handle
    if let Some(rest) = low.strip_prefix("x:").or_else(|| low.strip_prefix("twitter:")) {
        let h = rest.trim().trim_start_matches('@').trim_matches('/');
        if !h.is_empty() && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Some(SocialTarget::X {
                handle: trimmed[trimmed.len() - h.len()..].to_string(),
            });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("weibo:").or_else(|| trimmed.strip_prefix("wb:")) {
        let v = rest.trim().trim_start_matches('@');
        if !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()) {
            return Some(SocialTarget::WeiboUid { uid: v.to_string() });
        } else if !v.is_empty() {
            return Some(SocialTarget::WeiboName { name: v.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("bsky:").or_else(|| trimmed.strip_prefix("bluesky:")) {
        let h = rest.trim().trim_start_matches('@');
        if !h.is_empty() {
            return Some(SocialTarget::Bluesky { handle: h.to_string() });
        }
    }

    // URL forms
    let with_scheme = if low.starts_with("http://") || low.starts_with("https://") {
        trimmed.to_string()
    } else if low.starts_with("x.com/")
        || low.starts_with("twitter.com/")
        || low.starts_with("weibo.com/")
        || low.starts_with("m.weibo.cn/")
        || low.starts_with("bsky.app/")
    {
        format!("https://{trimmed}")
    } else {
        String::new()
    };

    if !with_scheme.is_empty() {
        if let Ok(url) = reqwest::Url::parse(&with_scheme) {
            let host = url.host_str().unwrap_or("").to_ascii_lowercase();
            let segs: Vec<&str> = url
                .path_segments()
                .map(|it| it.filter(|s| !s.is_empty()).collect())
                .unwrap_or_default();

            if host == "x.com"
                || host == "www.x.com"
                || host == "twitter.com"
                || host == "www.twitter.com"
                || host == "mobile.twitter.com"
            {
                if let Some(first) = segs.first() {
                    let h = first.trim_start_matches('@');
                    let reserved = ["home", "explore", "search", "i", "notifications", "messages", "settings"];
                    if !h.is_empty()
                        && !reserved.contains(&h.to_ascii_lowercase().as_str())
                        && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                    {
                        return Some(SocialTarget::X {
                            handle: h.to_string(),
                        });
                    }
                }
            }

            if host == "weibo.com"
                || host == "www.weibo.com"
                || host == "m.weibo.cn"
                || host == "weibo.cn"
            {
                if segs.len() >= 2 && (segs[0] == "u" || segs[0] == "profile") {
                    if segs[1].chars().all(|c| c.is_ascii_digit()) {
                        return Some(SocialTarget::WeiboUid {
                            uid: segs[1].to_string(),
                        });
                    }
                }
                if segs.len() >= 2 && segs[0] == "n" {
                    let name = urlencoding::decode(segs[1]).unwrap_or_default().into_owned();
                    if !name.is_empty() {
                        return Some(SocialTarget::WeiboName { name });
                    }
                }
                if let Some(first) = segs.first() {
                    if first.chars().all(|c| c.is_ascii_digit()) && first.len() >= 5 {
                        return Some(SocialTarget::WeiboUid {
                            uid: (*first).to_string(),
                        });
                    }
                }
            }

            if host == "bsky.app" || host == "www.bsky.app" {
                if segs.len() >= 2 && segs[0] == "profile" {
                    return Some(SocialTarget::Bluesky {
                        handle: segs[1].to_string(),
                    });
                }
            }

            // RSSHub direct URL (e.g. https://rsshub.app/twitter/user/vista8 or self-hosted)
            if segs.len() >= 2
                && (segs[0].eq_ignore_ascii_case("twitter")
                    || segs[0].eq_ignore_ascii_case("weibo")
                    || segs[0].eq_ignore_ascii_case("bsky")
                    || host.contains("rsshub"))
            {
                let platform = if segs[0].eq_ignore_ascii_case("twitter") {
                    "x"
                } else if segs[0].eq_ignore_ascii_case("weibo") {
                    "weibo"
                } else {
                    "rsshub"
                };
                return Some(SocialTarget::DirectFeed {
                    url: with_scheme,
                    platform: platform.to_string(),
                    handle: segs.last().copied().unwrap_or("").to_string(),
                });
            }

            // Mastodon profile URL: https://mastodon.social/@user
            if segs.len() == 1 && segs[0].starts_with('@') {
                let rss_url = if with_scheme.ends_with(".rss") {
                    with_scheme
                } else {
                    format!("{}.rss", with_scheme.trim_end_matches('/'))
                };
                return Some(SocialTarget::DirectFeed {
                    url: rss_url,
                    platform: "mastodon".to_string(),
                    handle: segs[0].to_string(),
                });
            }
        }
    }

    None
}

fn clean_rsshub_base(raw: &str) -> String {
    let t = raw.trim().trim_end_matches('/');
    if t.starts_with("http://") || t.starts_with("https://") {
        t.to_string()
    } else {
        "https://rsshub.app".to_string()
    }
}

pub fn expand_rsshub_url(state: &SipState, route: &str) -> String {
    let base = clean_rsshub_base(&state.rss_db.lock().get_sip_settings().rsshub_base_url);
    let clean_route = route.trim().trim_start_matches('/');
    let key = get_secret(state, KEY_RSSHUB_KEY);
    let mut url = format!("{base}/{clean_route}");
    if let Some(k) = key {
        if !url.contains("key=") {
            let sep = if url.contains('?') { '&' } else { '?' };
            url.push_str(&format!("{sep}key={}", urlencoding::encode(&k)));
        }
    }
    url
}

fn get_secret(state: &SipState, slot: &str) -> Option<String> {
    state
        .local_keys
        .lock()
        .get(slot)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn mask_secret(raw: Option<String>) -> (bool, String) {
    let Some(v) = raw else {
        return (false, String::new());
    };
    let chars: Vec<char> = v.chars().collect();
    if chars.len() <= 8 {
        return (true, "*".repeat(chars.len()));
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    (true, format!("{head}••••{tail}"))
}

pub fn get_social_config(state: &SipState) -> Value {
    let settings = state.rss_db.lock().get_sip_settings();
    let (has_wb, wb_mask) = mask_secret(get_secret(state, KEY_WEIBO_COOKIE));
    let (has_tw, tw_mask) = mask_secret(get_secret(state, KEY_TWITTERAPI_KEY));
    let (has_x, x_mask) = mask_secret(get_secret(state, KEY_X_COOKIE));
    let (has_rh, rh_mask) = mask_secret(get_secret(state, KEY_RSSHUB_KEY));
    let (x_circuit_open, x_circuit_rem, x_circuit_reason) = crate::x_client::circuit_status();
    json!({
        "showSocial": settings.show_social,
        "rsshubBaseUrl": clean_rsshub_base(&settings.rsshub_base_url),
        "weiboCookieConfigured": has_wb,
        "weiboCookieMask": wb_mask,
        "twitterApiConfigured": has_tw,
        "twitterApiMask": tw_mask,
        "xCookieConfigured": has_x,
        "xCookieMask": x_mask,
        "xCircuitOpen": x_circuit_open,
        "xCircuitRemainingSecs": x_circuit_rem,
        "xCircuitReason": x_circuit_reason,
        "rsshubKeyConfigured": has_rh,
        "rsshubKeyMask": rh_mask,
        "presets": [
            { "label": "RSSHub 官方", "url": "https://rsshub.app" },
            { "label": "RSSForever 镜像", "url": "https://rsshub.rssforever.com" },
            { "label": "Zeabur 镜像", "url": "https://rsshub-instance.zeabur.app" },
            { "label": "本地 Docker", "url": "http://127.0.0.1:1200" }
        ]
    })
}

pub fn reset_x_circuit(state: &SipState) -> Value {
    crate::x_client::reset_circuit_breaker();
    get_social_config(state)
}

pub fn capture_webview_cookie(state: &SipState, platform: &str) -> Result<Value> {
    let cookies = crate::wk_cookies::read_all_wk_cookies();
    let Some(extracted) = crate::wk_cookies::extract_platform_cookie(platform, &cookies) else {
        return Ok(json!({
            "captured": false,
            "config": get_social_config(state),
        }));
    };
    match platform {
        "x" => {
            state.set_local_api_key(KEY_X_COOKIE, &extracted)?;
            crate::x_client::reset_circuit_breaker();
        }
        "weibo" => {
            state.set_local_api_key(KEY_WEIBO_COOKIE, &extracted)?;
        }
        _ => return Err(anyhow!("不支持一键登录捕获的平台：{platform}")),
    }
    Ok(json!({
        "captured": true,
        "config": get_social_config(state),
    }))
}

pub fn logout_platform_cookie(state: &SipState, platform: &str) -> Result<Value> {
    match platform {
        "x" => {
            state.set_local_api_key(KEY_X_COOKIE, "")?;
            crate::x_client::reset_circuit_breaker();
        }
        "weibo" => {
            state.set_local_api_key(KEY_WEIBO_COOKIE, "")?;
        }
        _ => return Err(anyhow!("未知平台：{platform}")),
    }
    let cleared = crate::wk_cookies::clear_platform_wk_cookies(platform);
    Ok(json!({
        "ok": true,
        "clearedCookies": cleared,
        "config": get_social_config(state),
    }))
}

pub fn save_social_config(state: &SipState, payload: &Value) -> Result<Value> {
    if let Some(base) = payload.get("rsshubBaseUrl").and_then(Value::as_str) {
        let mut settings = state.rss_db.lock().get_sip_settings();
        settings.rsshub_base_url = clean_rsshub_base(base);
        state.rss_db.lock().save_sip_settings(&settings)?;
    }
    if let Some(show) = payload.get("showSocial").and_then(Value::as_bool) {
        let mut settings = state.rss_db.lock().get_sip_settings();
        settings.show_social = show;
        state.rss_db.lock().save_sip_settings(&settings)?;
    }
    for (field, slot) in [
        ("weiboCookie", KEY_WEIBO_COOKIE),
        ("twitterApiKey", KEY_TWITTERAPI_KEY),
        ("xCookie", KEY_X_COOKIE),
        ("rsshubKey", KEY_RSSHUB_KEY),
    ] {
        if let Some(v) = payload.get(field).and_then(Value::as_str) {
            let clean = v.trim();
            state.set_local_api_key(slot, clean)?;
            if slot == KEY_X_COOKIE {
                crate::x_client::reset_circuit_breaker();
                if clean.is_empty() {
                    crate::wk_cookies::clear_platform_wk_cookies("x");
                }
            } else if slot == KEY_WEIBO_COOKIE && clean.is_empty() {
                crate::wk_cookies::clear_platform_wk_cookies("weibo");
            }
        }
    }
    Ok(get_social_config(state))
}

fn proxy_if_needed(state: &SipState, url: &str) -> String {
    let low = url.to_ascii_lowercase();
    if low.contains("sinaimg.cn")
        || low.contains("weibo.cn")
        || low.contains("weibocdn.com")
        || low.contains("twimg.com")
        || low.contains("qpic.cn")
    {
        state.book_server.proxy_image_url(url)
    } else {
        url.to_string()
    }
}

fn strip_tags_keep_breaks(html: &str) -> String {
    static BR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)<br\s*/?>|</p>|</div>").unwrap());
    static TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
    let with_nl = BR_RE.replace_all(html, "\n");
    let plain = TAG_RE.replace_all(&with_nl, "");
    let decoded = plain
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let mut lines: Vec<&str> = Vec::new();
    for line in decoded.lines() {
        let t = line.trim();
        if !t.is_empty() || !lines.last().is_some_and(|l| l.is_empty()) {
            lines.push(t);
        }
    }
    lines.join("\n").trim().to_string()
}

fn extract_all_images(html: &str) -> Vec<String> {
    static IMG_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?i)<img[^>]+src=["']([^"']+)["']"#).unwrap());
    let mut out = Vec::new();
    for cap in IMG_RE.captures_iter(html) {
        if let Some(m) = cap.get(1) {
            let u = m.as_str().trim();
            if u.starts_with("http://") || u.starts_with("https://") {
                if !out.iter().any(|x| x == u) {
                    out.push(u.to_string());
                }
            }
        }
        if out.len() >= 9 {
            break;
        }
    }
    out
}

fn make_post_title(text: &str, author: &str) -> String {
    let first_line = text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let clipped: String = first_line.chars().take(72).collect();
    if clipped.is_empty() {
        format!("{author} 发布了动态")
    } else if first_line.chars().count() > 72 {
        format!("{clipped}…")
    } else {
        clipped
    }
}

fn parse_weibo_time_ms(raw: &str) -> i64 {
    let s = raw.trim();
    if s.is_empty() {
        return 0;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_str(s, "%a %b %d %H:%M:%S %z %Y") {
        return dt.timestamp_millis();
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(s) {
        return dt.timestamp_millis();
    }
    let now = chrono::Utc::now().timestamp_millis();
    if s.contains("刚刚") {
        return now;
    }
    if let Some(m) = s.strip_suffix("分钟前").and_then(|n| n.trim().parse::<i64>().ok()) {
        return now - m * 60_000;
    }
    if let Some(h) = s.strip_suffix("小时前").and_then(|n| n.trim().parse::<i64>().ok()) {
        return now - h * 3_600_000;
    }
    now
}

fn parse_weibo_cards_json(
    state: &SipState,
    feed_id: &str,
    uid: &str,
    user_name: &str,
    avatar: Option<String>,
    cards: &[Value],
) -> Vec<RssArticle> {
    let mut out = Vec::new();
    for card in cards {
        if card.get("card_type").and_then(Value::as_i64) != Some(9) {
            continue;
        }
        let Some(mblog) = card.get("mblog") else {
            continue;
        };
        let mid = mblog
            .get("id")
            .or_else(|| mblog.get("mid"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if mid.is_empty() {
            continue;
        }
        let raw_html = mblog
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("");
        let plain = strip_tags_keep_breaks(raw_html);
        let created_at = mblog
            .get("created_at")
            .and_then(Value::as_str)
            .unwrap_or("");
        let ts = parse_weibo_time_ms(created_at);
        let link = format!("https://m.weibo.cn/detail/{mid}");

        let mut images = Vec::new();
        if let Some(pics) = mblog.get("pics").and_then(Value::as_array) {
            for p in pics.iter().take(9) {
                if let Some(u) = p
                    .get("large")
                    .and_then(|l| l.get("url"))
                    .and_then(Value::as_str)
                    .or_else(|| p.get("url").and_then(Value::as_str))
                {
                    images.push(proxy_if_needed(state, u));
                }
            }
        }

        let quoted = mblog.get("retweeted_status").and_then(|rt| {
            let rt_text = strip_tags_keep_breaks(rt.get("text").and_then(Value::as_str).unwrap_or(""));
            if rt_text.is_empty() {
                return None;
            }
            let rt_user = rt
                .get("user")
                .and_then(|u| u.get("screen_name"))
                .and_then(Value::as_str)
                .unwrap_or("原博主")
                .to_string();
            let rt_id = rt.get("id").and_then(Value::as_str).unwrap_or("");
            let mut rt_imgs = Vec::new();
            if let Some(pics) = rt.get("pics").and_then(Value::as_array) {
                for p in pics.iter().take(4) {
                    if let Some(u) = p
                        .get("large")
                        .and_then(|l| l.get("url"))
                        .and_then(Value::as_str)
                        .or_else(|| p.get("url").and_then(Value::as_str))
                    {
                        rt_imgs.push(proxy_if_needed(state, u));
                    }
                }
            }
            Some(SocialQuotedPost {
                author: rt_user.clone(),
                handle: format!("@{rt_user}"),
                text: rt_text,
                url: if rt_id.is_empty() {
                    None
                } else {
                    Some(format!("https://m.weibo.cn/detail/{rt_id}"))
                },
                images: rt_imgs,
            })
        });

        let author = mblog
            .get("user")
            .and_then(|u| u.get("screen_name"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(user_name)
            .to_string();

        let meta = SocialPostMeta {
            platform: "weibo".to_string(),
            author: author.clone(),
            handle: format!("uid:{uid}"),
            avatar: avatar.clone(),
            images: images.clone(),
            quoted: quoted.clone(),
            likes: mblog.get("attitudes_count").and_then(Value::as_i64).unwrap_or(0),
            reposts: mblog.get("reposts_count").and_then(Value::as_i64).unwrap_or(0),
            replies: mblog.get("comments_count").and_then(Value::as_i64).unwrap_or(0),
            is_repost: quoted.is_some(),
        };

        let mut full_text = plain.clone();
        if let Some(ref q) = quoted {
            full_text.push_str(&format!("\n\n> 转发 @{}：\n> {}", q.author, q.text));
        }

        out.push(RssArticle {
            id: format!("social:wb:{mid}"),
            source_id: feed_id.to_string(),
            source_name: author.clone(),
            origin: "social".to_string(),
            title: make_post_title(&plain, &author),
            title_zh: None,
            summary: plain.chars().take(280).collect(),
            link,
            image: images.first().cloned(),
            audio_url: None,
            video_url: None,
            published: Some(created_at.to_string()),
            published_ts: ts,
            content_html: Some(full_text),
            rewrite_title: None,
            rewrite_body: None,
            translation_md: None,
            is_read: false,
            is_bookmarked: false,
            has_rewrite: false,
            has_translation: false,
            local_path: None,
            labels: vec!["微博".to_string()],
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 1,
            highlight_count: 0,
            social_meta_json: serde_json::to_string(&meta).ok(),
        });
    }
    out
}

fn extract_weibo_desktop_pics(
    proxy_fn: &dyn Fn(&str) -> String,
    item: &Value,
    max_pics: usize,
) -> Vec<String> {
    let mut images = Vec::new();
    let Some(pic_infos) = item.get("pic_infos").and_then(Value::as_object) else {
        return images;
    };
    let ordered_ids: Vec<String> = item
        .get("pic_ids")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .filter(|v: &Vec<String>| !v.is_empty())
        .unwrap_or_else(|| pic_infos.keys().cloned().collect());

    for pid in ordered_ids.into_iter().take(max_pics) {
        if let Some(info) = pic_infos.get(&pid) {
            if let Some(u) = info
                .pointer("/largest/url")
                .or_else(|| info.pointer("/original/url"))
                .or_else(|| info.pointer("/large/url"))
                .or_else(|| info.pointer("/bmiddle/url"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                images.push(proxy_fn(u));
            }
        }
    }
    images
}

fn parse_weibo_desktop_ajax_list(
    proxy_fn: impl Fn(&str) -> String,
    feed_id: &str,
    uid: &str,
    fallback_name: &str,
    fallback_avatar: Option<String>,
    list: &[Value],
) -> (String, Option<String>, Vec<RssArticle>) {
    let mut display_name = fallback_name.to_string();
    let mut avatar = fallback_avatar;
    let mut out = Vec::new();

    for mblog in list.iter().take(25) {
        let mid = mblog
            .get("idstr")
            .or_else(|| mblog.get("id"))
            .or_else(|| mblog.get("mid"))
            .and_then(|v| {
                v.as_str()
                    .map(String::from)
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if mid.is_empty() {
            continue;
        }
        let mblogid = mblog
            .get("mblogid")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty());

        let raw_text = mblog
            .get("text_raw")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| {
                strip_tags_keep_breaks(mblog.get("text").and_then(Value::as_str).unwrap_or(""))
            });
        let created_at = mblog.get("created_at").and_then(Value::as_str).unwrap_or("");
        let ts = parse_weibo_time_ms(created_at);
        let link = match mblogid {
            Some(bid) => format!("https://weibo.com/{uid}/{bid}"),
            None => format!("https://m.weibo.cn/detail/{mid}"),
        };

        let user = mblog.get("user").unwrap_or(&Value::Null);
        let author = user
            .get("screen_name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(&display_name)
            .to_string();
        if display_name == uid && !author.is_empty() {
            display_name = author.clone();
        }
        if avatar.is_none() {
            avatar = user
                .get("avatar_hd")
                .or_else(|| user.get("avatar_large"))
                .or_else(|| user.get("profile_image_url"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(|u| proxy_fn(u));
        }

        let images = extract_weibo_desktop_pics(&proxy_fn, mblog, 9);
        let quoted = mblog.get("retweeted_status").and_then(|rt| {
            let rt_text = rt
                .get("text_raw")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| {
                    strip_tags_keep_breaks(rt.get("text").and_then(Value::as_str).unwrap_or(""))
                });
            if rt_text.is_empty() {
                return None;
            }
            let rt_user = rt
                .pointer("/user/screen_name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("原博主")
                .to_string();
            let rt_id = rt
                .get("idstr")
                .or_else(|| rt.get("id"))
                .and_then(|v| v.as_str().map(String::from).or_else(|| v.as_i64().map(|n| n.to_string())))
                .unwrap_or_default();
            let rt_imgs = extract_weibo_desktop_pics(&proxy_fn, rt, 4);
            Some(SocialQuotedPost {
                author: rt_user.clone(),
                handle: format!("@{rt_user}"),
                text: rt_text,
                url: if rt_id.is_empty() {
                    None
                } else {
                    Some(format!("https://m.weibo.cn/detail/{rt_id}"))
                },
                images: rt_imgs,
            })
        });

        let meta = SocialPostMeta {
            platform: "weibo".to_string(),
            author: author.clone(),
            handle: format!("uid:{uid}"),
            avatar: avatar.clone(),
            images: images.clone(),
            quoted: quoted.clone(),
            likes: mblog.get("attitudes_count").and_then(Value::as_i64).unwrap_or(0),
            reposts: mblog.get("reposts_count").and_then(Value::as_i64).unwrap_or(0),
            replies: mblog.get("comments_count").and_then(Value::as_i64).unwrap_or(0),
            is_repost: quoted.is_some(),
        };

        let mut full_text = raw_text.clone();
        if let Some(ref q) = quoted {
            full_text.push_str(&format!("\n\n> 转发 @{}：\n> {}", q.author, q.text));
        }

        out.push(RssArticle {
            id: format!("social:wb:{mid}"),
            source_id: feed_id.to_string(),
            source_name: author.clone(),
            origin: "social".to_string(),
            title: make_post_title(&raw_text, &author),
            title_zh: None,
            summary: raw_text.chars().take(280).collect(),
            link,
            image: images.first().cloned(),
            audio_url: None,
            video_url: None,
            published: Some(created_at.to_string()),
            published_ts: ts,
            content_html: Some(full_text),
            rewrite_title: None,
            rewrite_body: None,
            translation_md: None,
            is_read: false,
            is_bookmarked: false,
            has_rewrite: false,
            has_translation: false,
            local_path: None,
            labels: vec!["微博".to_string()],
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 1,
            highlight_count: 0,
            social_meta_json: serde_json::to_string(&meta).ok(),
        });
    }

    out.sort_by(|a, b| b.published_ts.cmp(&a.published_ts));
    (display_name, avatar, out)
}

async fn fetch_weibo_desktop_ajax(
    state: &SipState,
    feed_id: &str,
    uid: &str,
    cookie: &str,
) -> Result<(String, Option<String>, Vec<RssArticle>)> {
    let url = format!("https://weibo.com/ajax/statuses/mymblog?uid={uid}&page=1&feature=0");
    let mut req = state
        .http
        .get(&url)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", format!("https://weibo.com/u/{uid}"))
        .header("X-Requested-With", "XMLHttpRequest")
        .header("Accept", "application/json, text/plain, */*")
        .header("Cookie", cookie);
    if let Some(xsrf) = extract_xsrf_from_cookie(cookie) {
        req = req.header("X-XSRF-TOKEN", xsrf);
    }
    let resp = req.send().await?;
    let status = resp.status().as_u16();
    if status != 200 {
        return Err(anyhow!("weibo.com 返回 HTTP {status}"));
    }
    let body = resp.text().await?;
    let v: Value = serde_json::from_str(&body)
        .map_err(|_| anyhow!("weibo.com 未返回 JSON（登录态可能已过期，请重新登录微博）"))?;
    if v.get("ok").and_then(Value::as_i64) != Some(1) {
        return Err(anyhow!("weibo.com 登录态失效或风控拦截，请重新登录微博"));
    }
    let list = v
        .pointer("/data/list")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let (name, avatar, articles) = parse_weibo_desktop_ajax_list(
        |u| proxy_if_needed(state, u),
        feed_id,
        uid,
        uid,
        None,
        &list,
    );
    Ok((name, avatar, articles))
}

async fn fetch_weibo_user(
    state: &SipState,
    feed_id: &str,
    uid: &str,
) -> Result<(String, Option<String>, String, Vec<RssArticle>)> {
    let cookie = get_secret(state, KEY_WEIBO_COOKIE);
    let mut errs: Vec<String> = Vec::new();

    // Strategy 1: Desktop weibo.com Ajax API when logged in with Weibo Cookie (most reliable, no m.weibo.cn 432)
    if let Some(ref c) = cookie {
        match fetch_weibo_desktop_ajax(state, feed_id, uid, c).await {
            Ok((name, avatar, articles)) if !articles.is_empty() => {
                return Ok((name, avatar, format!("https://weibo.com/u/{uid}"), articles));
            }
            Ok(_) => errs.push("weibo.com 未返回动态".to_string()),
            Err(e) => errs.push(e.to_string()),
        }
    }

    // Strategy 2: Mobile m.weibo.cn API (with MWeibo-Pwa & optional Cookie/XSRF)
    let profile_url = format!("https://m.weibo.cn/api/container/getIndex?type=uid&value={uid}");
    let mut req = state
        .http
        .get(&profile_url)
        .header("User-Agent", MOBILE_UA)
        .header("Referer", format!("https://m.weibo.cn/u/{uid}"))
        .header("MWeibo-Pwa", "1")
        .header("X-Requested-With", "XMLHttpRequest")
        .header("Accept", "application/json, text/plain, */*");
    if let Some(ref c) = cookie {
        req = req.header("Cookie", c);
        if let Some(xsrf) = extract_xsrf_from_cookie(c) {
            req = req.header("X-XSRF-TOKEN", xsrf);
        }
    }

    let direct_res: Result<(String, Option<String>, Vec<RssArticle>)> = async {
        let resp = req.send().await?;
        if !resp.status().is_success() {
            return Err(anyhow!("m.weibo.cn 返回 HTTP {}", resp.status().as_u16()));
        }
        let v: Value = resp.json().await?;
        if v.get("ok").and_then(Value::as_i64) != Some(1) {
            return Err(anyhow!("m.weibo.cn 未返回用户数据"));
        }
        let user_info = v.pointer("/data/userInfo").unwrap_or(&Value::Null);
        let screen_name = user_info
            .get("screen_name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(uid)
            .to_string();
        let avatar = user_info
            .get("avatar_hd")
            .or_else(|| user_info.get("profile_image_url"))
            .and_then(Value::as_str)
            .map(|u| proxy_if_needed(state, u));

        let container_id = v
            .pointer("/data/tabsInfo/tabs")
            .and_then(Value::as_array)
            .and_then(|tabs| {
                tabs.iter()
                    .find(|t| t.get("tab_type").and_then(Value::as_str) == Some("weibo"))
                    .and_then(|t| t.get("containerid").and_then(Value::as_str))
            })
            .map(String::from)
            .unwrap_or_else(|| format!("107603{uid}"));

        let timeline_url = format!(
            "https://m.weibo.cn/api/container/getIndex?type=uid&value={uid}&containerid={container_id}"
        );
        let mut t_req = state
            .http
            .get(&timeline_url)
            .header("User-Agent", MOBILE_UA)
            .header("Referer", format!("https://m.weibo.cn/u/{uid}"))
            .header("MWeibo-Pwa", "1")
            .header("X-Requested-With", "XMLHttpRequest")
            .header("Accept", "application/json, text/plain, */*");
        if let Some(ref c) = cookie {
            t_req = t_req.header("Cookie", c);
            if let Some(xsrf) = extract_xsrf_from_cookie(c) {
                t_req = t_req.header("X-XSRF-TOKEN", xsrf);
            }
        }
        let t_resp = t_req.send().await?;
        if !t_resp.status().is_success() {
            return Err(anyhow!("m.weibo.cn 动态流返回 HTTP {}", t_resp.status().as_u16()));
        }
        let tv: Value = t_resp.json().await?;
        let cards = tv
            .pointer("/data/cards")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let articles = parse_weibo_cards_json(state, feed_id, uid, &screen_name, avatar.clone(), &cards);
        Ok((screen_name, avatar, articles))
    }
    .await;

    match direct_res {
        Ok((name, avatar, articles)) if !articles.is_empty() => {
            Ok((name, avatar, format!("https://weibo.com/u/{uid}"), articles))
        }
        direct_err => {
            // Strategy 3: Fallback to configured RSSHub instance
            let rh_url = expand_rsshub_url(state, &format!("weibo/user/{uid}"));
            if let Ok((title, site, arts)) =
                fetch_social_rss_xml(state, feed_id, &rh_url, "weibo", &format!("uid:{uid}"), None).await
            {
                return Ok((title, None, site.unwrap_or_else(|| format!("https://weibo.com/u/{uid}")), arts));
            }
            match direct_err {
                Ok((name, avatar, empty)) => return Ok((name, avatar, format!("https://weibo.com/u/{uid}"), empty)),
                Err(e) => errs.push(e.to_string()),
            }
            Err(anyhow!(
                "无法读取该微博动态（{}）。请在「设置 → 订阅与分组 → 动态订阅」点击「重新登录微博」或配置自建 RSSHub。",
                errs.join("；")
            ))
        }
    }
}

fn parse_twitterapi_tweets(
    state: &SipState,
    feed_id: &str,
    handle: &str,
    payload: &Value,
) -> (String, Option<String>, Vec<RssArticle>) {
    let tweets = payload
        .pointer("/data/tweets")
        .or_else(|| payload.get("tweets"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut display_name = format!("@{handle}");
    let mut avatar: Option<String> = None;
    let mut out = Vec::new();

    for tw in &tweets {
        let tid = tw.get("id").and_then(Value::as_str).unwrap_or("");
        if tid.is_empty() {
            continue;
        }
        let author_obj = tw.get("author").unwrap_or(&Value::Null);
        let name = author_obj
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(handle)
            .to_string();
        let uname = author_obj
            .get("userName")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(handle)
            .to_string();
        if display_name.starts_with('@') {
            display_name = name.clone();
        }
        if avatar.is_none() {
            avatar = author_obj
                .get("profilePicture")
                .and_then(Value::as_str)
                .map(|u| proxy_if_needed(state, u));
        }
        let text = tw.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let created = tw.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let ts = parse_weibo_time_ms(created);
        let link = tw
            .get("url")
            .and_then(Value::as_str)
            .map(String::from)
            .unwrap_or_else(|| format!("https://x.com/{uname}/status/{tid}"));

        let mut images = Vec::new();
        if let Some(media) = tw
            .pointer("/extendedEntities/media")
            .or_else(|| tw.pointer("/entities/media"))
            .and_then(Value::as_array)
        {
            for m in media.iter().take(4) {
                if let Some(u) = m.get("media_url_https").and_then(Value::as_str) {
                    images.push(proxy_if_needed(state, u));
                }
            }
        }

        let quoted = tw.get("quoted_tweet").and_then(|qt| {
            let qt_text = qt.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if qt_text.is_empty() {
                return None;
            }
            let q_author = qt
                .pointer("/author/name")
                .and_then(Value::as_str)
                .unwrap_or("Quoted")
                .to_string();
            let q_handle = qt
                .pointer("/author/userName")
                .and_then(Value::as_str)
                .map(|s| format!("@{s}"))
                .unwrap_or_default();
            Some(SocialQuotedPost {
                author: q_author,
                handle: q_handle,
                text: qt_text,
                url: qt.get("url").and_then(Value::as_str).map(String::from),
                images: Vec::new(),
            })
        });

        let meta = SocialPostMeta {
            platform: "x".to_string(),
            author: name.clone(),
            handle: format!("@{uname}"),
            avatar: avatar.clone(),
            images: images.clone(),
            quoted: quoted.clone(),
            likes: tw.get("likeCount").and_then(Value::as_i64).unwrap_or(0),
            reposts: tw.get("retweetCount").and_then(Value::as_i64).unwrap_or(0),
            replies: tw.get("replyCount").and_then(Value::as_i64).unwrap_or(0),
            is_repost: tw.get("retweeted_tweet").is_some_and(|v| !v.is_null()),
        };

        let mut body = text.clone();
        if let Some(ref q) = quoted {
            body.push_str(&format!("\n\n> 引用 {} ({})：\n> {}", q.author, q.handle, q.text));
        }

        out.push(RssArticle {
            id: format!("social:x:{tid}"),
            source_id: feed_id.to_string(),
            source_name: name.clone(),
            origin: "social".to_string(),
            title: make_post_title(&text, &name),
            title_zh: None,
            summary: text.chars().take(280).collect(),
            link,
            image: images.first().cloned(),
            audio_url: None,
            video_url: None,
            published: Some(created.to_string()),
            published_ts: ts,
            content_html: Some(body),
            rewrite_title: None,
            rewrite_body: None,
            translation_md: None,
            is_read: false,
            is_bookmarked: false,
            has_rewrite: false,
            has_translation: false,
            local_path: None,
            labels: vec!["X".to_string()],
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 1,
            highlight_count: 0,
            social_meta_json: serde_json::to_string(&meta).ok(),
        });
    }
    (display_name, avatar, out)
}

struct SocialFetchOutcome {
    title: String,
    avatar: Option<String>,
    site_url: Option<String>,
    articles: Vec<RssArticle>,
    fetch_mode: &'static str,
    notice: Option<String>,
}

async fn fetch_x_user(
    state: &SipState,
    feed_id: &str,
    handle: &str,
    bypass_cooldown: bool,
) -> Result<SocialFetchOutcome> {
    let clean = handle.trim().trim_start_matches('@');
    let site_url = format!("https://x.com/{clean}");
    let mut errs: Vec<String> = Vec::new();
    let mut x_cookie_err: Option<String> = None;

    // Strategy 1: TwitterAPI.io (BYOK — highest reliability, zero account ban risk)
    if let Some(api_key) = get_secret(state, KEY_TWITTERAPI_KEY) {
        let url = format!(
            "https://api.twitterapi.io/twitter/user/last_tweets?userName={}",
            urlencoding::encode(clean)
        );
        match state
            .http
            .get(&url)
            .header("X-API-Key", api_key)
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(v) = resp.json::<Value>().await {
                    let (name, avatar, mut arts) =
                        parse_twitterapi_tweets(state, feed_id, clean, &v);
                    arts.sort_by(|a, b| b.published_ts.cmp(&a.published_ts));
                    if !arts.is_empty() {
                        return Ok(SocialFetchOutcome {
                            title: name,
                            avatar,
                            site_url: Some(site_url),
                            articles: arts,
                            fetch_mode: "twitterapi",
                            notice: None,
                        });
                    }
                }
            }
            Ok(resp) => errs.push(format!("TwitterAPI.io HTTP {}", resp.status().as_u16())),
            Err(e) => errs.push(format!("TwitterAPI.io {e}")),
        }
    }

    // Strategy 2: Local X Sub-Account Cookie direct GraphQL (chronological latest + 4 safety guardrails)
    if get_secret(state, KEY_X_COOKIE).is_some() {
        match crate::x_client::fetch_x_user_via_cookie(state, feed_id, clean, bypass_cooldown).await
        {
            Ok((name, avatar, arts)) if !arts.is_empty() => {
                return Ok(SocialFetchOutcome {
                    title: name,
                    avatar,
                    site_url: Some(site_url),
                    articles: arts,
                    fetch_mode: "x_cookie",
                    notice: None,
                });
            }
            Ok(_) => {
                let msg = "未返回推文".to_string();
                errs.push(format!("X Cookie {msg}"));
                x_cookie_err = Some(msg);
            }
            Err(e) => {
                let msg = e.to_string();
                errs.push(format!("X Cookie {msg}"));
                x_cookie_err = Some(msg);
            }
        }
    }

    // Strategy 3: Custom self-hosted RSSHub (if configured away from default public rsshub.app)
    let rsshub_base = clean_rsshub_base(&state.rss_db.lock().get_sip_settings().rsshub_base_url);
    let custom_rsshub = rsshub_base != "https://rsshub.app";
    if custom_rsshub {
        let rh_url = expand_rsshub_url(state, &format!("twitter/user/{clean}"));
        match fetch_social_rss_xml(state, feed_id, &rh_url, "x", &format!("@{clean}"), None).await
        {
            Ok((title, site, mut arts)) if !arts.is_empty() => {
                arts.sort_by(|a, b| b.published_ts.cmp(&a.published_ts));
                return Ok(SocialFetchOutcome {
                    title,
                    avatar: None,
                    site_url: Some(site.unwrap_or(site_url)),
                    articles: arts,
                    fetch_mode: "rsshub",
                    notice: None,
                });
            }
            Ok(_) => errs.push("自建 RSSHub 未返回内容".to_string()),
            Err(e) => errs.push(format!("自建 RSSHub {e}")),
        }
    }

    // Strategy 4: X Public Syndication (__NEXT_DATA__ timeline embed — no login, popular historical snapshot sorted newest-first)
    let syn_url = format!(
        "https://syndication.twitter.com/srv/timeline-profile/screen-name/{}",
        urlencoding::encode(clean)
    );
    if let Ok(resp) = state
        .http
        .get(&syn_url)
        .header("Accept", "text/html,application/xhtml+xml")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(html) = resp.text().await {
                if let Some((name, avatar, arts)) =
                    parse_x_syndication_html(state, feed_id, clean, &html)
                {
                    if !arts.is_empty() {
                        let notice = match x_cookie_err {
                            Some(ref reason) => format!(
                                "X 小号暂不可用（{reason}），已临时切换为免登录热门快照。"
                            ),
                            None => "当前为免登录热门快照（不含最近新推文）。登录 X 小号或配置 TwitterAPI.io Key 即可看实时最新内容。".to_string(),
                        };
                        return Ok(SocialFetchOutcome {
                            title: name,
                            avatar,
                            site_url: Some(site_url),
                            articles: arts,
                            fetch_mode: "syndication_popular",
                            notice: Some(notice),
                        });
                    }
                }
            }
        }
    }

    // Strategy 5: Default RSSHub fallback (if not already tried above)
    if !custom_rsshub {
        let rh_url = expand_rsshub_url(state, &format!("twitter/user/{clean}"));
        match fetch_social_rss_xml(state, feed_id, &rh_url, "x", &format!("@{clean}"), None).await
        {
            Ok((title, site, mut arts)) if !arts.is_empty() => {
                arts.sort_by(|a, b| b.published_ts.cmp(&a.published_ts));
                return Ok(SocialFetchOutcome {
                    title,
                    avatar: None,
                    site_url: Some(site.unwrap_or(site_url)),
                    articles: arts,
                    fetch_mode: "rsshub",
                    notice: None,
                });
            }
            Ok(_) => errs.push("RSSHub 未返回内容".to_string()),
            Err(e) => errs.push(format!("RSSHub {e}")),
        }
    }

    Err(anyhow!(
        "暂未能拉取 @{clean} 的 X 动态（{}）。请在「设置 → 订阅与分组 → 动态与社交源」配置只读小号 X Cookie、TwitterAPI.io Key 或自建 RSSHub 实例。",
        if errs.is_empty() {
            "公开接口受限".to_string()
        } else {
            errs.join("；")
        }
    ))
}

fn parse_x_syndication_html(
    state: &SipState,
    feed_id: &str,
    handle: &str,
    html: &str,
) -> Option<(String, Option<String>, Vec<RssArticle>)> {
    static NEXT_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<script[^>]*id=["']__NEXT_DATA__["'][^>]*>(.*?)</script>"#).unwrap()
    });
    let json_str = NEXT_RE.captures(html)?.get(1)?.as_str();
    let v: Value = serde_json::from_str(json_str).ok()?;
    let entries = v.pointer("/props/pageProps/timeline/entries")?.as_array()?;
    let mut display_name = format!("@{handle}");
    let mut avatar: Option<String> = None;
    let mut out = Vec::new();

    for entry in entries.iter().take(25) {
        let Some(tw) = entry.pointer("/content/tweet") else {
            continue;
        };
        let tid = tw
            .get("id_str")
            .and_then(Value::as_str)
            .unwrap_or("");
        if tid.is_empty() {
            continue;
        }
        let user = tw.get("user").unwrap_or(&Value::Null);
        let name = user
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(handle)
            .to_string();
        let uname = user
            .get("screen_name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(handle)
            .to_string();
        if display_name.starts_with('@') {
            display_name = name.clone();
        }
        if avatar.is_none() {
            avatar = user
                .get("profile_image_url_https")
                .and_then(Value::as_str)
                .map(|u| proxy_if_needed(state, &u.replace("_normal", "_bigger")));
        }
        let text = tw
            .get("full_text")
            .or_else(|| tw.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let created = tw.get("created_at").and_then(Value::as_str).unwrap_or("");
        let ts = parse_weibo_time_ms(created);
        let link = format!("https://x.com/{uname}/status/{tid}");
        let mut images = Vec::new();
        if let Some(media) = tw
            .pointer("/extended_entities/media")
            .or_else(|| tw.pointer("/entities/media"))
            .and_then(Value::as_array)
        {
            for m in media.iter().take(4) {
                if let Some(u) = m.get("media_url_https").and_then(Value::as_str) {
                    images.push(proxy_if_needed(state, u));
                }
            }
        }
        let meta = SocialPostMeta {
            platform: "x".to_string(),
            author: name.clone(),
            handle: format!("@{uname}"),
            avatar: avatar.clone(),
            images: images.clone(),
            quoted: None,
            likes: tw.get("favorite_count").and_then(Value::as_i64).unwrap_or(0),
            reposts: tw.get("retweet_count").and_then(Value::as_i64).unwrap_or(0),
            replies: tw.get("reply_count").and_then(Value::as_i64).unwrap_or(0),
            is_repost: false,
        };
        out.push(RssArticle {
            id: format!("social:x:{tid}"),
            source_id: feed_id.to_string(),
            source_name: name.clone(),
            origin: "social".to_string(),
            title: make_post_title(&text, &name),
            title_zh: None,
            summary: text.chars().take(280).collect(),
            link,
            image: images.first().cloned(),
            audio_url: None,
            video_url: None,
            published: Some(created.to_string()),
            published_ts: ts,
            content_html: Some(text),
            rewrite_title: None,
            rewrite_body: None,
            translation_md: None,
            is_read: false,
            is_bookmarked: false,
            has_rewrite: false,
            has_translation: false,
            local_path: None,
            labels: vec!["X".to_string()],
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 1,
            highlight_count: 0,
            social_meta_json: serde_json::to_string(&meta).ok(),
        });
    }
    out.sort_by(|a, b| b.published_ts.cmp(&a.published_ts));
    Some((display_name, avatar, out))
}

async fn fetch_bluesky_user(
    state: &SipState,
    feed_id: &str,
    handle: &str,
) -> Result<(String, Option<String>, String, Vec<RssArticle>)> {
    let clean = handle.trim().trim_start_matches('@');
    let site_url = format!("https://bsky.app/profile/{clean}");
    let url = format!(
        "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor={}&limit=25",
        urlencoding::encode(clean)
    );
    let resp = state.http.get(&url).send().await?.error_for_status()?;
    let v: Value = resp.json().await?;
    let feed = v
        .get("feed")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut display_name = format!("@{clean}");
    let mut avatar: Option<String> = None;
    let mut out = Vec::new();

    for item in &feed {
        let Some(post) = item.get("post") else {
            continue;
        };
        let uri = post.get("uri").and_then(Value::as_str).unwrap_or("");
        let rkey = uri.rsplit('/').next().unwrap_or("");
        if rkey.is_empty() {
            continue;
        }
        let author = post.get("author").unwrap_or(&Value::Null);
        let a_handle = author.get("handle").and_then(Value::as_str).unwrap_or(clean);
        let a_name = author
            .get("displayName")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(a_handle)
            .to_string();
        if display_name.starts_with('@') && a_handle.eq_ignore_ascii_case(clean) {
            display_name = a_name.clone();
        }
        let a_avatar = author.get("avatar").and_then(Value::as_str).map(String::from);
        if avatar.is_none() && a_handle.eq_ignore_ascii_case(clean) {
            avatar = a_avatar.clone();
        }
        let record = post.get("record").unwrap_or(&Value::Null);
        let text = record.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let created = record.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let ts = chrono::DateTime::parse_from_rfc3339(created)
            .map(|d| d.timestamp_millis())
            .unwrap_or(0);
        let link = format!("https://bsky.app/profile/{a_handle}/post/{rkey}");

        let mut images = Vec::new();
        if let Some(imgs) = post.pointer("/embed/images").and_then(Value::as_array) {
            for im in imgs.iter().take(4) {
                if let Some(u) = im.get("fullsize").or_else(|| im.get("thumb")).and_then(Value::as_str) {
                    images.push(u.to_string());
                }
            }
        }
        let meta = SocialPostMeta {
            platform: "bluesky".to_string(),
            author: a_name.clone(),
            handle: format!("@{a_handle}"),
            avatar: a_avatar,
            images: images.clone(),
            quoted: None,
            likes: post.get("likeCount").and_then(Value::as_i64).unwrap_or(0),
            reposts: post.get("repostCount").and_then(Value::as_i64).unwrap_or(0),
            replies: post.get("replyCount").and_then(Value::as_i64).unwrap_or(0),
            is_repost: item.get("reason").is_some_and(|r| !r.is_null()),
        };

        out.push(RssArticle {
            id: format!("social:bsky:{}", sha256_short(uri)),
            source_id: feed_id.to_string(),
            source_name: a_name.clone(),
            origin: "social".to_string(),
            title: make_post_title(&text, &a_name),
            title_zh: None,
            summary: text.chars().take(280).collect(),
            link,
            image: images.first().cloned(),
            audio_url: None,
            video_url: None,
            published: Some(created.to_string()),
            published_ts: ts,
            content_html: Some(text),
            rewrite_title: None,
            rewrite_body: None,
            translation_md: None,
            is_read: false,
            is_bookmarked: false,
            has_rewrite: false,
            has_translation: false,
            local_path: None,
            labels: vec!["Bluesky".to_string()],
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 1,
            highlight_count: 0,
            social_meta_json: serde_json::to_string(&meta).ok(),
        });
    }
    Ok((display_name, avatar, site_url, out))
}

async fn fetch_social_rss_xml(
    state: &SipState,
    feed_id: &str,
    url: &str,
    platform: &str,
    handle: &str,
    avatar: Option<String>,
) -> Result<(String, Option<String>, Vec<RssArticle>)> {
    let resp = state
        .http
        .get(url)
        .header("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml")
        .send()
        .await?
        .error_for_status()?;
    let xml = resp.text().await?;
    let (title, site_url, mut articles) = parse_feed_xml(feed_id, url, handle, &xml)?;
    let label = match platform {
        "x" => "X",
        "weibo" => "微博",
        "bluesky" => "Bluesky",
        "mastodon" => "Mastodon",
        _ => "RSSHub",
    };
    for art in &mut articles {
        art.origin = "social".to_string();
        let html = art.content_html.as_deref().unwrap_or(&art.summary);
        let plain = strip_tags_keep_breaks(html);
        let imgs: Vec<String> = extract_all_images(html)
            .into_iter()
            .map(|u| proxy_if_needed(state, &u))
            .collect();
        if art.image.is_none() {
            art.image = imgs.first().cloned();
        } else if let Some(ref im) = art.image {
            art.image = Some(proxy_if_needed(state, im));
        }
        let meta = SocialPostMeta {
            platform: platform.to_string(),
            author: title.clone(),
            handle: handle.to_string(),
            avatar: avatar.clone(),
            images: imgs,
            quoted: None,
            likes: 0,
            reposts: 0,
            replies: 0,
            is_repost: false,
        };
        if !plain.is_empty() {
            art.summary = plain.chars().take(280).collect();
            art.content_html = Some(plain);
        }
        art.labels = vec![label.to_string()];
        art.social_meta_json = serde_json::to_string(&meta).ok();
    }
    Ok((title, site_url, articles))
}

async fn resolve_weibo_name_to_uid(state: &SipState, name: &str) -> Result<String> {
    let hits = search_weibo_live(state, name).await;
    if let Some(first) = hits.into_iter().next() {
        if let Some(uid) = first.input_url.rsplit('/').next() {
            if uid.chars().all(|c| c.is_ascii_digit()) {
                return Ok(uid.to_string());
            }
        }
    }
    Err(anyhow!("未能将微博昵称「{name}」解析为 UID，请直接搜索并选择博主"))
}

async fn fetch_by_target(
    state: &SipState,
    feed_id: &str,
    target: &SocialTarget,
    bypass_cooldown: bool,
) -> Result<SocialFetchOutcome> {
    match target {
        SocialTarget::WeiboUid { uid } => {
            let (name, av, site, arts) = fetch_weibo_user(state, feed_id, uid).await?;
            Ok(SocialFetchOutcome {
                title: name,
                avatar: av,
                site_url: Some(site),
                articles: arts,
                fetch_mode: "weibo_direct",
                notice: None,
            })
        }
        SocialTarget::WeiboName { name } => {
            let uid = resolve_weibo_name_to_uid(state, name).await?;
            let (uname, av, site, arts) = fetch_weibo_user(state, feed_id, &uid).await?;
            Ok(SocialFetchOutcome {
                title: uname,
                avatar: av,
                site_url: Some(site),
                articles: arts,
                fetch_mode: "weibo_direct",
                notice: None,
            })
        }
        SocialTarget::X { handle } => {
            fetch_x_user(state, feed_id, handle, bypass_cooldown).await
        }
        SocialTarget::Bluesky { handle } => {
            let (name, av, site, arts) = fetch_bluesky_user(state, feed_id, handle).await?;
            Ok(SocialFetchOutcome {
                title: name,
                avatar: av,
                site_url: Some(site),
                articles: arts,
                fetch_mode: "bluesky_public",
                notice: None,
            })
        }
        SocialTarget::RssHub { route } => {
            let url = expand_rsshub_url(state, route);
            let (title, site, arts) = fetch_social_rss_xml(
                state,
                feed_id,
                &url,
                target.platform(),
                &target.handle_label(),
                None,
            )
            .await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site,
                articles: arts,
                fetch_mode: "rsshub",
                notice: None,
            })
        }
        SocialTarget::DirectFeed {
            url,
            platform,
            handle,
        } => {
            let (title, site, arts) =
                fetch_social_rss_xml(state, feed_id, url, platform, handle, None).await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site,
                articles: arts,
                fetch_mode: "direct_feed",
                notice: None,
            })
        }
    }
}

pub async fn preview_social(state: &SipState, input: &str, custom_title: Option<&str>) -> Result<Value> {
    let target = resolve_social_target(input)
        .ok_or_else(|| anyhow!("无法识别的动态链接或路由：{input}"))?;
    let canonical = target.canonical_url();
    let feed_id = format!("preview-social:{}", sha256_short(&canonical.to_lowercase()));
    let mut outcome = fetch_by_target(state, &feed_id, &target, false).await?;
    outcome.articles.truncate(25);
    let final_title = custom_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or(outcome.title);
    Ok(json!({
        "feedUrl": canonical,
        "title": final_title,
        "platform": target.platform(),
        "handle": target.handle_label(),
        "avatar": outcome.avatar,
        "siteUrl": outcome.site_url,
        "fetchMode": outcome.fetch_mode,
        "notice": outcome.notice,
        "articles": outcome.articles,
    }))
}

pub async fn subscribe_social(
    state: &SipState,
    input: &str,
    custom_title: Option<&str>,
    group_name: Option<&str>,
) -> Result<(PersonalFeed, usize)> {
    let target = resolve_social_target(input)
        .ok_or_else(|| anyhow!("请输入 X / 微博 / Bluesky 主页链接或 rsshub:// 路由"))?;
    let canonical = target.canonical_url();
    let feed_id = format!("social:{}", sha256_short(&canonical.to_lowercase()));
    let outcome = fetch_by_target(state, &feed_id, &target, false).await?;
    let final_title = custom_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or(outcome.title);
    let now = chrono::Utc::now().timestamp_millis();
    let feed = PersonalFeed {
        id: feed_id,
        title: final_title,
        url: canonical,
        group_name: group_name.unwrap_or("").trim().to_string(),
        site_url: outcome.site_url,
        updated_at: now,
        last_error: None,
        unread_count: outcome.articles.len() as i64,
        feed_kind: "social".to_string(),
        platform: target.platform().to_string(),
        handle: target.handle_label(),
        avatar_url: outcome.avatar,
    };
    let count = outcome.articles.len();
    {
        let mut db = state.rss_db.lock();
        db.upsert_personal_feed(&feed)?;
        db.upsert_articles(&outcome.articles)?;
    }
    Ok((feed, count))
}

pub async fn refresh_social_feed(state: &SipState, feed: &PersonalFeed) -> Result<usize> {
    let target = resolve_social_target(&feed.url)
        .ok_or_else(|| anyhow!("无法解析动态订阅地址：{}", feed.url))?;
    match fetch_by_target(state, &feed.id, &target, false).await {
        Ok(outcome) => {
            let count = outcome.articles.len();
            let mut updated = feed.clone();
            if updated.title.trim().is_empty() {
                updated.title = outcome.title;
            }
            if outcome.avatar.is_some() {
                updated.avatar_url = outcome.avatar;
            }
            if outcome.site_url.is_some() {
                updated.site_url = outcome.site_url;
            }
            updated.updated_at = chrono::Utc::now().timestamp_millis();
            updated.last_error = None;
            let mut db = state.rss_db.lock();
            db.upsert_personal_feed(&updated)?;
            db.upsert_articles(&outcome.articles)?;
            Ok(count)
        }
        Err(e) => {
            let msg = e.to_string();
            let _ = state.rss_db.lock().set_personal_feed_error(&feed.id, Some(&msg));
            Err(e)
        }
    }
}

pub async fn refresh_all_social_feeds(state: &SipState) -> Result<(usize, usize)> {
    let feeds: Vec<PersonalFeed> = state
        .rss_db
        .lock()
        .list_personal_feeds()?
        .into_iter()
        .filter(|f| f.feed_kind == "social")
        .collect();
    let mut ok = 0usize;
    let mut total = 0usize;
    for feed in feeds {
        if let Ok(n) = refresh_social_feed(state, &feed).await {
            ok += 1;
            total += n;
        }
    }
    Ok((ok, total))
}

pub fn social_picks() -> Vec<SocialSearchPerson> {
    let rows: &[(&str, &str, &str, &str, &str, &str)] = &[
        // (platform, name, handle, input_url, bio, category)
        ("x", "向阳乔木", "@vista8", "https://x.com/vista8", "AI 产品深度实测、独立开发与创作方法论。", "AI 与产品"),
        ("x", "Andrej Karpathy", "@karpathy", "https://x.com/karpathy", "Eureka Labs 创始人，前 Tesla/OpenAI 核心研究者，大模型科普与第一性原理思考。", "AI 研究"),
        ("x", "Sam Altman", "@sama", "https://x.com/sama", "OpenAI CEO，AI 行业趋势与前沿发布。", "AI 前沿"),
        ("x", "Ethan Mollick", "@emollick", "https://x.com/emollick", "沃顿商学院教授，《Co-Intelligence》作者，持续评测模型在真实工作中的能力。", "AI 应用"),
        ("x", "Simon Willison", "@simonw", "https://x.com/simonw", "Datasette 与 LLM CLI 作者，高密度 AI 工程工具实测。", "独立开发"),
        ("x", "Paul Graham", "@paulg", "https://x.com/paulg", "Y Combinator 联合创始人，创业与写作随笔。", "创业与写作"),
        ("x", "Guillermo Rauch", "@rauchg", "https://x.com/rauchg", "Vercel CEO，前端工程与 AI Native Web 产品趋势。", "产品与工程"),
        ("x", "宝玉", "@dotey", "https://x.com/dotey", "高质量中文 AI 译介、论文与工具洞察。", "AI 与产品"),
        ("x", "歸藏 (Guizang)", "@op7418", "https://x.com/op7418", "AI 设计工具、视觉生成与前沿产品体验分享。", "AI 与设计"),
        ("x", "Pieter Levels", "@levelsio", "https://x.com/levelsio", "独立开发者代表，公开分享产品收入与快速实验。", "独立开发"),
        ("x", "swyx", "@swyx", "https://x.com/swyx", "Latent Space 联合主播，AI Engineer 社区发起人。", "AI 工程"),
        ("x", "Anthropic", "@AnthropicAI", "https://x.com/AnthropicAI", "Claude 官方发布、对齐研究与开发者更新。", "AI 前沿"),
        ("x", "Google DeepMind", "@GoogleDeepMind", "https://x.com/GoogleDeepMind", "Gemini 与前沿科学 AI 研究进展。", "AI 前沿"),
        ("x", "OpenAI", "@OpenAI", "https://x.com/OpenAI", "模型发布与官方研究动态。", "AI 前沿"),
        ("weibo", "雷军", "uid:1749127163", "https://weibo.com/u/1749127163", "小米创办人，产品思考、智能硬件与汽车动态。", "科技与商业"),
        ("weibo", "阮一峰", "uid:1400854834", "https://weibo.com/u/1400854834", "科技爱好者周刊作者，软件工程与开源生态观察。", "技术与阅读"),
        ("weibo", "冯大辉", "uid:1557721227", "https://weibo.com/u/1557721227", "无码科技创始人，互联网产品与行业锐评。", "科技与商业"),
        ("weibo", "和菜头", "uid:1195242865", "https://weibo.com/u/1195242865", "槽边往事作者，随笔、生活观察与写作。", "人文与写作"),
        ("weibo", "少数派sspai", "uid:1763864245", "https://weibo.com/u/1763864245", "高效数字生活、工具测评与工作流分享。", "效率与工具"),
        ("weibo", "机器之心", "uid:5703921756", "https://weibo.com/u/5703921756", "人工智能论文速递、模型评测与产业新闻。", "AI 前沿"),
        ("weibo", "量子位", "uid:6105753431", "https://weibo.com/u/6105753431", "AI 行业动态、开源项目与科技热点。", "AI 前沿"),
        ("weibo", "宝玉xp", "uid:1727858283", "https://weibo.com/u/1727858283", "AI 资讯翻译、Prompt 与工程实践分享。", "AI 与产品"),
        ("bluesky", "Simon Willison", "@simonwillison.net", "https://bsky.app/profile/simonwillison.net", "Bluesky 同步更新的 AI 工程日志（免登录免费直连）。", "独立开发"),
        ("bluesky", "Ethan Mollick", "@emollick.bsky.social", "https://bsky.app/profile/emollick.bsky.social", "AI 研究与教学一线实测（Bluesky 免费直连）。", "AI 应用"),
        ("bluesky", "Paul Graham (Archive)", "@paulg.bsky.social", "https://bsky.app/profile/paulg.bsky.social", "创业与写作精华分享。", "创业与写作"),
    ];
    rows.iter()
        .map(|(platform, name, handle, url, bio, cat)| SocialSearchPerson {
            id: format!("pick:{platform}:{handle}"),
            platform: (*platform).to_string(),
            name: (*name).to_string(),
            handle: (*handle).to_string(),
            bio: (*bio).to_string(),
            avatar: None,
            followers: None,
            input_url: (*url).to_string(),
            category: (*cat).to_string(),
            curated: true,
            subscribed: false,
        })
        .collect()
}

async fn search_weibo_live(state: &SipState, query: &str) -> Vec<SocialSearchPerson> {
    let container = format!("100103type=3&q={query}&t=0");
    let url = format!(
        "https://m.weibo.cn/api/container/getIndex?containerid={}",
        urlencoding::encode(&container)
    );
    let mut req = state
        .http
        .get(&url)
        .header("User-Agent", MOBILE_UA)
        .header("Referer", "https://m.weibo.cn/search")
        .header("X-Requested-With", "XMLHttpRequest")
        .header("Accept", "application/json, text/plain, */*");
    if let Some(c) = get_secret(state, KEY_WEIBO_COOKIE) {
        req = req.header("Cookie", c);
    }
    let Ok(resp) = req.send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(v) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let Some(cards) = v.pointer("/data/cards").and_then(Value::as_array) else {
        return out;
    };
    for card in cards {
        let group = card
            .get("card_group")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        for item in group {
            let Some(user) = item.get("user") else {
                continue;
            };
            let uid = user
                .get("id")
                .and_then(|x| x.as_i64().map(|n| n.to_string()).or_else(|| x.as_str().map(String::from)))
                .unwrap_or_default();
            let name = user.get("screen_name").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if uid.is_empty() || name.is_empty() {
                continue;
            }
            let bio = item
                .get("desc1")
                .and_then(Value::as_str)
                .or_else(|| user.get("description").and_then(Value::as_str))
                .unwrap_or("")
                .trim()
                .to_string();
            let followers = item
                .get("desc2")
                .and_then(Value::as_str)
                .or_else(|| user.get("followers_count_str").and_then(Value::as_str))
                .map(String::from);
            let avatar = user
                .get("profile_image_url")
                .and_then(Value::as_str)
                .map(|u| proxy_if_needed(state, u));
            out.push(SocialSearchPerson {
                id: format!("wb:{uid}"),
                platform: "weibo".to_string(),
                name,
                handle: format!("uid:{uid}"),
                bio,
                avatar,
                followers,
                input_url: format!("https://weibo.com/u/{uid}"),
                category: "微博搜索".to_string(),
                curated: false,
                subscribed: false,
            });
            if out.len() >= 8 {
                return out;
            }
        }
    }
    out
}

async fn search_x_live(state: &SipState, query: &str) -> Vec<SocialSearchPerson> {
    let Some(api_key) = get_secret(state, KEY_TWITTERAPI_KEY) else {
        return Vec::new();
    };
    let url = format!(
        "https://api.twitterapi.io/twitter/user/search?query={}",
        urlencoding::encode(query)
    );
    let Ok(resp) = state.http.get(&url).header("X-API-Key", api_key).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(v) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let users = v
        .get("users")
        .or_else(|| v.pointer("/data/users"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    users
        .into_iter()
        .take(8)
        .filter_map(|u| {
            let uname = u.get("userName").or_else(|| u.get("screen_name")).and_then(Value::as_str)?;
            let name = u.get("name").and_then(Value::as_str).unwrap_or(uname);
            let bio = u.get("description").and_then(Value::as_str).unwrap_or("").to_string();
            let avatar = u
                .get("profilePicture")
                .or_else(|| u.get("profile_image_url_https"))
                .and_then(Value::as_str)
                .map(|s| proxy_if_needed(state, s));
            let followers = u.get("followers").and_then(Value::as_i64).map(|n| {
                if n >= 10_000 {
                    format!("{:.1}万 关注", n as f64 / 10_000.0)
                } else {
                    format!("{n} 关注")
                }
            });
            Some(SocialSearchPerson {
                id: format!("x:{uname}"),
                platform: "x".to_string(),
                name: name.to_string(),
                handle: format!("@{uname}"),
                bio,
                avatar,
                followers,
                input_url: format!("https://x.com/{uname}"),
                category: "X 搜索".to_string(),
                curated: false,
                subscribed: false,
            })
        })
        .collect()
}

async fn search_bluesky_live(state: &SipState, query: &str) -> Vec<SocialSearchPerson> {
    let url = format!(
        "https://public.api.bsky.app/xrpc/app.bsky.actor.searchActors?q={}&limit=6",
        urlencoding::encode(query)
    );
    let Ok(resp) = state.http.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(v) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let actors = v.get("actors").and_then(Value::as_array).cloned().unwrap_or_default();
    actors
        .into_iter()
        .filter_map(|a| {
            let handle = a.get("handle").and_then(Value::as_str)?;
            let name = a
                .get("displayName")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(handle);
            let bio = a.get("description").and_then(Value::as_str).unwrap_or("").to_string();
            let avatar = a.get("avatar").and_then(Value::as_str).map(String::from);
            Some(SocialSearchPerson {
                id: format!("bsky:{handle}"),
                platform: "bluesky".to_string(),
                name: name.to_string(),
                handle: format!("@{handle}"),
                bio,
                avatar,
                followers: None,
                input_url: format!("https://bsky.app/profile/{handle}"),
                category: "Bluesky 搜索".to_string(),
                curated: false,
                subscribed: false,
            })
        })
        .collect()
}

pub async fn search_people(
    state: &SipState,
    query: &str,
    platform_filter: Option<&str>,
) -> Result<Value> {
    let q = query.trim();
    let subscribed_urls: std::collections::HashSet<String> = state
        .rss_db
        .lock()
        .list_personal_feeds()
        .unwrap_or_default()
        .into_iter()
        .map(|f| f.url.trim().trim_end_matches('/').to_ascii_lowercase())
        .collect();

    let pf = platform_filter.unwrap_or("all").trim().to_ascii_lowercase();
    let match_pf = |p: &str| pf.is_empty() || pf == "all" || pf == p;

    if q.is_empty() {
        let mut picks: Vec<SocialSearchPerson> = social_picks()
            .into_iter()
            .filter(|p| match_pf(&p.platform))
            .collect();
        for p in &mut picks {
            p.subscribed = subscribed_urls.contains(&p.input_url.to_ascii_lowercase());
        }
        return Ok(json!({ "results": picks, "curatedOnly": true }));
    }

    let q_low = q.to_lowercase();
    let terms: Vec<&str> = q_low.split_whitespace().collect();
    let mut results: Vec<SocialSearchPerson> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    // 1. Curated directory hits (instant)
    for mut p in social_picks() {
        if !match_pf(&p.platform) {
            continue;
        }
        let hay = format!("{} {} {} {}", p.name, p.handle, p.bio, p.category).to_lowercase();
        if terms.iter().all(|t| hay.contains(t)) {
            let key = p.input_url.to_ascii_lowercase();
            if seen.insert(key.clone()) {
                p.subscribed = subscribed_urls.contains(&key);
                results.push(p);
            }
        }
    }

    // 2. Concurrent live search across Weibo, X (if key configured), and Bluesky
    let (wb_hits, x_hits, bsky_hits) = tokio::join!(
        async {
            if match_pf("weibo") {
                search_weibo_live(state, q).await
            } else {
                Vec::new()
            }
        },
        async {
            if match_pf("x") {
                search_x_live(state, q).await
            } else {
                Vec::new()
            }
        },
        async {
            if match_pf("bluesky") {
                search_bluesky_live(state, q).await
            } else {
                Vec::new()
            }
        }
    );

    for mut p in wb_hits.into_iter().chain(x_hits).chain(bsky_hits) {
        let key = p.input_url.to_ascii_lowercase();
        if seen.insert(key.clone()) {
            p.subscribed = subscribed_urls.contains(&key);
            results.push(p);
        }
    }

    // 3. Direct handle shortcut if query looks like an X handle (e.g. "karpathy" or "@karpathy")
    let stripped = q.trim_start_matches('@');
    if match_pf("x")
        && !stripped.is_empty()
        && stripped.len() <= 24
        && stripped.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        let direct_url = format!("https://x.com/{stripped}");
        let key = direct_url.to_ascii_lowercase();
        if seen.insert(key.clone()) {
            results.push(SocialSearchPerson {
                id: format!("direct:x:{stripped}"),
                platform: "x".to_string(),
                name: format!("@{stripped}"),
                handle: format!("@{stripped}"),
                bio: "直接预览或订阅该 X (Twitter) 账号的时间线".to_string(),
                avatar: None,
                followers: None,
                input_url: direct_url,
                category: "直达账号".to_string(),
                curated: false,
                subscribed: subscribed_urls.contains(&key),
            });
        }
    }

    // 4. Direct numeric UID shortcut for Weibo
    if match_pf("weibo") && stripped.len() >= 6 && stripped.chars().all(|c| c.is_ascii_digit()) {
        let direct_url = format!("https://weibo.com/u/{stripped}");
        let key = direct_url.to_ascii_lowercase();
        if seen.insert(key.clone()) {
            results.push(SocialSearchPerson {
                id: format!("direct:wb:{stripped}"),
                platform: "weibo".to_string(),
                name: format!("微博用户 {stripped}"),
                handle: format!("uid:{stripped}"),
                bio: "直接按 UID 预览或订阅该微博博主".to_string(),
                avatar: None,
                followers: None,
                input_url: direct_url,
                category: "直达账号".to_string(),
                curated: false,
                subscribed: subscribed_urls.contains(&key),
            });
        }
    }

    results.truncate(30);
    Ok(json!({ "results": results, "curatedOnly": false }))
}

pub async fn test_social_connection(state: &SipState, platform: &str) -> Result<Value> {
    let started = std::time::Instant::now();
    match platform {
        "weibo" => {
            let (name, _, _, arts) = fetch_weibo_user(state, "test:wb", "1749127163").await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("微博直连成功（已读取「{name}」最新 {} 条）", arts.len()),
            }))
        }
        "x" => {
            let outcome = fetch_x_user(state, "test:x", "OpenAI", true).await?;
            let msg = match outcome.fetch_mode {
                "twitterapi" => format!(
                    "TwitterAPI.io 实时通道成功（已读取「{}」最新 {} 条）",
                    outcome.title,
                    outcome.articles.len()
                ),
                "x_cookie" => format!(
                    "X 小号 Cookie 直连成功（实时最新时间线 · 已读取「{}」最新 {} 条）",
                    outcome.title,
                    outcome.articles.len()
                ),
                "rsshub" => format!(
                    "RSSHub 通道成功（已读取「{}」最新 {} 条）",
                    outcome.title,
                    outcome.articles.len()
                ),
                _ => format!(
                    "免登录公开快照可达（仅历史热门 · 已读取「{}」{} 条；如需实时最新请配置 X 小号 Cookie 或 TwitterAPI.io Key）",
                    outcome.title,
                    outcome.articles.len()
                ),
            };
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "fetchMode": outcome.fetch_mode,
                "notice": outcome.notice,
                "message": msg,
            }))
        }
        "rsshub" => {
            let base = clean_rsshub_base(&state.rss_db.lock().get_sip_settings().rsshub_base_url);
            let resp = state.http.get(&base).send().await?;
            if resp.status().is_success() || resp.status().as_u16() == 403 {
                Ok(json!({
                    "ok": true,
                    "ms": started.elapsed().as_millis() as i64,
                    "message": format!("RSSHub 实例可达（HTTP {} · {base}）", resp.status().as_u16()),
                }))
            } else {
                Err(anyhow!("RSSHub 返回 HTTP {}", resp.status().as_u16()))
            }
        }
        _ => Err(anyhow!("未知测试平台：{platform}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_x_weibo_bluesky_and_rsshub_targets() {
        assert_eq!(
            resolve_social_target("https://x.com/vista8"),
            Some(SocialTarget::X { handle: "vista8".into() })
        );
        assert_eq!(
            resolve_social_target("twitter.com/karpathy/status/123"),
            Some(SocialTarget::X { handle: "karpathy".into() })
        );
        assert_eq!(
            resolve_social_target("https://weibo.com/u/1749127163"),
            Some(SocialTarget::WeiboUid { uid: "1749127163".into() })
        );
        assert_eq!(
            resolve_social_target("https://m.weibo.cn/u/1400854834"),
            Some(SocialTarget::WeiboUid { uid: "1400854834".into() })
        );
        assert_eq!(
            resolve_social_target("https://bsky.app/profile/simonwillison.net"),
            Some(SocialTarget::Bluesky { handle: "simonwillison.net".into() })
        );
        assert_eq!(
            resolve_social_target("rsshub://twitter/user/sama"),
            Some(SocialTarget::RssHub { route: "twitter/user/sama".into() })
        );
        assert_eq!(
            resolve_social_target("rsshub://weibo/user/1749127163").unwrap().platform(),
            "weibo"
        );
    }

    #[test]
    fn curated_social_picks_cover_x_weibo_and_bluesky() {
        let picks = social_picks();
        assert!(picks.iter().any(|p| p.platform == "x" && p.handle == "@vista8"));
        assert!(picks.iter().any(|p| p.platform == "weibo" && p.name == "雷军"));
        assert!(picks.iter().any(|p| p.platform == "bluesky"));
    }

    #[test]
    fn parses_weibo_desktop_ajax_mymblog_items() {
        let list = vec![
            json!({
                "idstr": "5001",
                "mblogid": "AbCd1",
                "created_at": "Sat Dec 12 08:00:00 +0800 2026",
                "text_raw": "旧一条微博动态",
                "user": { "screen_name": "雷军", "avatar_hd": "https://tvax1.sinaimg.cn/a.jpg" },
                "attitudes_count": 100
            }),
            json!({
                "idstr": "5002",
                "mblogid": "AbCd2",
                "created_at": "Sun Dec 13 18:00:00 +0800 2026",
                "text_raw": "最新一条微博动态",
                "user": { "screen_name": "雷军", "avatar_hd": "https://tvax1.sinaimg.cn/a.jpg" },
                "pic_ids": ["p1"],
                "pic_infos": {
                    "p1": { "largest": { "url": "https://wx1.sinaimg.cn/large/p1.jpg" } }
                },
                "attitudes_count": 500
            }),
        ];
        let (name, av, arts) =
            parse_weibo_desktop_ajax_list(|u| format!("/p?u={u}"), "social:wb", "1749127163", "1749127163", None, &list);
        assert_eq!(name, "雷军");
        assert!(av.is_some());
        assert_eq!(arts.len(), 2);
        assert_eq!(arts[0].id, "social:wb:5002");
        assert_eq!(arts[0].image.as_deref(), Some("/p?u=https://wx1.sinaimg.cn/large/p1.jpg"));
        assert_eq!(arts[1].id, "social:wb:5001");
    }
}
