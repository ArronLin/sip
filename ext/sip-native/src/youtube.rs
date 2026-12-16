/**
 * [INPUT]: depends on crate::http_client, crate::wk_cookies, crate::state::SipState, subcast_core::db, and serde_json
 * [OUTPUT]: exports YouTube authenticated search (channels & single videos) and signed-in subscription channel list import (list_subscriptions)
 * [POS]: Native YouTube discovery & account-import module in ext/sip-native, complementing subcast-core playback/transcription
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::http_client::client as shared_http_client;
use crate::state::SipState;
use crate::wk_cookies;
use anyhow::{Context, Result, anyhow};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::time::Duration;
use subcast_core::db;

const YT_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

static RE_YT_INITIAL_DATA: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?s)\b(?:var\s+ytInitialData|window\[.ytInitialData.\])\s*=\s*(\{.*?\});\s*</script>")
        .expect("valid ytInitialData regex")
});

fn is_youtube_channel_id(id: &str) -> bool {
    id.starts_with("UC") && id.len() == 24
}

fn channel_feed_url(channel_id: &str) -> String {
    format!("https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}")
}

fn normalize_https(url: &str) -> String {
    let u = url.trim();
    if u.starts_with("//") {
        format!("https:{u}")
    } else {
        u.to_string()
    }
}

fn read_text(v: &Value) -> String {
    if let Some(s) = v["simpleText"].as_str() {
        return s.trim().to_string();
    }
    if let Some(runs) = v["runs"].as_array() {
        return runs
            .iter()
            .filter_map(|r| r["text"].as_str())
            .collect::<Vec<_>>()
            .join("")
            .trim()
            .to_string();
    }
    String::new()
}

fn parse_duration_text(raw: &str) -> Option<i64> {
    let parts: Vec<i64> = raw
        .trim()
        .split(':')
        .filter_map(|p| p.trim().parse::<i64>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => Some(m * 60 + s),
        [h, m, s] => Some(h * 3600 + m * 60 + s),
        [s] => Some(*s),
        _ => None,
    }
}

fn subscribed_yt_channel_ids(state: &SipState) -> HashSet<String> {
    let mut set = HashSet::new();
    for s in db::list_shows(&state.subcast.db.lock()).unwrap_or_default() {
        let u = s.feed_url.trim();
        if let Some(idx) = u.find("channel_id=") {
            let cid: String = u[idx + 11..]
                .chars()
                .take_while(|c| *c != '&' && *c != '#')
                .collect();
            if is_youtube_channel_id(&cid) {
                set.insert(cid);
            }
        }
        if let Some(idx) = u.find("playlist_id=UULF") {
            let tail: String = u[idx + 16..]
                .chars()
                .take_while(|c| *c != '&' && *c != '#')
                .collect();
            if tail.len() == 22 {
                set.insert(format!("UC{tail}"));
            }
        }
    }
    set
}

async fn fetch_yt_initial_data(url: &str, require_auth: bool) -> Result<Value> {
    let cookie = wk_cookies::extract_youtube_cookie_header();
    if require_auth && cookie.is_none() {
        return Err(anyhow!("请先登录 YouTube 账号"));
    }

    let client = shared_http_client();
    let mut req = client
        .get(url)
        .header("User-Agent", YT_UA)
        .header("Accept-Language", "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7")
        .timeout(Duration::from_secs(15));
    if let Some(c) = cookie.as_deref() {
        req = req.header("Cookie", c);
    }

    if let Ok(resp) = req.send().await {
        if resp.status().is_success() {
            let html = resp.text().await.unwrap_or_default();
            if let Some(cap) = RE_YT_INITIAL_DATA.captures(&html) {
                if let Ok(val) = serde_json::from_str::<Value>(&cap[1]) {
                    return Ok(val);
                }
            }
        }
    }

    // Fallback to offscreen WKWebView on macOS (reuses exact WebKit login session)
    if let Some(val) = wk_cookies::fetch_page_via_wkwebview(
        url,
        "window.ytInitialData ? JSON.stringify(window.ytInitialData) : ''",
        12_000,
    ) {
        if val.is_object() {
            return Ok(val);
        }
    }

    Err(anyhow!("未能读取 YouTube 页面数据，请确认代理连通或重新登录 YouTube"))
}

fn collect_channels(
    v: &Value,
    subscribed: &HashSet<String>,
    seen: &mut HashSet<String>,
    out: &mut Vec<Value>,
    max: usize,
) {
    if out.len() >= max {
        return;
    }
    match v {
        Value::Object(m) => {
            if let Some(c) = m.get("channelRenderer") {
                let cid = c["channelId"].as_str().unwrap_or("").trim();
                let title = read_text(&c["title"]);
                if is_youtube_channel_id(cid) && !title.is_empty() && seen.insert(cid.to_string()) {
                    let cover = c["thumbnail"]["thumbnails"]
                        .as_array()
                        .and_then(|arr| arr.last())
                        .and_then(|t| t["url"].as_str())
                        .map(normalize_https);
                    let handle = read_text(&c["subscriberCountText"]);
                    let sub_count = read_text(&c["videoCountText"]);
                    let desc = read_text(&c["descriptionSnippet"]);
                    let author = if !handle.is_empty() && !sub_count.is_empty() && handle != sub_count {
                        format!("{handle} · {sub_count}")
                    } else if !handle.is_empty() {
                        handle
                    } else if !sub_count.is_empty() {
                        sub_count
                    } else {
                        "YouTube".to_string()
                    };
                    out.push(json!({
                        "kind": "channel",
                        "id": cid,
                        "title": title,
                        "author": author,
                        "intro": desc,
                        "cover": cover,
                        "feedUrl": channel_feed_url(cid),
                        "source": "youtube",
                        "isVideo": true,
                        "subscribed": subscribed.contains(cid),
                    }));
                }
                return;
            }
            for child in m.values() {
                collect_channels(child, subscribed, seen, out, max);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_channels(child, subscribed, seen, out, max);
            }
        }
        _ => {}
    }
}

fn collect_videos(v: &Value, seen: &mut HashSet<String>, out: &mut Vec<Value>, max: usize) {
    if out.len() >= max {
        return;
    }
    match v {
        Value::Object(m) => {
            if let Some(vr) = m.get("videoRenderer") {
                let vid = vr["videoId"].as_str().unwrap_or("").trim();
                let title = read_text(&vr["title"]);
                if vid.len() == 11 && !title.is_empty() && seen.insert(vid.to_string()) {
                    let author = read_text(&vr["ownerText"]);
                    let author_cid = vr["ownerText"]["runs"][0]["navigationEndpoint"]["browseEndpoint"]["browseId"]
                        .as_str()
                        .filter(|id| is_youtube_channel_id(id));
                    let author_url = author_cid.map(channel_feed_url);
                    let len_text = read_text(&vr["lengthText"]);
                    let dur_sec = parse_duration_text(&len_text);
                    let views_text = read_text(&vr["shortViewCountText"]);
                    let pub_text = read_text(&vr["publishedTimeText"]);
                    let snippet = read_text(&vr["detailedMetadataSnippets"][0]["snippetText"]);
                    let cover = vr["thumbnail"]["thumbnails"]
                        .as_array()
                        .and_then(|arr| arr.last())
                        .and_then(|t| t["url"].as_str())
                        .map(normalize_https)
                        .or_else(|| Some(format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg")));
                    let meta_parts: Vec<&str> = [views_text.as_str(), pub_text.as_str()]
                        .into_iter()
                        .filter(|s| !s.is_empty())
                        .collect();
                    let intro = if !snippet.is_empty() {
                        snippet
                    } else {
                        meta_parts.join(" · ")
                    };
                    out.push(json!({
                        "kind": "video",
                        "videoId": vid,
                        "title": title,
                        "author": if author.is_empty() { "YouTube".to_string() } else { author },
                        "authorUrl": author_url,
                        "intro": intro,
                        "cover": cover,
                        "feedUrl": format!("https://www.youtube.com/watch?v={vid}"),
                        "duration": dur_sec,
                        "viewsText": views_text,
                        "publishedText": pub_text,
                        "source": "youtube",
                        "isVideo": true,
                        "subscribed": false,
                    }));
                }
                return;
            }
            for child in m.values() {
                collect_videos(child, seen, out, max);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_videos(child, seen, out, max);
            }
        }
        _ => {}
    }
}

pub async fn search(state: &SipState, query: &str, mode: &str, limit: usize) -> Result<Value> {
    let q = query.trim();
    let signed_in = wk_cookies::youtube_signed_in();
    if q.is_empty() {
        return Ok(json!({ "results": [], "signedIn": signed_in }));
    }
    let max_items = limit.clamp(1, 24);
    let sp = if mode == "video" {
        "EgIQAQ%253D%253D"
    } else {
        "EgIQAg%253D%253D"
    };
    let url = format!(
        "https://www.youtube.com/results?search_query={}&sp={sp}",
        urlencoding::encode(q)
    );
    let data = fetch_yt_initial_data(&url, false).await?;
    let mut results = Vec::new();
    let mut seen = HashSet::new();
    if mode == "video" {
        collect_videos(&data, &mut seen, &mut results, max_items);
    } else {
        let subscribed = subscribed_yt_channel_ids(state);
        collect_channels(&data, &subscribed, &mut seen, &mut results, max_items);
    }
    Ok(json!({
        "results": results,
        "signedIn": signed_in,
    }))
}

pub async fn list_subscriptions(state: &SipState) -> Result<Value> {
    if !wk_cookies::youtube_signed_in() {
        return Err(anyhow!("请先登录 YouTube 账号后再导入订阅频道"));
    }
    let data = fetch_yt_initial_data("https://www.youtube.com/feed/channels", true)
        .await
        .context("拉取 YouTube 订阅列表失败")?;
    let subscribed = subscribed_yt_channel_ids(state);
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    collect_channels(&data, &subscribed, &mut seen, &mut items, 200);
    Ok(json!({
        "items": items,
        "total": items.len(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_channel_and_video_renderers() {
        let sample = json!({
            "contents": [{
                "channelRenderer": {
                    "channelId": "UCXuqSBlHAE6Xw-yeJA0Tunw",
                    "title": { "simpleText": "Linus Tech Tips" },
                    "subscriberCountText": { "simpleText": "@LinusTechTips" },
                    "videoCountText": { "simpleText": "16M subscribers" },
                    "thumbnail": { "thumbnails": [{ "url": "//yt3.ggpht.com/a.jpg" }] }
                }
            }, {
                "videoRenderer": {
                    "videoId": "dQw4w9WgXcQ",
                    "title": { "runs": [{ "text": "Demo Video" }] },
                    "ownerText": { "runs": [{ "text": "Demo Channel" }] },
                    "lengthText": { "simpleText": "10:25" },
                    "shortViewCountText": { "simpleText": "1.2M views" },
                    "publishedTimeText": { "simpleText": "2 days ago" }
                }
            }]
        });
        let sub = HashSet::new();
        let mut ch_seen = HashSet::new();
        let mut chs = Vec::new();
        collect_channels(&sample, &sub, &mut ch_seen, &mut chs, 10);
        assert_eq!(chs.len(), 1);
        assert_eq!(chs[0]["title"], "Linus Tech Tips");
        assert_eq!(
            chs[0]["feedUrl"],
            "https://www.youtube.com/feeds/videos.xml?channel_id=UCXuqSBlHAE6Xw-yeJA0Tunw"
        );

        let mut v_seen = HashSet::new();
        let mut vids = Vec::new();
        collect_videos(&sample, &mut v_seen, &mut vids, 10);
        assert_eq!(vids.len(), 1);
        assert_eq!(vids[0]["videoId"], "dQw4w9WgXcQ");
        assert_eq!(vids[0]["duration"], 625);
    }
}
