/**
 * [INPUT]: depends on state::SipState, rss_db::RssArticle, social::{clean_social_text, plain_social_text_to_html, KEY_X_COOKIE, SocialPostMeta, SocialQuotedPost}, x_bookmarks::{XBookmarkInput, XExternalUrl, XMediaItem, XMetrics, XQuotedTweet}, reqwest, regex, serde_json, chrono, tokio
 * [OUTPUT]: exports X Cookie direct GraphQL client (UserByScreenName, UserTweets, Bookmarks, DeleteBookmark), self-healing queryId discovery, and 4-layer account safety guardrails (per-handle cooldown, serial jitter pacing, 429/401/403 circuit breaker)
 * [POS]: Dedicated X authenticated timeline & bookmarks engine in ext/sip-native isolating GraphQL protocol and anti-rate-limit protections
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::rss_db::RssArticle;
use crate::social::{
    clean_social_text, plain_social_text_to_html, SocialPostMeta, SocialQuotedPost, KEY_X_COOKIE,
};
use crate::state::SipState;
use crate::x_bookmarks::{XBookmarkInput, XExternalUrl, XMediaItem, XMetrics, XQuotedTweet};
use anyhow::{anyhow, Result};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// X's public static web client bearer token (embedded in x.com main JS bundle, not a user secret).
const X_WEB_BEARER: &str = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

const TWITTER_OPENAPI_PLACEHOLDER_URL: &str =
    "https://raw.githubusercontent.com/fa0311/twitter-openapi/refs/heads/main/src/config/placeholder.json";

const DEFAULT_USER_BY_SCREEN_NAME_QID: &str = "AMIBMjtxEEATh4z8V9GtRg";
const DEFAULT_USER_TWEETS_QID: &str = "7_KBXBpG0zBPRN6UCIV0-w";
const FALLBACK_USER_BY_SCREEN_NAME_QIDS: &[&str] = &[
    "AMIBMjtxEEATh4z8V9GtRg",
    "xmU6X_CKVnQ5lSrCbAmJsg",
    "G3KGOASz96M-Qu0nwmGXNg",
    "NimuplG1OB7Fd2btCLdBOw",
];
const FALLBACK_USER_TWEETS_QIDS: &[&str] = &[
    "7_KBXBpG0zBPRN6UCIV0-w",
    "QWF3SzpHmykQHsQMixG0cg",
    "V1ze5q3ijDS1VeLwFR0m7g",
];
const FALLBACK_BOOKMARKS_QIDS: &[&str] = &[
    "fjf5b5Lu82lYMSBRhppK2g",
    "tmd4ifV8RHltL8ygqrZTvw",
    "qToeLeMs43Q8cr7tVTAmaQ",
    "xLjCVdfNFzrPYl2OCLinKZ",
];
const FALLBACK_DELETE_BOOKMARK_QIDS: &[&str] = &["Wlmlj2-xzyS1GN3a6cj-mQ"];

const HANDLE_COOLDOWN_SECS: u64 = 15 * 60; // Guardrail 1: 15-min per-handle cooldown
const SERIAL_PACE_MS: u64 = 2200; // Guardrail 2: >= 2.2s serial spacing between requests
const CIRCUIT_BREAK_SECS: i64 = 60 * 60; // Guardrail 3: 60-min circuit breaker on 429/401/403

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedXCookie {
    pub auth_token: String,
    pub ct0: Option<String>,
    pub raw_cookie: String,
}

#[derive(Default)]
struct XGuardState {
    /// Handle (lowercase) -> last successful fetch instant
    handle_last_fetch: HashMap<String, Instant>,
    /// Handle (lowercase) -> cached numeric rest_id (avoids repeating UserByScreenName)
    rest_id_cache: HashMap<String, String>,
    /// Dynamic queryId & features cache discovered from twitter-openapi / x.com bundles
    qid_user_by_screen_name: Option<String>,
    qid_user_tweets: Option<String>,
    qid_bookmarks: Option<String>,
    qid_delete_bookmark: Option<String>,
    op_features: HashMap<String, String>,
    qid_fetched_at: Option<Instant>,
    /// Circuit breaker (epoch secs) when X returns 429 / 401 / 403
    circuit_open_until_epoch: i64,
    circuit_reason: String,
}

static GUARD: Lazy<Mutex<XGuardState>> = Lazy::new(|| Mutex::new(XGuardState::default()));
static SERIAL_PACE_LOCK: Lazy<tokio::sync::Mutex<Option<Instant>>> =
    Lazy::new(|| tokio::sync::Mutex::new(None));

/// Parses either a full browser Cookie string (`auth_token=...; ct0=...`),
/// `auth_token=...` lines, or a raw 40-char hex `auth_token`.
pub fn parse_x_cookie(raw: &str) -> Option<ParsedXCookie> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut auth_token = String::new();
    let mut ct0: Option<String> = None;

    if trimmed.contains('=') {
        for part in trimmed.split(|c| c == ';' || c == '\n') {
            let p = part.trim();
            if let Some((k, v)) = p.split_once('=') {
                let key = k.trim().to_ascii_lowercase();
                let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                if val.is_empty() {
                    continue;
                }
                if key == "auth_token" {
                    auth_token = val;
                } else if key == "ct0" {
                    ct0 = Some(val);
                }
            }
        }
    } else if trimmed.len() >= 20 && trimmed.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        auth_token = trimmed.to_string();
    }

    if auth_token.is_empty() {
        return None;
    }

    let raw_cookie = match &ct0 {
        Some(c) => format!("auth_token={auth_token}; ct0={c}"),
        None => format!("auth_token={auth_token}"),
    };

    Some(ParsedXCookie {
        auth_token,
        ct0,
        raw_cookie,
    })
}

pub fn circuit_status() -> (bool, i64, String) {
    let now = chrono::Utc::now().timestamp();
    let g = GUARD.lock();
    if g.circuit_open_until_epoch > now {
        (true, g.circuit_open_until_epoch - now, g.circuit_reason.clone())
    } else {
        (false, 0, String::new())
    }
}

pub fn reset_circuit_breaker() {
    let mut g = GUARD.lock();
    g.circuit_open_until_epoch = 0;
    g.circuit_reason.clear();
}

pub fn handle_cooldown_remaining_secs(handle: &str) -> u64 {
    let key = handle.trim().trim_start_matches('@').to_ascii_lowercase();
    let g = GUARD.lock();
    if let Some(last) = g.handle_last_fetch.get(&key) {
        let elapsed = last.elapsed().as_secs();
        if elapsed < HANDLE_COOLDOWN_SECS {
            return HANDLE_COOLDOWN_SECS - elapsed;
        }
    }
    0
}

fn trip_circuit(reason: &str) {
    let until = chrono::Utc::now().timestamp() + CIRCUIT_BREAK_SECS;
    let mut g = GUARD.lock();
    g.circuit_open_until_epoch = until;
    g.circuit_reason = reason.to_string();
}

async fn wait_serial_pace() {
    let mut last_guard = SERIAL_PACE_LOCK.lock().await;
    if let Some(prev) = *last_guard {
        // Deterministic pseudo-jitter (2.2s - 3.0s) without pulling rand crate
        let nanos = chrono::Utc::now().timestamp_subsec_nanos() as u64;
        let jitter_ms = nanos % 800;
        let min_gap = Duration::from_millis(SERIAL_PACE_MS + jitter_ms);
        let elapsed = prev.elapsed();
        if elapsed < min_gap {
            tokio::time::sleep(min_gap - elapsed).await;
        }
    }
    *last_guard = Some(Instant::now());
}

fn user_features_json() -> String {
    if let Some(live) = GUARD.lock().op_features.get("UserByScreenName").cloned() {
        return live;
    }
    json!({
        "hidden_profile_subscriptions_enabled": true,
        "profile_label_improvements_pcf_label_in_post_enabled": true,
        "responsive_web_profile_redirect_enabled": true,
        "rweb_tipjar_consumption_enabled": false,
        "verified_phone_label_enabled": false,
        "subscriptions_verification_info_is_identity_verified_enabled": true,
        "subscriptions_verification_info_verified_since_enabled": true,
        "highlights_tweets_tab_ui_enabled": true,
        "responsive_web_twitter_article_notes_tab_enabled": true,
        "subscriptions_feature_can_gift_premium": false,
        "creator_subscriptions_tweet_preview_api_enabled": true,
        "responsive_web_graphql_timeline_navigation_enabled": true
    })
    .to_string()
}

fn tweets_features_json_for(op: &str) -> String {
    if let Some(live) = GUARD.lock().op_features.get(op).cloned() {
        return live;
    }
    const FLAGS: &[(&str, bool)] = &[
        ("rweb_video_screen_enabled", false),
        ("rweb_cashtags_enabled", true),
        ("profile_label_improvements_pcf_label_in_post_enabled", true),
        ("responsive_web_profile_redirect_enabled", true),
        ("rweb_tipjar_consumption_enabled", false),
        ("verified_phone_label_enabled", false),
        ("creator_subscriptions_tweet_preview_api_enabled", true),
        ("responsive_web_graphql_timeline_navigation_enabled", true),
        ("responsive_web_graphql_exclude_directive_enabled", true),
        ("responsive_web_graphql_skip_user_profile_image_extensions_enabled", false),
        ("premium_content_api_read_enabled", false),
        ("communities_web_enable_tweet_community_results_fetch", true),
        ("c9s_tweet_anatomy_moderator_badge_enabled", true),
        ("responsive_web_grok_analyze_button_fetch_trends_enabled", false),
        ("responsive_web_grok_analyze_post_followups_enabled", true),
        ("rweb_cashtags_composer_attachment_enabled", true),
        ("responsive_web_jetfuel_frame", true),
        ("rweb_sports_post_context_enabled", true),
        ("x_elections_post_context_enabled", true),
        ("responsive_web_grok_share_attachment_enabled", true),
        ("responsive_web_grok_annotations_enabled", true),
        ("articles_preview_enabled", true),
        ("responsive_web_edit_tweet_api_enabled", true),
        ("rweb_conversational_replies_downvote_enabled", false),
        ("graphql_is_translatable_rweb_tweet_is_translatable_enabled", true),
        ("view_counts_everywhere_api_enabled", true),
        ("longform_notetweets_consumption_enabled", true),
        ("responsive_web_twitter_article_tweet_consumption_enabled", true),
        ("content_disclosure_indicator_enabled", true),
        ("content_disclosure_ai_generated_indicator_enabled", true),
        ("responsive_web_grok_show_grok_translated_post", true),
        ("responsive_web_grok_analysis_button_from_backend", true),
        ("post_ctas_fetch_enabled", true),
        ("freedom_of_speech_not_reach_fetch_enabled", true),
        ("standardized_nudges_misinfo", true),
        ("tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled", true),
        ("longform_notetweets_rich_text_read_enabled", true),
        ("longform_notetweets_inline_media_enabled", false),
        ("responsive_web_nested_quote_preview_enabled", true),
        ("responsive_web_grok_image_annotation_enabled", true),
        ("responsive_web_grok_imagine_annotation_enabled", true),
        ("responsive_web_made_on_x_label_enabled", false),
        ("responsive_web_grok_community_note_auto_translation_is_enabled", true),
        ("responsive_web_enhance_cards_enabled", false),
        ("tweetypie_unmention_optimization_enabled", true),
        ("rweb_video_timestamps_enabled", true),
        ("responsive_web_media_download_video_enabled", true),
    ];
    let mut map = serde_json::Map::with_capacity(FLAGS.len());
    for &(k, v) in FLAGS {
        map.insert(k.to_string(), Value::Bool(v));
    }
    Value::Object(map).to_string()
}

fn tweets_features_json() -> String {
    tweets_features_json_for("UserTweets")
}

async fn ensure_ct0(state: &SipState, parsed: &ParsedXCookie) -> Result<(String, String)> {
    if let Some(ref ct0) = parsed.ct0 {
        return Ok((ct0.clone(), parsed.raw_cookie.clone()));
    }
    // Bootstrap ct0 automatically from a single lightweight request with auth_token
    let resp = state
        .http
        .get("https://x.com/i/api/1.1/account/settings.json")
        .header("Authorization", format!("Bearer {X_WEB_BEARER}"))
        .header("Cookie", &parsed.raw_cookie)
        .header("Referer", "https://x.com/")
        .send()
        .await?;
    for hdr in resp.headers().get_all(reqwest::header::SET_COOKIE) {
        if let Ok(s) = hdr.to_str() {
            if let Some(rest) = s.strip_prefix("ct0=") {
                if let Some(val) = rest.split(';').next().filter(|v| !v.is_empty()) {
                    let cookie = format!("auth_token={}; ct0={val}", parsed.auth_token);
                    return Ok((val.to_string(), cookie));
                }
            }
        }
    }
    Err(anyhow!("未能自动获取 ct0，请在设置里同时填入 auth_token 和 ct0"))
}

/// Self-healing discovery of live X Web GraphQL queryIds & feature maps
/// (1. community twitter-openapi placeholder.json, 2. x.com JS bundles, cached 12h).
async fn discover_live_query_ids(state: &SipState, force: bool) -> (Vec<String>, Vec<String>) {
    {
        let g = GUARD.lock();
        if !force {
            if let (Some(u), Some(t), Some(at)) = (
                &g.qid_user_by_screen_name,
                &g.qid_user_tweets,
                g.qid_fetched_at,
            ) {
                if at.elapsed() < Duration::from_secs(12 * 3600) {
                    return (vec![u.clone()], vec![t.clone()]);
                }
            }
        }
    }

    let mut found_u: Option<String> = None;
    let mut found_t: Option<String> = None;
    let mut found_bm: Option<String> = None;
    let mut found_del_bm: Option<String> = None;
    let mut found_features: HashMap<String, String> = HashMap::new();

    // Stage 1: Community-maintained twitter-openapi placeholder.json (complete queryId + exact feature flags)
    if let Ok(resp) = state
        .http
        .get(TWITTER_OPENAPI_PLACEHOLDER_URL)
        .timeout(Duration::from_secs(8))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(v) = resp.json::<Value>().await {
                for op in ["UserByScreenName", "UserTweets", "Bookmarks", "DeleteBookmark"] {
                    if let Some(entry) = v.get(op) {
                        if let Some(qid) = entry
                            .get("queryId")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                        {
                            match op {
                                "UserByScreenName" => found_u = Some(qid.to_string()),
                                "UserTweets" => found_t = Some(qid.to_string()),
                                "Bookmarks" => found_bm = Some(qid.to_string()),
                                "DeleteBookmark" => found_del_bm = Some(qid.to_string()),
                                _ => {}
                            }
                        }
                        if let Some(feats) = entry.get("features").filter(|f| f.is_object()) {
                            if !feats.as_object().is_some_and(|m| m.is_empty()) {
                                found_features.insert(op.to_string(), feats.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    // Stage 2: Direct x.com JS bundle fallback (supports both /i/jf/ client-web and x-web Vite bundles)
    if found_bm.is_none() || found_t.is_none() {
        static SCRIPT_RE: Lazy<Regex> = Lazy::new(|| {
            Regex::new(r#"https://abs\.twimg\.com/(?:responsive-web/client-web|x-web/x-web)[^"'\s<>]+\.js"#).unwrap()
        });
        static QID_RE: Lazy<Regex> = Lazy::new(|| {
            Regex::new(r#"queryId:\s*"([A-Za-z0-9_-]+)"[^}]{0,200}operationName:\s*"(UserByScreenName|UserTweets|Bookmarks|DeleteBookmark)""#).unwrap()
        });
        for page_url in ["https://x.com/i/jf/", "https://x.com/"] {
            let Ok(resp) = state.http.get(page_url).timeout(Duration::from_secs(8)).send().await else {
                continue;
            };
            let Ok(html) = resp.text().await else {
                continue;
            };
            let scripts: Vec<String> = SCRIPT_RE
                .find_iter(&html)
                .map(|m| m.as_str().to_string())
                .take(4)
                .collect();
            for s_url in scripts {
                if let Ok(js_resp) = state.http.get(&s_url).timeout(Duration::from_secs(10)).send().await {
                    if let Ok(js) = js_resp.text().await {
                        for cap in QID_RE.captures_iter(&js) {
                            let qid = cap.get(1).map(|c| c.as_str().to_string()).unwrap_or_default();
                            let op = cap.get(2).map(|c| c.as_str()).unwrap_or("");
                            if qid.is_empty() {
                                continue;
                            }
                            match op {
                                "UserByScreenName" if found_u.is_none() => found_u = Some(qid),
                                "UserTweets" if found_t.is_none() => found_t = Some(qid),
                                "Bookmarks" if found_bm.is_none() => found_bm = Some(qid),
                                "DeleteBookmark" if found_del_bm.is_none() => found_del_bm = Some(qid),
                                _ => {}
                            }
                        }
                    }
                }
            }
            if found_bm.is_some() && found_t.is_some() {
                break;
            }
        }
    }

    {
        let mut g = GUARD.lock();
        if let Some(ref u) = found_u {
            g.qid_user_by_screen_name = Some(u.clone());
        }
        if let Some(ref t) = found_t {
            g.qid_user_tweets = Some(t.clone());
        }
        if let Some(ref b) = found_bm {
            g.qid_bookmarks = Some(b.clone());
        }
        if let Some(ref d) = found_del_bm {
            g.qid_delete_bookmark = Some(d.clone());
        }
        for (k, v) in found_features {
            g.op_features.insert(k, v);
        }
        if found_u.is_some() || found_t.is_some() || found_bm.is_some() || found_del_bm.is_some() {
            g.qid_fetched_at = Some(Instant::now());
        }
    }

    let mut u_list = Vec::new();
    if let Some(u) = found_u {
        u_list.push(u);
    }
    for &f in FALLBACK_USER_BY_SCREEN_NAME_QIDS {
        if !u_list.iter().any(|x| x == f) {
            u_list.push(f.to_string());
        }
    }
    if u_list.is_empty() {
        u_list.push(DEFAULT_USER_BY_SCREEN_NAME_QID.to_string());
    }

    let mut t_list = Vec::new();
    if let Some(t) = found_t {
        t_list.push(t);
    }
    for &f in FALLBACK_USER_TWEETS_QIDS {
        if !t_list.iter().any(|x| x == f) {
            t_list.push(f.to_string());
        }
    }
    if t_list.is_empty() {
        t_list.push(DEFAULT_USER_TWEETS_QID.to_string());
    }

    (u_list, t_list)
}

async fn x_gql_get(
    state: &SipState,
    url: &str,
    cookie_hdr: &str,
    ct0: &str,
) -> Result<(u16, Value)> {
    wait_serial_pace().await;
    let resp = state
        .http
        .get(url)
        .header("Authorization", format!("Bearer {X_WEB_BEARER}"))
        .header("Cookie", cookie_hdr)
        .header("x-csrf-token", ct0)
        .header("x-twitter-auth-type", "OAuth2Session")
        .header("x-twitter-active-user", "yes")
        .header("x-twitter-client-language", "zh-cn")
        .header("Origin", "https://x.com")
        .header("Referer", "https://x.com/")
        .header("Accept", "*/*")
        .header("Sec-Fetch-Dest", "empty")
        .header("Sec-Fetch-Mode", "cors")
        .header("Sec-Fetch-Site", "same-origin")
        .send()
        .await?;
    let status = resp.status().as_u16();
    if status == 429 {
        trip_circuit("X 返回 429 限流，已自动熔断暂停 60 分钟以保护账号安全");
        return Err(anyhow!("X 触发频率限制（429），已自动暂停直连 60 分钟以保护账号"));
    }
    if status == 401 || status == 403 {
        trip_circuit("X 返回未授权或风控校验（401/403），已自动熔断暂停 60 分钟；请检查登录状态或重新登录");
        return Err(anyhow!(
            "X 登录态失效或触发风控校验（HTTP {status}），请重新登录 X 后重试"
        ));
    }
    let body = resp.text().await.unwrap_or_default();
    let v = serde_json::from_str::<Value>(&body).unwrap_or(Value::Null);
    Ok((status, v))
}

async fn x_gql_post(
    state: &SipState,
    url: &str,
    cookie_hdr: &str,
    ct0: &str,
    payload: &Value,
) -> Result<(u16, Value)> {
    wait_serial_pace().await;
    let resp = state
        .http
        .post(url)
        .header("Authorization", format!("Bearer {X_WEB_BEARER}"))
        .header("Cookie", cookie_hdr)
        .header("x-csrf-token", ct0)
        .header("x-twitter-auth-type", "OAuth2Session")
        .header("x-twitter-active-user", "yes")
        .header("x-twitter-client-language", "zh-cn")
        .header("Origin", "https://x.com")
        .header("Referer", "https://x.com/i/bookmarks")
        .header("Content-Type", "application/json")
        .header("Sec-Fetch-Dest", "empty")
        .header("Sec-Fetch-Mode", "cors")
        .header("Sec-Fetch-Site", "same-origin")
        .json(payload)
        .send()
        .await?;
    let status = resp.status().as_u16();
    if status == 429 {
        trip_circuit("X 返回 429 限流，已自动熔断暂停 60 分钟以保护账号安全");
        return Err(anyhow!("X 触发频率限制（429），已自动暂停直连 60 分钟以保护账号"));
    }
    if status == 401 || status == 403 {
        trip_circuit("X 返回未授权或风控校验（401/403），已自动熔断暂停 60 分钟；请检查登录状态");
        return Err(anyhow!("X 登录态失效或触发校验（HTTP {status}），请重新登录"));
    }
    let body = resp.text().await.unwrap_or_default();
    let v = serde_json::from_str::<Value>(&body).unwrap_or(Value::Null);
    Ok((status, v))
}

async fn bookmark_query_ids(state: &SipState, force: bool) -> (Vec<String>, Vec<String>) {
    let _ = discover_live_query_ids(state, force).await;
    let g = GUARD.lock();
    let mut bm = Vec::new();
    if let Some(ref q) = g.qid_bookmarks {
        bm.push(q.clone());
    }
    for &f in FALLBACK_BOOKMARKS_QIDS {
        if !bm.iter().any(|x| x == f) {
            bm.push(f.to_string());
        }
    }
    let mut del = Vec::new();
    if let Some(ref q) = g.qid_delete_bookmark {
        del.push(q.clone());
    }
    for &f in FALLBACK_DELETE_BOOKMARK_QIDS {
        if !del.iter().any(|x| x == f) {
            del.push(f.to_string());
        }
    }
    (bm, del)
}

fn summarize_gql_error(status: u16, v: &Value) -> String {
    if let Some(msg) = v
        .pointer("/errors/0/message")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        return format!("HTTP {status}: {}", msg.chars().take(140).collect::<String>());
    }
    format!("HTTP {status}")
}

fn parse_x_created_at_ms(raw: &str) -> i64 {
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
    0
}

fn unwrap_tweet_result(node: &Value) -> Option<&Value> {
    if node.is_null() {
        return None;
    }
    if node.get("__typename").and_then(Value::as_str) == Some("TweetWithVisibilityResults") {
        return node.get("tweet");
    }
    if node.get("legacy").is_some() {
        return Some(node);
    }
    None
}

fn extract_tweet_text(tw: &Value) -> String {
    // Prefer long-form Note Tweet text when available
    if let Some(long_text) = tw
        .pointer("/note_tweet/note_tweet_results/result/text")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
    {
        return long_text.trim().to_string();
    }
    tw.pointer("/legacy/full_text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string()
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

pub fn parse_graphql_user_tweets(
    proxy_fn: impl Fn(&str) -> String,
    feed_id: &str,
    handle: &str,
    fallback_name: &str,
    fallback_avatar: Option<String>,
    payload: &Value,
) -> (String, Option<String>, Vec<RssArticle>) {
    let instructions = payload
        .pointer("/data/user/result/timeline_v2/timeline/instructions")
        .or_else(|| payload.pointer("/data/user/result/timeline/timeline/instructions"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut raw_entries: Vec<Value> = Vec::new();
    for inst in &instructions {
        if let Some(arr) = inst.get("entries").and_then(Value::as_array) {
            raw_entries.extend(arr.iter().cloned());
        }
        if let Some(entry) = inst.get("entry") {
            raw_entries.push(entry.clone());
        }
    }

    let mut display_name = fallback_name.to_string();
    let mut avatar = fallback_avatar;
    let mut out = Vec::new();
    let mut seen_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

    for entry in &raw_entries {
        let Some(res_node) = entry.pointer("/content/itemContent/tweet_results/result") else {
            continue;
        };
        let Some(outer_tw) = unwrap_tweet_result(res_node) else {
            continue;
        };
        let outer_legacy = outer_tw.get("legacy").unwrap_or(&Value::Null);
        let rt_inner = outer_legacy
            .pointer("/retweeted_status_result/result")
            .and_then(unwrap_tweet_result);
        let is_repost = rt_inner.is_some();
        let tw = rt_inner.unwrap_or(outer_tw);
        let legacy = tw.get("legacy").unwrap_or(&Value::Null);

        let tid = tw
            .get("rest_id")
            .or_else(|| legacy.get("id_str"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if tid.is_empty() || !seen_ids.insert(tid.to_string()) {
            continue;
        }

        let user_legacy = tw
            .pointer("/core/user_results/result/legacy")
            .unwrap_or(&Value::Null);
        let name = user_legacy
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback_name)
            .to_string();
        let uname = user_legacy
            .get("screen_name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(handle)
            .to_string();
        let av = user_legacy
            .get("profile_image_url_https")
            .and_then(Value::as_str)
            .map(|u| proxy_fn(&u.replace("_normal", "_bigger")));

        if !is_repost && uname.eq_ignore_ascii_case(handle) {
            if display_name.is_empty() || display_name.starts_with('@') {
                display_name = name.clone();
            }
            if avatar.is_none() {
                avatar = av.clone();
            }
        }

        let text = extract_tweet_text(tw);
        let created_raw = outer_legacy
            .get("created_at")
            .or_else(|| legacy.get("created_at"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let ts = parse_x_created_at_ms(created_raw);
        let link = format!("https://x.com/{uname}/status/{tid}");

        let mut images = Vec::new();
        if let Some(media) = legacy
            .pointer("/extended_entities/media")
            .or_else(|| legacy.pointer("/entities/media"))
            .and_then(Value::as_array)
        {
            for m in media.iter().take(4) {
                if let Some(u) = m.get("media_url_https").and_then(Value::as_str) {
                    images.push(proxy_fn(u));
                }
            }
        }

        let quoted = tw
            .pointer("/quoted_status_result/result")
            .and_then(unwrap_tweet_result)
            .and_then(|qt| {
                let qt_text = extract_tweet_text(qt);
                if qt_text.is_empty() {
                    return None;
                }
                let q_user = qt
                    .pointer("/core/user_results/result/legacy")
                    .unwrap_or(&Value::Null);
                let q_name = q_user
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("Quoted")
                    .to_string();
                let q_uname = q_user
                    .get("screen_name")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let q_tid = qt.get("rest_id").and_then(Value::as_str).unwrap_or("");
                Some(SocialQuotedPost {
                    author: q_name,
                    handle: if q_uname.is_empty() {
                        String::new()
                    } else {
                        format!("@{q_uname}")
                    },
                    text: qt_text,
                    url: if !q_uname.is_empty() && !q_tid.is_empty() {
                        Some(format!("https://x.com/{q_uname}/status/{q_tid}"))
                    } else {
                        None
                    },
                    images: Vec::new(),
                })
            });

        let clean_text = clean_social_text(&text, !images.is_empty() || quoted.is_some());
        let meta = SocialPostMeta {
            platform: "x".to_string(),
            author: if is_repost {
                format!("{fallback_name} 转发 · {name}")
            } else {
                name.clone()
            },
            handle: format!("@{uname}"),
            avatar: av.or_else(|| avatar.clone()),
            images: images.clone(),
            quoted: quoted.clone(),
            link_card: None,
            repost_by: if is_repost {
                Some(fallback_name.to_string())
            } else {
                None
            },
            likes: legacy.get("favorite_count").and_then(Value::as_i64).unwrap_or(0),
            reposts: legacy.get("retweet_count").and_then(Value::as_i64).unwrap_or(0),
            replies: legacy.get("reply_count").and_then(Value::as_i64).unwrap_or(0),
            is_repost,
        };

        let summary_text = if !clean_text.is_empty() {
            clean_text.chars().take(280).collect()
        } else if let Some(ref q) = quoted {
            format!("引用 {}：{}", q.author, q.text.chars().take(180).collect::<String>())
        } else {
            String::new()
        };

        out.push(RssArticle {
            id: format!("social:x:{tid}"),
            source_id: feed_id.to_string(),
            source_name: display_name.clone(),
            origin: "social".to_string(),
            title: make_post_title(&clean_text, &name),
            title_zh: None,
            summary: summary_text,
            link,
            image: images.first().cloned(),
            audio_url: None,
            video_url: None,
            published: Some(created_raw.to_string()),
            published_ts: ts,
            content_html: Some(plain_social_text_to_html(&clean_text)),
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

    // Strict chronological newest-first order
    out.sort_by(|a, b| b.published_ts.cmp(&a.published_ts));
    out.truncate(25);
    (display_name, avatar, out)
}

/// Fetches truly chronological latest X tweets via user's local sub-account Cookie with full safety guardrails.
pub async fn fetch_x_user_via_cookie(
    state: &SipState,
    feed_id: &str,
    handle: &str,
    bypass_cooldown: bool,
) -> Result<(String, Option<String>, Vec<RssArticle>)> {
    let raw_secret = state
        .local_keys
        .lock()
        .get(KEY_X_COOKIE)
        .cloned()
        .unwrap_or_default();
    let parsed = parse_x_cookie(&raw_secret)
        .ok_or_else(|| anyhow!("未配置 X 小号 Cookie"))?;

    // Guardrail 3: Circuit breaker check
    let (open, rem, reason) = circuit_status();
    if open {
        return Err(anyhow!(
            "X Cookie 安全熔断中（剩余约 {} 分钟）：{}",
            (rem + 59) / 60,
            reason
        ));
    }

    // Guardrail 1: Per-handle 15-min cooldown (skip hammering same profile)
    let clean = handle.trim().trim_start_matches('@');
    let key_low = clean.to_ascii_lowercase();
    if !bypass_cooldown {
        let rem_cd = handle_cooldown_remaining_secs(clean);
        if rem_cd > 0 {
            let cached = state
                .rss_db
                .lock()
                .list_articles(Some("social"), Some(feed_id), None, None, false, false, None, 30)
                .unwrap_or_default();
            if !cached.is_empty() {
                let name = cached[0].source_name.clone();
                return Ok((name, None, cached));
            }
        }
    }

    let (ct0, cookie_hdr) = ensure_ct0(state, &parsed).await?;
    let (u_qids, t_qids) = discover_live_query_ids(state, false).await;

    // Step 1: Resolve rest_id (cached per handle to halve GraphQL requests)
    let mut rest_id = GUARD.lock().rest_id_cache.get(&key_low).cloned();
    let mut resolved_name = format!("@{clean}");
    let mut resolved_avatar: Option<String> = None;

    if rest_id.is_none() {
        let vars = json!({
            "screen_name": clean,
            "withGrokTranslatedBio": true
        })
        .to_string();
        let toggles = json!({
            "withPayments": false,
            "withAuxiliaryUserLabels": true
        })
        .to_string();
        let feats = user_features_json();
        for qid in &u_qids {
            let url = format!(
                "https://x.com/i/api/graphql/{qid}/UserByScreenName?variables={}&features={}&fieldToggles={}",
                urlencoding::encode(&vars),
                urlencoding::encode(&feats),
                urlencoding::encode(&toggles)
            );
            let (status, v) = x_gql_get(state, &url, &cookie_hdr, &ct0).await?;
            if matches!(status, 400 | 404 | 422) {
                continue;
            }
            if status == 200 {
                if let Some(user_res) = v.pointer("/data/user/result") {
                    if let Some(id) = user_res.get("rest_id").and_then(Value::as_str) {
                        rest_id = Some(id.to_string());
                        if let Some(n) = user_res
                            .pointer("/legacy/name")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                        {
                            resolved_name = n.to_string();
                        }
                        if let Some(av) = user_res
                            .pointer("/legacy/profile_image_url_https")
                            .and_then(Value::as_str)
                        {
                            resolved_avatar = Some(
                                state
                                    .book_server
                                    .proxy_image_url(&av.replace("_normal", "_bigger")),
                            );
                        }
                        GUARD.lock().rest_id_cache.insert(key_low.clone(), id.to_string());
                        break;
                    }
                }
            }
        }
    }

    let uid = rest_id.ok_or_else(|| anyhow!("未能解析 X 用户 @{clean} 的 ID（请检查用户名或登录状态）"))?;

    // Step 2: Fetch chronological UserTweets
    let tweet_vars = json!({
        "userId": uid,
        "count": 20,
        "includePromotedContent": false,
        "withQuickPromoteEligibilityTweetFields": true,
        "withVoice": true,
        "withV2Timeline": true
    })
    .to_string();
    let tweet_toggles = json!({ "withArticlePlainText": false }).to_string();
    let tweet_feats = tweets_features_json();
    let mut last_err = String::new();

    for qid in &t_qids {
        let url = format!(
            "https://x.com/i/api/graphql/{qid}/UserTweets?variables={}&features={}&fieldToggles={}",
            urlencoding::encode(&tweet_vars),
            urlencoding::encode(&tweet_feats),
            urlencoding::encode(&tweet_toggles)
        );
        let (status, v) = x_gql_get(state, &url, &cookie_hdr, &ct0).await?;
        if status == 200 {
            let (name, avatar, arts) = parse_graphql_user_tweets(
                |u| state.book_server.proxy_image_url(u),
                feed_id,
                clean,
                &resolved_name,
                resolved_avatar.clone(),
                &v,
            );
            if !arts.is_empty() {
                GUARD.lock().handle_last_fetch.insert(key_low, Instant::now());
                return Ok((name, avatar, arts));
            }
        }
        last_err = summarize_gql_error(status, &v);
        if matches!(status, 400 | 404 | 422) {
            continue;
        }
    }

    Err(anyhow!(
        "X GraphQL 未返回 @{clean} 的最新推文（{}）",
        if last_err.is_empty() {
            "返回为空".to_string()
        } else {
            last_err
        }
    ))
}

/// Parses X Web GraphQL `Bookmarks` response into Sip `XBookmarkInput` items + bottom pagination cursor.
pub fn parse_graphql_bookmarks(
    proxy_fn: impl Fn(&str) -> String,
    payload: &Value,
) -> (Vec<XBookmarkInput>, Option<String>) {
    let instructions = payload
        .pointer("/data/bookmark_timeline_v2/timeline/instructions")
        .or_else(|| payload.pointer("/data/bookmark_timeline/timeline/instructions"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut raw_entries: Vec<Value> = Vec::new();
    for inst in &instructions {
        if let Some(arr) = inst.get("entries").and_then(Value::as_array) {
            raw_entries.extend(arr.iter().cloned());
        }
        if let Some(entry) = inst.get("entry") {
            raw_entries.push(entry.clone());
        }
    }

    let mut next_cursor: Option<String> = None;
    let mut out = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let now_ms = chrono::Utc::now().timestamp_millis();

    for entry in &raw_entries {
        if let Some(eid) = entry.get("entryId").and_then(Value::as_str) {
            if eid.starts_with("cursor-bottom-") {
                if let Some(val) = entry
                    .pointer("/content/value")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    next_cursor = Some(val.to_string());
                }
                continue;
            }
        }
        let Some(res_node) = entry.pointer("/content/itemContent/tweet_results/result") else {
            continue;
        };
        let Some(tw) = unwrap_tweet_result(res_node) else {
            continue;
        };
        let legacy = tw.get("legacy").unwrap_or(&Value::Null);
        let tid = tw
            .get("rest_id")
            .or_else(|| legacy.get("id_str"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if tid.is_empty() || !seen.insert(tid.to_string()) {
            continue;
        }

        let user_legacy = tw
            .pointer("/core/user_results/result/legacy")
            .unwrap_or(&Value::Null);
        let author_name = user_legacy
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let author_handle = user_legacy
            .get("screen_name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let author_avatar = user_legacy
            .get("profile_image_url_https")
            .and_then(Value::as_str)
            .map(|u| proxy_fn(&u.replace("_normal", "_bigger")));

        let text = extract_tweet_text(tw);
        let created_raw = legacy.get("created_at").and_then(Value::as_str).unwrap_or("");
        let published_ts = parse_x_created_at_ms(created_raw);
        let url = if author_handle.is_empty() {
            format!("https://x.com/i/web/status/{tid}")
        } else {
            format!("https://x.com/{author_handle}/status/{tid}")
        };

        let mut media = Vec::new();
        if let Some(arr) = legacy
            .pointer("/extended_entities/media")
            .or_else(|| legacy.pointer("/entities/media"))
            .and_then(Value::as_array)
        {
            for m in arr.iter().take(6) {
                let kind = m.get("type").and_then(Value::as_str).unwrap_or("photo").to_string();
                let raw_img = m.get("media_url_https").and_then(Value::as_str).unwrap_or("");
                if raw_img.is_empty() {
                    continue;
                }
                let proxied = proxy_fn(raw_img);
                media.push(XMediaItem {
                    kind,
                    url: proxied.clone(),
                    preview_url: Some(proxied),
                    alt_text: m.get("ext_alt_text").and_then(Value::as_str).map(String::from),
                });
            }
        }

        let mut external_urls = Vec::new();
        if let Some(urls) = legacy.pointer("/entities/urls").and_then(Value::as_array) {
            for u in urls {
                let expanded = u
                    .get("expanded_url")
                    .or_else(|| u.get("url"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if expanded.is_empty() || expanded.contains("x.com/") || expanded.contains("twitter.com/") {
                    continue;
                }
                external_urls.push(XExternalUrl {
                    url: expanded.to_string(),
                    display_url: u.get("display_url").and_then(Value::as_str).map(String::from),
                    title: None,
                    description: None,
                });
            }
        }

        let quoted = tw
            .pointer("/quoted_status_result/result")
            .and_then(unwrap_tweet_result)
            .map(|qtw| {
                let ql = qtw.get("legacy").unwrap_or(&Value::Null);
                let qu = qtw.pointer("/core/user_results/result/legacy").unwrap_or(&Value::Null);
                let q_tid = qtw
                    .get("rest_id")
                    .or_else(|| ql.get("id_str"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let q_handle = qu.get("screen_name").and_then(Value::as_str).unwrap_or("").to_string();
                let q_name = qu.get("name").and_then(Value::as_str).unwrap_or(&q_handle).to_string();
                XQuotedTweet {
                    tweet_id: q_tid.clone(),
                    author_name: q_name,
                    author_handle: q_handle.clone(),
                    text: extract_tweet_text(qtw),
                    url: if !q_tid.is_empty() && !q_handle.is_empty() {
                        format!("https://x.com/{q_handle}/status/{q_tid}")
                    } else {
                        String::new()
                    },
                    media: Vec::new(),
                }
            });

        let views = tw
            .pointer("/views/count")
            .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok())))
            .unwrap_or(0);
        let metrics = Some(XMetrics {
            likes: legacy.get("favorite_count").and_then(Value::as_i64).unwrap_or(0),
            retweets: legacy.get("retweet_count").and_then(Value::as_i64).unwrap_or(0),
            replies: legacy.get("reply_count").and_then(Value::as_i64).unwrap_or(0),
            views,
        });

        out.push(XBookmarkInput {
            tweet_id: tid.to_string(),
            account_handle: String::new(),
            author_name,
            author_handle,
            author_avatar,
            text,
            article_title: None,
            article_html: None,
            url,
            created_at: if created_raw.is_empty() {
                None
            } else {
                Some(created_raw.to_string())
            },
            published_ts,
            bookmarked_at: now_ms,
            folder_id: None,
            folder_name: None,
            media,
            quoted,
            external_urls,
            metrics,
            is_partial: false,
            source_channel: "x_native".to_string(),
        });
    }

    (out, next_cursor)
}

/// Fetches the logged-in user's X Bookmarks directly via X Web GraphQL (`Bookmarks`) using Sip's local Cookie.
pub async fn fetch_x_bookmarks_via_cookie(
    state: &SipState,
    max_pages: usize,
) -> Result<Vec<XBookmarkInput>> {
    let raw_secret = state
        .local_keys
        .lock()
        .get(KEY_X_COOKIE)
        .cloned()
        .unwrap_or_default();
    let parsed = parse_x_cookie(&raw_secret)
        .ok_or_else(|| anyhow!("请先点「登录 X 账号」完成登录后再同步书签"))?;

    let (open, rem, reason) = circuit_status();
    if open {
        return Err(anyhow!(
            "X 直连处于限流冷却中（剩余约 {} 分钟）：{}",
            (rem + 59) / 60,
            reason
        ));
    }

    let (ct0, cookie_hdr) = ensure_ct0(state, &parsed).await?;
    let (mut bm_qids, _) = bookmark_query_ids(state, false).await;
    let mut feats = tweets_features_json_for("Bookmarks");
    let pages = max_pages.clamp(1, 5);

    let mut working_qid: Option<String> = None;
    let mut cursor: Option<String> = None;
    let mut all_items: Vec<XBookmarkInput> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut last_err = String::new();

    for page in 0..pages {
        let mut vars = json!({
            "count": 40,
            "includePromotedContent": false
        });
        if let Some(ref c) = cursor {
            vars["cursor"] = json!(c);
        }
        let vars_str = vars.to_string();

        let mut page_ok = false;
        let mut page_items = Vec::new();
        let mut next_cur: Option<String> = None;

        for round in 0..2 {
            if round == 1 {
                if page > 0 || working_qid.is_some() {
                    break;
                }
                // Force refresh live queryIds & feature flags once on stale response
                let (fresh_bm, _) = bookmark_query_ids(state, true).await;
                bm_qids = fresh_bm;
                feats = tweets_features_json_for("Bookmarks");
            }
            let candidates: Vec<String> = match &working_qid {
                Some(q) => vec![q.clone()],
                None => bm_qids.clone(),
            };

            for qid in candidates {
                let url = format!(
                    "https://x.com/i/api/graphql/{qid}/Bookmarks?variables={}&features={}",
                    urlencoding::encode(&vars_str),
                    urlencoding::encode(&feats)
                );
                let (status, v) = x_gql_get(state, &url, &cookie_hdr, &ct0).await?;
                if status == 200
                    && (v.pointer("/data/bookmark_timeline_v2").is_some()
                        || v.pointer("/data/bookmark_timeline").is_some())
                {
                    let (items, cur) = parse_graphql_bookmarks(
                        |u| state.book_server.proxy_image_url(u),
                        &v,
                    );
                    working_qid = Some(qid);
                    page_items = items;
                    next_cur = cur;
                    page_ok = true;
                    break;
                }
                last_err = summarize_gql_error(status, &v);
                if matches!(status, 400 | 404 | 422) {
                    continue;
                }
            }
            if page_ok {
                break;
            }
        }

        if !page_ok {
            if page == 0 {
                let detail = if last_err.is_empty() {
                    "接口返回为空".to_string()
                } else {
                    last_err
                };
                return Err(anyhow!(
                    "未能从 X 拉取书签（{detail}）。若刚换过设备或密码，请点「退出」后重新登录 X。"
                ));
            }
            break;
        }

        let before = all_items.len();
        for it in page_items {
            if seen.insert(it.tweet_id.clone()) {
                all_items.push(it);
            }
        }
        cursor = next_cur;
        if all_items.len() == before || cursor.is_none() {
            break;
        }
    }

    Ok(all_items)
}

/// Removes a bookmark on X directly via X Web GraphQL (`DeleteBookmark`) using Sip's local Cookie.
pub async fn delete_bookmark_via_cookie(state: &SipState, tweet_id: &str) -> Result<()> {
    let raw_secret = state
        .local_keys
        .lock()
        .get(KEY_X_COOKIE)
        .cloned()
        .unwrap_or_default();
    let parsed = parse_x_cookie(&raw_secret)
        .ok_or_else(|| anyhow!("未登录 X 账号"))?;
    let (open, _, reason) = circuit_status();
    if open {
        return Err(anyhow!("X 直连冷却中：{reason}"));
    }

    let (ct0, cookie_hdr) = ensure_ct0(state, &parsed).await?;
    let (_, del_qids) = bookmark_query_ids(state, false).await;
    for qid in del_qids {
        let url = format!("https://x.com/i/api/graphql/{qid}/DeleteBookmark");
        let body = json!({
            "variables": { "tweet_id": tweet_id.trim() },
            "queryId": qid
        });
        let (status, v) = x_gql_post(state, &url, &cookie_hdr, &ct0, &body).await?;
        if matches!(status, 400 | 404 | 422) {
            continue;
        }
        if status == 200 && v.get("errors").is_none() {
            return Ok(());
        }
    }
    Err(anyhow!("通过 X 原生通道取消书签失败"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_full_cookie_and_bare_auth_token() {
        let full = parse_x_cookie("guest_id=v1; auth_token=abc12345678901234567890; ct0=csrf999; lang=zh").unwrap();
        assert_eq!(full.auth_token, "abc12345678901234567890");
        assert_eq!(full.ct0.as_deref(), Some("csrf999"));
        assert!(full.raw_cookie.contains("auth_token=abc12345678901234567890"));
        assert!(full.raw_cookie.contains("ct0=csrf999"));

        let bare = parse_x_cookie("abc12345678901234567890").unwrap();
        assert_eq!(bare.auth_token, "abc12345678901234567890");
        assert_eq!(bare.ct0, None);
    }

    #[test]
    fn parses_graphql_tweets_in_strict_newest_first_order_with_note_tweet() {
        let sample = json!({
            "data": {
                "user": {
                    "result": {
                        "timeline_v2": {
                            "timeline": {
                                "instructions": [{
                                    "entries": [
                                        {
                                            "content": {
                                                "itemContent": {
                                                    "tweet_results": {
                                                        "result": {
                                                            "rest_id": "1001",
                                                            "core": { "user_results": { "result": { "legacy": { "name": "向阳乔木", "screen_name": "vista8" } } } },
                                                            "legacy": {
                                                                "id_str": "1001",
                                                                "created_at": "Tue Apr 08 08:00:00 +0000 2025",
                                                                "full_text": "较早的一条推文",
                                                                "favorite_count": 50
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        },
                                        {
                                            "content": {
                                                "itemContent": {
                                                    "tweet_results": {
                                                        "result": {
                                                            "rest_id": "2002",
                                                            "core": { "user_results": { "result": { "legacy": { "name": "向阳乔木", "screen_name": "vista8" } } } },
                                                            "note_tweet": { "note_tweet_results": { "result": { "text": "最新发布的完整长推文内容，不会被截断。" } } },
                                                            "legacy": {
                                                                "id_str": "2002",
                                                                "created_at": "Sun Dec 13 10:00:00 +0000 2026",
                                                                "full_text": "最新发布的完整…",
                                                                "favorite_count": 12
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    ]
                                }]
                            }
                        }
                    }
                }
            }
        });
        let (name, _, arts) =
            parse_graphql_user_tweets(|u| u.to_string(), "social:vista8", "vista8", "@vista8", None, &sample);
        assert_eq!(name, "向阳乔木");
        assert_eq!(arts.len(), 2);
        assert_eq!(arts[0].id, "social:x:2002");
        assert_eq!(arts[0].content_html.as_deref(), Some("<p>最新发布的完整长推文内容，不会被截断。</p>"));
        assert_eq!(arts[1].id, "social:x:1001");
    }

    #[test]
    fn circuit_breaker_opens_and_resets_cleanly() {
        reset_circuit_breaker();
        assert!(!circuit_status().0);
        trip_circuit("测试 429 熔断");
        let (open, rem, reason) = circuit_status();
        assert!(open);
        assert!(rem > 3500);
        assert!(reason.contains("429"));
        reset_circuit_breaker();
        assert!(!circuit_status().0);
    }

    #[test]
    fn parses_graphql_bookmarks_with_note_tweet_media_and_cursor() {
        let sample = json!({
            "data": {
                "bookmark_timeline_v2": {
                    "timeline": {
                        "instructions": [
                            {
                                "entries": [
                                    {
                                        "entryId": "tweet-55501",
                                        "content": {
                                            "itemContent": {
                                                "tweet_results": {
                                                    "result": {
                                                        "__typename": "Tweet",
                                                        "rest_id": "55501",
                                                        "views": { "count": "4200" },
                                                        "note_tweet": {
                                                            "note_tweet_results": {
                                                                "result": { "text": "完整长文书签内容，不截断。" }
                                                            }
                                                        },
                                                        "core": {
                                                            "user_results": {
                                                                "result": {
                                                                    "legacy": {
                                                                        "name": "向阳乔木",
                                                                        "screen_name": "vista8",
                                                                        "profile_image_url_https": "https://pbs.twimg.com/a_normal.jpg"
                                                                    }
                                                                }
                                                            }
                                                        },
                                                        "legacy": {
                                                            "id_str": "55501",
                                                            "created_at": "Sun Dec 13 10:00:00 +0000 2026",
                                                            "full_text": "截断版本…",
                                                            "favorite_count": 88,
                                                            "retweet_count": 12,
                                                            "reply_count": 5,
                                                            "entities": {
                                                                "urls": [
                                                                    {
                                                                        "expanded_url": "https://blog.qiaomu.ai/post",
                                                                        "display_url": "blog.qiaomu.ai/post"
                                                                    }
                                                                ]
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    },
                                    {
                                        "entryId": "cursor-bottom-99",
                                        "content": { "value": "NEXT_PAGE_CURSOR_1" }
                                    }
                                ]
                            }
                        ]
                    }
                }
            }
        });
        let (items, cursor) = parse_graphql_bookmarks(|u| format!("/proxy?u={u}"), &sample);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].tweet_id, "55501");
        assert_eq!(items[0].text, "完整长文书签内容，不截断。");
        assert_eq!(items[0].author_handle, "vista8");
        assert_eq!(items[0].external_urls.len(), 1);
        assert_eq!(items[0].metrics.as_ref().unwrap().views, 4200);
        assert_eq!(cursor.as_deref(), Some("NEXT_PAGE_CURSOR_1"));
    }
}
