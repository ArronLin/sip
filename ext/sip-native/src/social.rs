/**
 * [INPUT]: depends on state::SipState, rss_db::{PersonalFeed, RssArticle}, rss_api::{parse_feed_xml, sha256_short}, x_client, reqwest, regex, serde_json, chrono
 * [OUTPUT]: exports X / Weibo / Bluesky / Jike / RSSHub social target resolver, live person search (incl. X Cookie typeahead & Readwise X Leaderboard), platform connector registry, Bluesky 4-embed extractor, tiered direct/Cookie/RSSHub fetchers, credential & circuit-breaker management, and connection test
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
pub const KEY_JIKE_COOKIE: &str = "social_jike_cookie";
pub const KEY_ZHIHU_COOKIE: &str = "social_zhihu_cookie";
pub const KEY_XHS_COOKIE: &str = "social_xhs_cookie";
pub const KEY_RSSHUB_KEY: &str = "social_rsshub_key";

const MOBILE_UA: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const DESKTOP_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";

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
pub struct SocialVideoMeta {
    pub url: String,
    pub poster: Option<String>,
    pub duration_ms: Option<i64>,
    #[serde(default)]
    pub is_gif: bool,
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
    #[serde(default)]
    pub video: Option<SocialVideoMeta>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialLinkCard {
    pub url: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub thumb: Option<String>,
    #[serde(default)]
    pub domain: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPlatformSpec {
    pub id: String,
    pub name: String,
    pub short_label: String,
    pub auth_kind: String,
    pub login_url: Option<String>,
    pub placeholder: String,
    pub connected: bool,
    pub account_mask: String,
    pub supports_search: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPostMeta {
    pub platform: String, // "x" | "weibo" | "bluesky" | "jike" | "mastodon" | "rsshub"
    pub author: String,
    pub handle: String,
    pub avatar: Option<String>,
    #[serde(default)]
    pub images: Vec<String>,
    #[serde(default)]
    pub video: Option<SocialVideoMeta>,
    pub quoted: Option<SocialQuotedPost>,
    #[serde(default)]
    pub link_card: Option<SocialLinkCard>,
    #[serde(default)]
    pub links: Vec<SocialLinkCard>,
    #[serde(default)]
    pub repost_by: Option<String>,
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
    Jike { id: String },
    ZhihuPeople { token: String },
    ZhihuColumn { id: String },
    RedditSub { sub: String },
    RedditUser { user: String },
    GitHubRepo { owner: String, repo: String },
    GitHubUser { user: String },
    HackerNews { kind: String },
    V2ex { target: String },
    Substack { host: String },
    XiaohongshuUser { id: String },
    ThreadsUser { handle: String },
    BilibiliUser { uid: String },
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
            SocialTarget::Jike { id } => format!("https://web.okjike.com/u/{id}"),
            SocialTarget::ZhihuPeople { token } => format!("https://www.zhihu.com/people/{token}"),
            SocialTarget::ZhihuColumn { id } => format!("https://zhuanlan.zhihu.com/{id}"),
            SocialTarget::RedditSub { sub } => format!("https://www.reddit.com/r/{sub}"),
            SocialTarget::RedditUser { user } => format!("https://www.reddit.com/user/{user}"),
            SocialTarget::GitHubRepo { owner, repo } => format!("https://github.com/{owner}/{repo}"),
            SocialTarget::GitHubUser { user } => format!("https://github.com/{user}"),
            SocialTarget::HackerNews { kind } => match kind.as_str() {
                "show" => "https://news.ycombinator.com/show".to_string(),
                "ask" => "https://news.ycombinator.com/ask".to_string(),
                "best" => "https://news.ycombinator.com/best".to_string(),
                _ => "https://news.ycombinator.com/".to_string(),
            },
            SocialTarget::V2ex { target } => {
                if let Some(u) = target.strip_prefix("member:") {
                    format!("https://www.v2ex.com/member/{u}")
                } else if target == "hot" || target == "index" {
                    "https://www.v2ex.com/".to_string()
                } else {
                    format!("https://www.v2ex.com/go/{target}")
                }
            }
            SocialTarget::Substack { host } => format!("https://{host}"),
            SocialTarget::XiaohongshuUser { id } => {
                format!("https://www.xiaohongshu.com/user/profile/{id}")
            }
            SocialTarget::ThreadsUser { handle } => {
                format!("https://www.threads.net/@{}", handle.trim_start_matches('@'))
            }
            SocialTarget::BilibiliUser { uid } => format!("https://space.bilibili.com/{uid}"),
            SocialTarget::RssHub { route } => format!("rsshub://{}", route.trim_start_matches('/')),
            SocialTarget::DirectFeed { url, .. } => url.clone(),
        }
    }

    pub fn platform(&self) -> &'static str {
        match self {
            SocialTarget::X { .. } => "x",
            SocialTarget::WeiboUid { .. } | SocialTarget::WeiboName { .. } => "weibo",
            SocialTarget::Bluesky { .. } => "bluesky",
            SocialTarget::Jike { .. } => "jike",
            SocialTarget::ZhihuPeople { .. } | SocialTarget::ZhihuColumn { .. } => "zhihu",
            SocialTarget::RedditSub { .. } | SocialTarget::RedditUser { .. } => "reddit",
            SocialTarget::GitHubRepo { .. } | SocialTarget::GitHubUser { .. } => "github",
            SocialTarget::HackerNews { .. } => "hn",
            SocialTarget::V2ex { .. } => "v2ex",
            SocialTarget::Substack { .. } => "substack",
            SocialTarget::XiaohongshuUser { .. } => "xiaohongshu",
            SocialTarget::ThreadsUser { .. } => "threads",
            SocialTarget::BilibiliUser { .. } => "bilibili",
            SocialTarget::RssHub { route } => {
                let r = route.trim_start_matches('/').to_ascii_lowercase();
                if r.starts_with("twitter/") || r.starts_with("x/") {
                    "x"
                } else if r.starts_with("weibo/") {
                    "weibo"
                } else if r.starts_with("bsky/") || r.starts_with("bluesky/") {
                    "bluesky"
                } else if r.starts_with("jike/") {
                    "jike"
                } else if r.starts_with("zhihu/") {
                    "zhihu"
                } else if r.starts_with("xiaohongshu/") {
                    "xiaohongshu"
                } else if r.starts_with("threads/") {
                    "threads"
                } else if r.starts_with("bilibili/") {
                    "bilibili"
                } else if r.starts_with("reddit/") {
                    "reddit"
                } else if r.starts_with("github/") {
                    "github"
                } else {
                    "rsshub"
                }
            }
            SocialTarget::DirectFeed { platform, .. } => match platform.as_str() {
                "mastodon" => "mastodon",
                "x" => "x",
                "weibo" => "weibo",
                "bluesky" => "bluesky",
                "jike" => "jike",
                "zhihu" => "zhihu",
                "reddit" => "reddit",
                "github" => "github",
                "hn" => "hn",
                "v2ex" => "v2ex",
                "substack" => "substack",
                "xiaohongshu" => "xiaohongshu",
                "threads" => "threads",
                "bilibili" => "bilibili",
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
            SocialTarget::Jike { id } => {
                let short: String = id.chars().take(12).collect();
                format!("jike:{short}")
            }
            SocialTarget::ZhihuPeople { token } => format!("zhihu:{token}"),
            SocialTarget::ZhihuColumn { id } => format!("专栏:{id}"),
            SocialTarget::RedditSub { sub } => format!("r/{sub}"),
            SocialTarget::RedditUser { user } => format!("u/{user}"),
            SocialTarget::GitHubRepo { owner, repo } => format!("{owner}/{repo}"),
            SocialTarget::GitHubUser { user } => format!("@{user}"),
            SocialTarget::HackerNews { kind } => match kind.as_str() {
                "show" => "Show HN".to_string(),
                "ask" => "Ask HN".to_string(),
                "best" => "HN Best".to_string(),
                _ => "HN Front Page".to_string(),
            },
            SocialTarget::V2ex { target } => {
                if target == "hot" || target == "index" {
                    "V2EX 热门".to_string()
                } else if let Some(u) = target.strip_prefix("member:") {
                    format!("@{u}")
                } else {
                    format!("v2ex/{target}")
                }
            }
            SocialTarget::Substack { host } => host.clone(),
            SocialTarget::XiaohongshuUser { id } => {
                let short: String = id.chars().take(10).collect();
                format!("xhs:{short}")
            }
            SocialTarget::ThreadsUser { handle } => format!("@{}", handle.trim_start_matches('@')),
            SocialTarget::BilibiliUser { uid } => format!("B站:{uid}"),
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
    if let Some(rest) = trimmed.strip_prefix("jike://").or_else(|| trimmed.strip_prefix("jike:")) {
        let id = rest.trim().trim_matches('/');
        if !id.is_empty() {
            return Some(SocialTarget::Jike { id: id.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("zhihu:") {
        let token = rest.trim().trim_matches('/');
        if !token.is_empty() {
            return Some(SocialTarget::ZhihuPeople { token: token.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("reddit:").or_else(|| trimmed.strip_prefix("r/")) {
        let clean = rest.trim().trim_start_matches("r/").trim_matches('/');
        if !clean.is_empty() {
            return Some(SocialTarget::RedditSub { sub: clean.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("github:") {
        let clean = rest.trim().trim_matches('/');
        if let Some((owner, repo)) = clean.split_once('/') {
            if !owner.is_empty() && !repo.is_empty() {
                return Some(SocialTarget::GitHubRepo {
                    owner: owner.to_string(),
                    repo: repo.trim_end_matches(".git").to_string(),
                });
            }
        } else if !clean.is_empty() {
            return Some(SocialTarget::GitHubUser { user: clean.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("hn:") {
        let kind = rest.trim().to_ascii_lowercase();
        if !kind.is_empty() {
            return Some(SocialTarget::HackerNews { kind });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("v2ex:") {
        let target = rest.trim().trim_matches('/');
        if !target.is_empty() {
            return Some(SocialTarget::V2ex { target: target.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("xhs:") {
        let id = rest.trim().trim_matches('/');
        if !id.is_empty() {
            return Some(SocialTarget::XiaohongshuUser { id: id.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("threads:") {
        let h = rest.trim().trim_start_matches('@').trim_matches('/');
        if !h.is_empty() {
            return Some(SocialTarget::ThreadsUser { handle: h.to_string() });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("bili:") {
        let uid = rest.trim().trim_matches('/');
        if !uid.is_empty() {
            return Some(SocialTarget::BilibiliUser { uid: uid.to_string() });
        }
    }
    // Mastodon @user@instance.social shorthand
    if let Some(rest) = trimmed.strip_prefix('@') {
        if let Some((user, host)) = rest.split_once('@') {
            if !user.is_empty() && host.contains('.') && !host.contains('/') {
                return Some(SocialTarget::DirectFeed {
                    url: format!("https://{host}/@{user}.rss"),
                    platform: "mastodon".to_string(),
                    handle: format!("@{user}@{host}"),
                });
            }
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
        || low.starts_with("web.okjike.com/")
        || low.starts_with("m.okjike.com/")
        || low.starts_with("okjike.com/")
        || low.starts_with("www.zhihu.com/")
        || low.starts_with("zhihu.com/")
        || low.starts_with("zhuanlan.zhihu.com/")
        || low.starts_with("www.reddit.com/")
        || low.starts_with("reddit.com/")
        || low.starts_with("old.reddit.com/")
        || low.starts_with("github.com/")
        || low.starts_with("news.ycombinator.com")
        || low.starts_with("v2ex.com")
        || low.starts_with("www.v2ex.com")
        || low.starts_with("www.xiaohongshu.com/")
        || low.starts_with("xiaohongshu.com/")
        || low.starts_with("www.threads.net/")
        || low.starts_with("threads.net/")
        || low.starts_with("www.threads.com/")
        || low.starts_with("threads.com/")
        || low.starts_with("space.bilibili.com/")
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

            if host == "web.okjike.com"
                || host == "m.okjike.com"
                || host == "okjike.com"
                || host == "www.okjike.com"
            {
                if segs.len() >= 2 && (segs[0] == "u" || segs[0] == "users") {
                    let uid = segs[1].trim();
                    if !uid.is_empty() {
                        return Some(SocialTarget::Jike {
                            id: uid.to_string(),
                        });
                    }
                }
            }

            if host == "www.zhihu.com" || host == "zhihu.com" {
                if segs.len() >= 2 && (segs[0] == "people" || segs[0] == "org") {
                    return Some(SocialTarget::ZhihuPeople {
                        token: segs[1].to_string(),
                    });
                }
                if segs.len() >= 2 && segs[0] == "column" {
                    return Some(SocialTarget::ZhihuColumn {
                        id: segs[1].to_string(),
                    });
                }
            }
            if host == "zhuanlan.zhihu.com" && !segs.is_empty() && segs[0] != "p" {
                return Some(SocialTarget::ZhihuColumn {
                    id: segs[0].to_string(),
                });
            }

            if host == "www.reddit.com" || host == "reddit.com" || host == "old.reddit.com" {
                if segs.len() >= 2 && segs[0] == "r" {
                    return Some(SocialTarget::RedditSub {
                        sub: segs[1].to_string(),
                    });
                }
                if segs.len() >= 2 && (segs[0] == "user" || segs[0] == "u") {
                    return Some(SocialTarget::RedditUser {
                        user: segs[1].to_string(),
                    });
                }
            }

            if host == "github.com" || host == "www.github.com" {
                let reserved = ["features", "explore", "topics", "trending", "sponsors", "login", "settings", "orgs", "marketplace", "pulls", "issues"];
                if segs.len() >= 2 && !reserved.contains(&segs[0].to_ascii_lowercase().as_str()) {
                    return Some(SocialTarget::GitHubRepo {
                        owner: segs[0].to_string(),
                        repo: segs[1].trim_end_matches(".git").to_string(),
                    });
                }
                if segs.len() == 1 && !reserved.contains(&segs[0].to_ascii_lowercase().as_str()) {
                    return Some(SocialTarget::GitHubUser {
                        user: segs[0].to_string(),
                    });
                }
            }

            if host == "news.ycombinator.com" {
                let kind = match segs.first().copied().unwrap_or("") {
                    "show" | "shownew" => "show",
                    "ask" => "ask",
                    "best" => "best",
                    _ => "frontpage",
                };
                return Some(SocialTarget::HackerNews {
                    kind: kind.to_string(),
                });
            }

            if host == "v2ex.com" || host == "www.v2ex.com" {
                if segs.len() >= 2 && segs[0] == "go" {
                    return Some(SocialTarget::V2ex {
                        target: segs[1].to_string(),
                    });
                }
                if segs.len() >= 2 && segs[0] == "member" {
                    return Some(SocialTarget::V2ex {
                        target: format!("member:{}", segs[1]),
                    });
                }
                if segs.is_empty() {
                    return Some(SocialTarget::V2ex {
                        target: "hot".to_string(),
                    });
                }
            }

            if host.ends_with(".substack.com") && host != "substack.com" {
                return Some(SocialTarget::Substack { host });
            }

            if host == "www.xiaohongshu.com" || host == "xiaohongshu.com" {
                if segs.len() >= 3 && segs[0] == "user" && segs[1] == "profile" {
                    return Some(SocialTarget::XiaohongshuUser {
                        id: segs[2].to_string(),
                    });
                }
            }

            if host == "www.threads.net"
                || host == "threads.net"
                || host == "www.threads.com"
                || host == "threads.com"
            {
                if let Some(first) = segs.first() {
                    let h = first.trim_start_matches('@');
                    if !h.is_empty() {
                        return Some(SocialTarget::ThreadsUser {
                            handle: h.to_string(),
                        });
                    }
                }
            }

            if host == "space.bilibili.com" {
                if let Some(first) = segs.first() {
                    if first.chars().all(|c| c.is_ascii_digit()) && !first.is_empty() {
                        return Some(SocialTarget::BilibiliUser {
                            uid: (*first).to_string(),
                        });
                    }
                }
            }

            // RSSHub direct URL (e.g. https://rsshub.app/twitter/user/vista8 or self-hosted)
            if segs.len() >= 2
                && (segs[0].eq_ignore_ascii_case("twitter")
                    || segs[0].eq_ignore_ascii_case("weibo")
                    || segs[0].eq_ignore_ascii_case("bsky")
                    || segs[0].eq_ignore_ascii_case("jike")
                    || host.contains("rsshub"))
            {
                let platform = if segs[0].eq_ignore_ascii_case("twitter") {
                    "x"
                } else if segs[0].eq_ignore_ascii_case("weibo") {
                    "weibo"
                } else if segs[0].eq_ignore_ascii_case("jike") {
                    "jike"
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

pub fn list_platform_specs(state: &SipState) -> Vec<SocialPlatformSpec> {
    let (has_wb, wb_mask) = mask_secret(get_secret(state, KEY_WEIBO_COOKIE));
    let (has_tw, tw_mask) = mask_secret(get_secret(state, KEY_TWITTERAPI_KEY));
    let (has_x, x_mask) = mask_secret(get_secret(state, KEY_X_COOKIE));
    let (has_jk, jk_mask) = mask_secret(get_secret(state, KEY_JIKE_COOKIE));
    let (has_zh, zh_mask) = mask_secret(get_secret(state, KEY_ZHIHU_COOKIE));
    let (has_xhs, xhs_mask) = mask_secret(get_secret(state, KEY_XHS_COOKIE));
    vec![
        SocialPlatformSpec {
            id: "x".to_string(),
            name: "X (Twitter)".to_string(),
            short_label: "X".to_string(),
            auth_kind: "webkit_login".to_string(),
            login_url: Some("https://x.com/i/flow/login".to_string()),
            placeholder: "https://x.com/vista8 或 @handle".to_string(),
            connected: has_x || has_tw,
            account_mask: if !x_mask.is_empty() { x_mask } else { tw_mask },
            supports_search: true,
        },
        SocialPlatformSpec {
            id: "weibo".to_string(),
            name: "微博".to_string(),
            short_label: "微博".to_string(),
            auth_kind: "webkit_login".to_string(),
            login_url: Some("https://passport.weibo.com/sso/signin?entry=miniblog&source=miniblog&url=https%3A%2F%2Fweibo.com%2F".to_string()),
            placeholder: "https://weibo.com/u/1749127163".to_string(),
            connected: has_wb,
            account_mask: wb_mask,
            supports_search: true,
        },
        SocialPlatformSpec {
            id: "bluesky".to_string(),
            name: "Bluesky".to_string(),
            short_label: "Bluesky".to_string(),
            auth_kind: "public".to_string(),
            login_url: None,
            placeholder: "https://bsky.app/profile/simonwillison.net".to_string(),
            connected: true,
            account_mask: "免登录直连".to_string(),
            supports_search: true,
        },
        SocialPlatformSpec {
            id: "jike".to_string(),
            name: "即刻".to_string(),
            short_label: "即刻".to_string(),
            auth_kind: "webkit_login".to_string(),
            login_url: Some("https://web.okjike.com".to_string()),
            placeholder: "https://web.okjike.com/u/用户ID".to_string(),
            connected: has_jk,
            account_mask: jk_mask,
            supports_search: false,
        },
        SocialPlatformSpec {
            id: "zhihu".to_string(),
            name: "知乎".to_string(),
            short_label: "知乎".to_string(),
            auth_kind: "webkit_login".to_string(),
            login_url: Some("https://www.zhihu.com/signin".to_string()),
            placeholder: "https://www.zhihu.com/people/用户".to_string(),
            connected: has_zh,
            account_mask: zh_mask,
            supports_search: false,
        },
        SocialPlatformSpec {
            id: "xiaohongshu".to_string(),
            name: "小红书".to_string(),
            short_label: "小红书".to_string(),
            auth_kind: "webkit_login".to_string(),
            login_url: Some("https://www.xiaohongshu.com/explore".to_string()),
            placeholder: "https://www.xiaohongshu.com/explore/... 或主页链接".to_string(),
            connected: has_xhs,
            account_mask: xhs_mask,
            supports_search: false,
        },
        SocialPlatformSpec {
            id: "reddit".to_string(),
            name: "Reddit".to_string(),
            short_label: "Reddit".to_string(),
            auth_kind: "public".to_string(),
            login_url: None,
            placeholder: "https://reddit.com/r/LocalLLaMA".to_string(),
            connected: true,
            account_mask: "免登录直连".to_string(),
            supports_search: false,
        },
        SocialPlatformSpec {
            id: "github".to_string(),
            name: "GitHub".to_string(),
            short_label: "GitHub".to_string(),
            auth_kind: "public".to_string(),
            login_url: None,
            placeholder: "https://github.com/anthropics/claude-code".to_string(),
            connected: true,
            account_mask: "免登录直连".to_string(),
            supports_search: false,
        },
        SocialPlatformSpec {
            id: "hn".to_string(),
            name: "Hacker News".to_string(),
            short_label: "HN".to_string(),
            auth_kind: "public".to_string(),
            login_url: None,
            placeholder: "hn:frontpage 或 https://news.ycombinator.com".to_string(),
            connected: true,
            account_mask: "免登录直连".to_string(),
            supports_search: false,
        },
        SocialPlatformSpec {
            id: "rsshub".to_string(),
            name: "RSSHub 万能路由".to_string(),
            short_label: "RSSHub".to_string(),
            auth_kind: "rsshub".to_string(),
            login_url: None,
            placeholder: "rsshub://route/... 或任意实例链接".to_string(),
            connected: true,
            account_mask: String::new(),
            supports_search: false,
        },
    ]
}

pub fn get_social_config(state: &SipState) -> Value {
    let settings = state.rss_db.lock().get_sip_settings();
    let (has_wb, wb_mask) = mask_secret(get_secret(state, KEY_WEIBO_COOKIE));
    let (has_tw, tw_mask) = mask_secret(get_secret(state, KEY_TWITTERAPI_KEY));
    let (has_x, x_mask) = mask_secret(get_secret(state, KEY_X_COOKIE));
    let (has_jk, jk_mask) = mask_secret(get_secret(state, KEY_JIKE_COOKIE));
    let (has_zh, zh_mask) = mask_secret(get_secret(state, KEY_ZHIHU_COOKIE));
    let (has_xhs, xhs_mask) = mask_secret(get_secret(state, KEY_XHS_COOKIE));
    let (has_rh, rh_mask) = mask_secret(get_secret(state, KEY_RSSHUB_KEY));
    let (x_circuit_open, x_circuit_rem, x_circuit_reason) = crate::x_client::circuit_status();
    let platforms = list_platform_specs(state);
    json!({
        "showSocial": settings.show_social,
        "rsshubBaseUrl": clean_rsshub_base(&settings.rsshub_base_url),
        "weiboCookieConfigured": has_wb,
        "weiboCookieMask": wb_mask,
        "twitterApiConfigured": has_tw,
        "twitterApiMask": tw_mask,
        "xCookieConfigured": has_x,
        "xCookieMask": x_mask,
        "jikeCookieConfigured": has_jk,
        "jikeCookieMask": jk_mask,
        "zhihuCookieConfigured": has_zh,
        "zhihuCookieMask": zh_mask,
        "xhsCookieConfigured": has_xhs,
        "xhsCookieMask": xhs_mask,
        "xCircuitOpen": x_circuit_open,
        "xCircuitRemainingSecs": x_circuit_rem,
        "xCircuitReason": x_circuit_reason,
        "rsshubKeyConfigured": has_rh,
        "rsshubKeyMask": rh_mask,
        "platforms": platforms,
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
        "jike" => {
            state.set_local_api_key(KEY_JIKE_COOKIE, &extracted)?;
        }
        "zhihu" => {
            state.set_local_api_key(KEY_ZHIHU_COOKIE, &extracted)?;
        }
        "xiaohongshu" => {
            state.set_local_api_key(KEY_XHS_COOKIE, &extracted)?;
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
        "jike" => {
            state.set_local_api_key(KEY_JIKE_COOKIE, "")?;
        }
        "zhihu" => {
            state.set_local_api_key(KEY_ZHIHU_COOKIE, "")?;
        }
        "xiaohongshu" => {
            state.set_local_api_key(KEY_XHS_COOKIE, "")?;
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
        ("jikeCookie", KEY_JIKE_COOKIE),
        ("zhihuCookie", KEY_ZHIHU_COOKIE),
        ("xhsCookie", KEY_XHS_COOKIE),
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
            } else if slot == KEY_JIKE_COOKIE && clean.is_empty() {
                crate::wk_cookies::clear_platform_wk_cookies("jike");
            } else if slot == KEY_ZHIHU_COOKIE && clean.is_empty() {
                crate::wk_cookies::clear_platform_wk_cookies("zhihu");
            } else if slot == KEY_XHS_COOKIE && clean.is_empty() {
                crate::wk_cookies::clear_platform_wk_cookies("xiaohongshu");
            }
        }
    }
    Ok(get_social_config(state))
}

/// Normalizes remote media/avatar URLs for durable SQLite storage (no ephemeral loopback ports/tokens).
pub fn normalize_social_media_url(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    if s.is_empty() {
        return s;
    }
    if s.starts_with("//") {
        s = format!("https:{s}");
    }
    if s.starts_with("http://127.0.0.1:") && (s.contains("/img-proxy?") || s.contains("/media-proxy?")) {
        if let Ok(parsed) = reqwest::Url::parse(&s) {
            if let Some((_, val)) = parsed.query_pairs().find(|(k, _)| k == "url") {
                s = val.into_owned();
            }
        }
    }
    if let Some(rest) = s.strip_prefix("http://") {
        let low = rest.to_ascii_lowercase();
        if low.contains("sinaimg.cn")
            || low.contains("weibocdn.com")
            || low.contains("twimg.com")
            || low.contains("ruguoapp.com")
        {
            s = format!("https://{rest}");
        }
    }
    s
}

fn proxy_if_needed(_state: &SipState, url: &str) -> String {
    normalize_social_media_url(url)
}

/// Extracts domain from a URL (without `www.`).
pub fn domain_from_url(url: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
        .unwrap_or_default()
}

/// Strips trailing bare t.co shortlinks when structured media/quote cards are already attached.
pub fn clean_social_text(raw: &str, has_attachment: bool) -> String {
    static TRAILING_TCO_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i)(?:\s+https?://t\.co/[A-Za-z0-9]+)+\s*$").unwrap());
    let s = raw.trim();
    if has_attachment {
        let stripped = TRAILING_TCO_RE.replace(s, "").trim().to_string();
        if !stripped.is_empty() {
            return stripped;
        }
    }
    s.to_string()
}

/// Escapes HTML text while converting `https?://...` URLs into clickable `<a>` links inside `<p>` blocks.
fn linkify_escaped_segment(line: &str) -> String {
    static URL_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"https?://[^\s<>"'`]+"#).unwrap());
    let esc = |s: &str| {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    };
    let mut out = String::new();
    let mut last = 0usize;
    for m in URL_RE.find_iter(line) {
        out.push_str(&esc(&line[last..m.start()]));
        let mut raw_url = m.as_str();
        let mut trailing = "";
        while let Some(ch) = raw_url.chars().last() {
            if matches!(ch, '.' | ',' | ';' | ')' | ']' | '!' | '。' | '，' | '）') {
                let split_at = raw_url.len() - ch.len_utf8();
                trailing = &m.as_str()[split_at..];
                raw_url = &raw_url[..split_at];
            } else {
                break;
            }
        }
        let clean_disp = raw_url
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_start_matches("www.");
        let display: String = if clean_disp.chars().count() > 44 {
            let clipped: String = clean_disp.chars().take(43).collect();
            format!("{clipped}…")
        } else {
            clean_disp.to_string()
        };
        out.push_str(&format!(
            r#"<a href="{}">{}</a>{}"#,
            esc(raw_url),
            esc(&display),
            esc(trailing)
        ));
        last = m.end();
    }
    out.push_str(&esc(&line[last..]));
    out
}

/// Converts clean multi-paragraph plain social prose into semantic `<p>` HTML with clickable URLs.
pub fn plain_social_text_to_html(text: &str) -> String {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let normalized = trimmed.replace("\r\n", "\n").replace('\r', "\n");
    let mut blocks: Vec<String> = Vec::new();
    for para in normalized.split("\n\n") {
        let p = para.trim();
        if p.is_empty() {
            continue;
        }
        let lines: Vec<String> = p
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(linkify_escaped_segment)
            .collect();
        if !lines.is_empty() {
            blocks.push(format!("<p>{}</p>", lines.join("<br/>")));
        }
    }
    if blocks.is_empty() {
        format!("<p>{}</p>", linkify_escaped_segment(trimmed))
    } else {
        blocks.join("\n")
    }
}

fn recover_weibo_html_links(html: &str) -> String {
    static WEIBO_A_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<a[^>]+href=["'](https?://[^"']+)["'][^>]*>\s*(?:<span[^>]*>.*?</span>)?\s*(网页链接|查看图片|秒拍视频)\s*</a>"#).unwrap()
    });
    WEIBO_A_RE
        .replace_all(html, |caps: &regex::Captures| {
            let label = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            let href = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            if label == "网页链接" && !href.contains("sinaimg.cn") {
                format!(" {href} ")
            } else {
                String::new()
            }
        })
        .into_owned()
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

fn extract_weibo_video_and_links(
    proxy_fn: &dyn Fn(&str) -> String,
    mblog: &Value,
    plain: &mut String,
) -> (Option<SocialVideoMeta>, Vec<SocialLinkCard>) {
    let mut video: Option<SocialVideoMeta> = None;
    let mut links: Vec<SocialLinkCard> = Vec::new();
    let mut seen_urls: std::collections::HashSet<String> = std::collections::HashSet::new();

    if let Some(pi) = mblog.get("page_info") {
        let obj_type = pi
            .get("object_type")
            .or_else(|| pi.get("type"))
            .and_then(|v| v.as_str().map(String::from).or_else(|| v.as_i64().map(|n| n.to_string())))
            .unwrap_or_default()
            .to_ascii_lowercase();
        let poster = pi
            .pointer("/page_pic/url")
            .or_else(|| pi.get("page_pic").filter(|v| v.is_string()))
            .or_else(|| pi.pointer("/pic_info/pic_big/url"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(&proxy_fn);
        if let Some(mi) = pi.get("media_info") {
            let v_url = mi
                .get("mp4_720p_mp4")
                .or_else(|| mi.get("mp4_hd_url"))
                .or_else(|| mi.get("stream_url_hd"))
                .or_else(|| mi.get("mp4_sd_url"))
                .or_else(|| mi.get("stream_url"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| s.starts_with("http"))
                .map(|u| normalize_social_media_url(&u));
            if let Some(url) = v_url {
                let dur = mi.get("duration").and_then(Value::as_i64).map(|d| d * 1000);
                video = Some(SocialVideoMeta {
                    url,
                    poster: poster.clone(),
                    duration_ms: dur,
                    is_gif: obj_type == "gif",
                });
            }
        }
        if video.is_none() && obj_type != "video" {
            if let Some(page_url) = pi
                .get("page_url")
                .or_else(|| pi.get("short_url"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| s.starts_with("http") && !s.contains("weibo.com/p/photo"))
            {
                let low = page_url.to_ascii_lowercase();
                if seen_urls.insert(low) {
                    let title = pi
                        .get("page_title")
                        .or_else(|| pi.get("content1"))
                        .and_then(Value::as_str)
                        .unwrap_or(page_url)
                        .trim()
                        .to_string();
                    let description = pi
                        .get("content2")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    links.push(SocialLinkCard {
                        url: page_url.to_string(),
                        title,
                        description,
                        thumb: poster,
                        domain: domain_from_url(page_url),
                    });
                }
            }
        }
    }

    if let Some(urls) = mblog.get("url_struct").and_then(Value::as_array) {
        for u in urls {
            let ori = u
                .get("ori_url")
                .or_else(|| u.get("long_url"))
                .or_else(|| u.get("short_url"))
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if ori.is_empty() || !ori.starts_with("http") {
                continue;
            }
            let low = ori.to_ascii_lowercase();
            if low.contains("sinaimg.cn") || low.contains("photo.weibo") || (low.contains("video.weibo") && video.is_some()) {
                continue;
            }
            if let Some(short) = u.get("short_url").and_then(Value::as_str) {
                if !short.is_empty() && plain.contains(short) && ori != short {
                    *plain = plain.replace(short, ori);
                }
            }
            if seen_urls.insert(low) {
                let title = u
                    .get("url_title")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != "网页链接")
                    .unwrap_or(ori)
                    .to_string();
                links.push(SocialLinkCard {
                    url: ori.to_string(),
                    title,
                    description: String::new(),
                    thumb: None,
                    domain: domain_from_url(ori),
                });
            }
        }
    }

    (video, links)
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
        let mut plain = strip_tags_keep_breaks(&recover_weibo_html_links(raw_html));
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
        let (video, links) = extract_weibo_video_and_links(&|u| proxy_if_needed(state, u), mblog, &mut plain);

        let quoted = mblog.get("retweeted_status").and_then(|rt| {
            let mut rt_text = strip_tags_keep_breaks(&recover_weibo_html_links(
                rt.get("text").and_then(Value::as_str).unwrap_or(""),
            ));
            let (rt_video, _) = extract_weibo_video_and_links(&|u| proxy_if_needed(state, u), rt, &mut rt_text);
            if rt_text.is_empty() && rt_video.is_none() {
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
                video: rt_video,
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
            video: video.clone(),
            quoted: quoted.clone(),
            link_card: links.first().cloned(),
            links: links.clone(),
            repost_by: if quoted.is_some() { Some(author.clone()) } else { None },
            likes: mblog.get("attitudes_count").and_then(Value::as_i64).unwrap_or(0),
            reposts: mblog.get("reposts_count").and_then(Value::as_i64).unwrap_or(0),
            replies: mblog.get("comments_count").and_then(Value::as_i64).unwrap_or(0),
            is_repost: quoted.is_some(),
        };

        let clean_plain = if plain.is_empty() && quoted.is_some() {
            "转发微博".to_string()
        } else {
            plain.clone()
        };
        let summary_text = if !plain.is_empty() {
            plain.chars().take(280).collect()
        } else if let Some(ref q) = quoted {
            format!("转发 @{}：{}", q.author, q.text.chars().take(180).collect::<String>())
        } else {
            String::new()
        };
        let cover_img = images
            .first()
            .cloned()
            .or_else(|| video.as_ref().and_then(|v| v.poster.clone()))
            .or_else(|| links.first().and_then(|c| c.thumb.clone()));

        out.push(RssArticle {
            id: format!("social:wb:{mid}"),
            source_id: feed_id.to_string(),
            source_name: author.clone(),
            origin: "social".to_string(),
            title: make_post_title(&clean_plain, &author),
            title_zh: None,
            summary: summary_text,
            link,
            image: cover_img,
            audio_url: None,
            video_url: video.as_ref().map(|v| v.url.clone()),
            published: Some(created_at.to_string()),
            published_ts: ts,
            content_html: Some(plain_social_text_to_html(&clean_plain)),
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

        let mut raw_text = mblog
            .get("text_raw")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| {
                strip_tags_keep_breaks(&recover_weibo_html_links(
                    mblog.get("text").and_then(Value::as_str).unwrap_or(""),
                ))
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
        let (video, links) = extract_weibo_video_and_links(&proxy_fn, mblog, &mut raw_text);
        let quoted = mblog.get("retweeted_status").and_then(|rt| {
            let mut rt_text = rt
                .get("text_raw")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| {
                    strip_tags_keep_breaks(&recover_weibo_html_links(
                        rt.get("text").and_then(Value::as_str).unwrap_or(""),
                    ))
                });
            let (rt_video, _) = extract_weibo_video_and_links(&proxy_fn, rt, &mut rt_text);
            if rt_text.is_empty() && rt_video.is_none() {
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
                video: rt_video,
            })
        });

        let meta = SocialPostMeta {
            platform: "weibo".to_string(),
            author: author.clone(),
            handle: format!("uid:{uid}"),
            avatar: avatar.clone(),
            images: images.clone(),
            video: video.clone(),
            quoted: quoted.clone(),
            link_card: links.first().cloned(),
            links: links.clone(),
            repost_by: if quoted.is_some() { Some(author.clone()) } else { None },
            likes: mblog.get("attitudes_count").and_then(Value::as_i64).unwrap_or(0),
            reposts: mblog.get("reposts_count").and_then(Value::as_i64).unwrap_or(0),
            replies: mblog.get("comments_count").and_then(Value::as_i64).unwrap_or(0),
            is_repost: quoted.is_some(),
        };

        let clean_raw = if raw_text.is_empty() && quoted.is_some() {
            "转发微博".to_string()
        } else {
            raw_text.clone()
        };
        let summary_text = if !raw_text.is_empty() {
            raw_text.chars().take(280).collect()
        } else if let Some(ref q) = quoted {
            format!("转发 @{}：{}", q.author, q.text.chars().take(180).collect::<String>())
        } else {
            String::new()
        };
        let cover_img = images
            .first()
            .cloned()
            .or_else(|| video.as_ref().and_then(|v| v.poster.clone()))
            .or_else(|| links.first().and_then(|c| c.thumb.clone()));

        out.push(RssArticle {
            id: format!("social:wb:{mid}"),
            source_id: feed_id.to_string(),
            source_name: author.clone(),
            origin: "social".to_string(),
            title: make_post_title(&clean_raw, &author),
            title_zh: None,
            summary: summary_text,
            link,
            image: cover_img,
            audio_url: None,
            video_url: video.as_ref().map(|v| v.url.clone()),
            published: Some(created_at.to_string()),
            published_ts: ts,
            content_html: Some(plain_social_text_to_html(&clean_raw)),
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
                .map(|u| proxy_if_needed(state, &u.replace("_normal", "_400x400")));
        }
        let created = tw.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let ts = parse_weibo_time_ms(created);
        let link = tw
            .get("url")
            .and_then(Value::as_str)
            .map(String::from)
            .unwrap_or_else(|| format!("https://x.com/{uname}/status/{tid}"));

        let (images, video, _) = crate::x_client::extract_x_media(tw, &normalize_social_media_url);

        let quoted = tw.get("quoted_tweet").and_then(|qt| {
            let (q_imgs, q_vid, _) = crate::x_client::extract_x_media(qt, &normalize_social_media_url);
            let (qt_text, _) = crate::x_client::expand_x_urls_and_cards(
                qt,
                qt.get("text").and_then(Value::as_str).unwrap_or("").trim(),
                None,
            );
            if qt_text.is_empty() && q_imgs.is_empty() && q_vid.is_none() {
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
                images: q_imgs,
                video: q_vid,
            })
        });

        let raw_tw_text = tw.get("text").and_then(Value::as_str).unwrap_or("");
        let (expanded_tw_text, links) = crate::x_client::expand_x_urls_and_cards(
            tw,
            raw_tw_text,
            quoted.as_ref().and_then(|q| q.url.as_deref()),
        );
        let text = clean_social_text(
            &expanded_tw_text,
            !images.is_empty() || video.is_some() || quoted.is_some(),
        );
        let meta = SocialPostMeta {
            platform: "x".to_string(),
            author: name.clone(),
            handle: format!("@{uname}"),
            avatar: avatar.clone(),
            images: images.clone(),
            video: video.clone(),
            quoted: quoted.clone(),
            link_card: links.first().cloned(),
            links: links.clone(),
            repost_by: None,
            likes: tw.get("likeCount").and_then(Value::as_i64).unwrap_or(0),
            reposts: tw.get("retweetCount").and_then(Value::as_i64).unwrap_or(0),
            replies: tw.get("replyCount").and_then(Value::as_i64).unwrap_or(0),
            is_repost: tw.get("retweeted_tweet").is_some_and(|v| !v.is_null()),
        };

        let summary_text = if !text.is_empty() {
            text.chars().take(280).collect()
        } else if let Some(ref q) = quoted {
            format!("引用 {}：{}", q.author, q.text.chars().take(180).collect::<String>())
        } else {
            String::new()
        };
        let cover_img = images
            .first()
            .cloned()
            .or_else(|| video.as_ref().and_then(|v| v.poster.clone()))
            .or_else(|| links.first().and_then(|c| c.thumb.clone()));

        out.push(RssArticle {
            id: format!("social:x:{tid}"),
            source_id: feed_id.to_string(),
            source_name: name.clone(),
            origin: "social".to_string(),
            title: make_post_title(&text, &name),
            title_zh: None,
            summary: summary_text,
            link,
            image: cover_img,
            audio_url: None,
            video_url: video.as_ref().map(|v| v.url.clone()),
            published: Some(created.to_string()),
            published_ts: ts,
            content_html: Some(plain_social_text_to_html(&text)),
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
                if msg.contains("账号本身不可用") {
                    return Err(anyhow::anyhow!(msg));
                }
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
                .map(|u| proxy_if_needed(state, &u.replace("_normal", "_400x400")));
        }
        let raw_text = tw
            .get("full_text")
            .or_else(|| tw.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let created = tw.get("created_at").and_then(Value::as_str).unwrap_or("");
        let ts = parse_weibo_time_ms(created);
        let link = format!("https://x.com/{uname}/status/{tid}");
        let (images, video, _) = crate::x_client::extract_x_media(tw, &normalize_social_media_url);
        let (expanded_syn, links) = crate::x_client::expand_x_urls_and_cards(tw, &raw_text, None);
        let clean_syn = clean_social_text(&expanded_syn, !images.is_empty() || video.is_some());
        let meta = SocialPostMeta {
            platform: "x".to_string(),
            author: name.clone(),
            handle: format!("@{uname}"),
            avatar: avatar.clone(),
            images: images.clone(),
            video: video.clone(),
            quoted: None,
            link_card: links.first().cloned(),
            links: links.clone(),
            repost_by: None,
            likes: tw.get("favorite_count").and_then(Value::as_i64).unwrap_or(0),
            reposts: tw.get("retweet_count").and_then(Value::as_i64).unwrap_or(0),
            replies: tw.get("reply_count").and_then(Value::as_i64).unwrap_or(0),
            is_repost: false,
        };
        let cover_img = images
            .first()
            .cloned()
            .or_else(|| video.as_ref().and_then(|v| v.poster.clone()))
            .or_else(|| links.first().and_then(|c| c.thumb.clone()));
        out.push(RssArticle {
            id: format!("social:x:{tid}"),
            source_id: feed_id.to_string(),
            source_name: name.clone(),
            origin: "social".to_string(),
            title: make_post_title(&clean_syn, &name),
            title_zh: None,
            summary: clean_syn.chars().take(280).collect(),
            link,
            image: cover_img,
            audio_url: None,
            video_url: video.as_ref().map(|v| v.url.clone()),
            published: Some(created.to_string()),
            published_ts: ts,
            content_html: Some(plain_social_text_to_html(&clean_syn)),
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

/// Appends `@jpeg` on cdn.bsky.app image URLs that omit an explicit encoding suffix so WKWebView always renders them reliably.
pub fn normalize_bsky_img(url: &str) -> String {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.contains("cdn.bsky.app/img/") {
        let last_seg = trimmed.rsplit('/').next().unwrap_or("");
        if !last_seg.is_empty() && !last_seg.contains('@') && !last_seg.contains('.') {
            return format!("{trimmed}@jpeg");
        }
    }
    trimmed.to_string()
}

fn at_uri_to_bsky_url(uri: &str, handle: &str) -> Option<String> {
    let rkey = uri.rsplit('/').next().filter(|s| !s.is_empty())?;
    if handle.is_empty() {
        return None;
    }
    Some(format!("https://bsky.app/profile/{handle}/post/{rkey}"))
}

pub fn extract_bsky_embed(
    embed: &Value,
    depth: usize,
) -> (Vec<String>, Option<SocialVideoMeta>, Option<SocialLinkCard>, Option<SocialQuotedPost>) {
    if embed.is_null() {
        return (Vec::new(), None, None, None);
    }
    let mut images = Vec::new();
    for arr_ptr in ["/images", "/media/images"] {
        if let Some(imgs) = embed.pointer(arr_ptr).and_then(Value::as_array) {
            for im in imgs.iter().take(4) {
                if let Some(u) = im
                    .get("fullsize")
                    .or_else(|| im.get("thumb"))
                    .and_then(Value::as_str)
                {
                    let norm = normalize_bsky_img(u);
                    if !norm.is_empty() {
                        images.push(norm);
                    }
                }
            }
        }
    }

    let mut link_card: Option<SocialLinkCard> = None;
    for ext_ptr in ["/external", "/media/external"] {
        if let Some(ext) = embed.pointer(ext_ptr) {
            if let Some(uri) = ext.get("uri").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                let thumb = ext
                    .get("thumb")
                    .and_then(Value::as_str)
                    .map(normalize_bsky_img)
                    .filter(|s| !s.is_empty());
                let domain = domain_from_url(uri);
                link_card = Some(SocialLinkCard {
                    url: uri.to_string(),
                    title: ext
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or(uri)
                        .trim()
                        .to_string(),
                    description: ext
                        .get("description")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string(),
                    thumb,
                    domain,
                });
                break;
            }
        }
    }

    let mut video: Option<SocialVideoMeta> = None;
    for vid_node in [Some(embed), embed.pointer("/media")] {
        let Some(vn) = vid_node else { continue };
        let playlist = vn
            .get("playlist")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| s.starts_with("http"))
            .map(String::from);
        let poster = vn
            .get("thumbnail")
            .and_then(Value::as_str)
            .map(normalize_bsky_img)
            .filter(|s| !s.is_empty());
        if let Some(pl) = playlist {
            video = Some(SocialVideoMeta {
                url: pl,
                poster,
                duration_ms: None,
                is_gif: false,
            });
            break;
        } else if images.is_empty() {
            if let Some(p) = poster {
                images.push(p);
                break;
            }
        }
    }

    let quoted = if depth == 0 {
        let rec_node = embed
            .pointer("/record/record")
            .or_else(|| embed.pointer("/record"))
            .unwrap_or(&Value::Null);
        let rec_type = rec_node.get("$type").and_then(Value::as_str).unwrap_or("");
        if rec_type.starts_with("app.bsky.embed.record#viewRecord") {
            let q_author_obj = rec_node.get("author").unwrap_or(&Value::Null);
            let q_handle = q_author_obj
                .get("handle")
                .and_then(Value::as_str)
                .unwrap_or("");
            let q_author = q_author_obj
                .get("displayName")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(q_handle)
                .to_string();
            let q_text = rec_node
                .pointer("/value/text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let q_uri = rec_node.get("uri").and_then(Value::as_str).unwrap_or("");
            let (q_imgs, q_vid, _, _) = rec_node
                .pointer("/embeds/0")
                .map(|em| extract_bsky_embed(em, 1))
                .unwrap_or_default();
            if q_text.is_empty() && q_imgs.is_empty() && q_vid.is_none() {
                None
            } else {
                Some(SocialQuotedPost {
                    author: q_author,
                    handle: if q_handle.is_empty() {
                        String::new()
                    } else {
                        format!("@{q_handle}")
                    },
                    text: q_text,
                    url: at_uri_to_bsky_url(q_uri, q_handle),
                    images: q_imgs,
                    video: q_vid,
                })
            }
        } else {
            None
        }
    } else {
        None
    };

    (images, video, link_card, quoted)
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
        let a_avatar = author
            .get("avatar")
            .and_then(Value::as_str)
            .map(normalize_bsky_img)
            .filter(|s| !s.is_empty());
        if avatar.is_none() && a_handle.eq_ignore_ascii_case(clean) {
            avatar = a_avatar.clone();
        }
        let record = post.get("record").unwrap_or(&Value::Null);
        let mut text = record.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let created = record.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let ts = chrono::DateTime::parse_from_rfc3339(created)
            .map(|d| d.timestamp_millis())
            .unwrap_or(0);
        let link = format!("https://bsky.app/profile/{a_handle}/post/{rkey}");

        let (images, video, link_card, quoted) = extract_bsky_embed(post.get("embed").unwrap_or(&Value::Null), 0);
        let mut links: Vec<SocialLinkCard> = link_card.iter().cloned().collect();
        if let Some(facets) = record.get("facets").and_then(Value::as_array) {
            for f in facets {
                if let Some(features) = f.get("features").and_then(Value::as_array) {
                    for feat in features {
                        if feat.get("$type").and_then(Value::as_str) == Some("app.bsky.richtext.facet#link") {
                            if let Some(f_uri) = feat.get("uri").and_then(Value::as_str).filter(|s| s.starts_with("http")) {
                                if !text.contains(f_uri) {
                                    text.push_str(&format!("\n{f_uri}"));
                                }
                                if !links.iter().any(|l| l.url.eq_ignore_ascii_case(f_uri)) {
                                    let dom = domain_from_url(f_uri);
                                    links.push(SocialLinkCard {
                                        url: f_uri.to_string(),
                                        title: if dom.is_empty() { f_uri.to_string() } else { dom.clone() },
                                        description: String::new(),
                                        thumb: None,
                                        domain: dom,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
        let cover_image = images
            .first()
            .cloned()
            .or_else(|| video.as_ref().and_then(|v| v.poster.clone()))
            .or_else(|| links.first().and_then(|c| c.thumb.clone()));

        let is_repost = item.get("reason").is_some_and(|r| !r.is_null());
        let repost_by = item
            .pointer("/reason/by/displayName")
            .or_else(|| item.pointer("/reason/by/handle"))
            .and_then(Value::as_str)
            .map(String::from);

        let meta = SocialPostMeta {
            platform: "bluesky".to_string(),
            author: a_name.clone(),
            handle: format!("@{a_handle}"),
            avatar: a_avatar,
            images,
            video: video.clone(),
            quoted,
            link_card: links.first().cloned(),
            links: links.clone(),
            repost_by,
            likes: post.get("likeCount").and_then(Value::as_i64).unwrap_or(0),
            reposts: post.get("repostCount").and_then(Value::as_i64).unwrap_or(0),
            replies: post.get("replyCount").and_then(Value::as_i64).unwrap_or(0),
            is_repost,
        };

        let summary_text = if !text.is_empty() {
            text.chars().take(280).collect()
        } else if let Some(c) = links.first() {
            c.title.clone()
        } else {
            String::new()
        };

        out.push(RssArticle {
            id: format!("social:bsky:{}", sha256_short(uri)),
            source_id: feed_id.to_string(),
            source_name: a_name.clone(),
            origin: "social".to_string(),
            title: make_post_title(if text.is_empty() { &summary_text } else { &text }, &a_name),
            title_zh: None,
            summary: summary_text,
            link,
            image: cover_image,
            audio_url: None,
            video_url: video.as_ref().map(|v| v.url.clone()),
            published: Some(created.to_string()),
            published_ts: ts,
            content_html: Some(plain_social_text_to_html(&text)),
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

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct JikeAuth {
    access_token: Option<String>,
    refresh_token: Option<String>,
    device_id: Option<String>,
    raw_cookie: String,
}

fn parse_jike_auth(raw: &str) -> JikeAuth {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return JikeAuth::default();
    }
    let mut access_token: Option<String> = None;
    let mut refresh_token: Option<String> = None;
    let mut device_id: Option<String> = None;

    for part in trimmed.split(';') {
        if let Some((k, v)) = part.trim().split_once('=') {
            let key = k.trim();
            let val = v.trim();
            if val.is_empty() {
                continue;
            }
            if key.eq_ignore_ascii_case("x-jike-access-token") {
                access_token = Some(val.to_string());
            } else if key.eq_ignore_ascii_case("x-jike-refresh-token") {
                refresh_token = Some(val.to_string());
            } else if key.eq_ignore_ascii_case("x-jike-device-id") {
                device_id = Some(val.to_string());
            }
        }
    }

    if access_token.is_none() && !trimmed.contains('=') && trimmed.len() >= 12 {
        return JikeAuth {
            access_token: Some(trimmed.to_string()),
            refresh_token: None,
            device_id: None,
            raw_cookie: format!("x-jike-access-token={trimmed}"),
        };
    }

    JikeAuth {
        access_token,
        refresh_token,
        device_id,
        raw_cookie: trimmed.to_string(),
    }
}

fn format_jike_auth(access_token: &str, refresh_token: Option<&str>, device_id: Option<&str>) -> String {
    let mut parts = vec![format!("x-jike-access-token={}", access_token.trim())];
    if let Some(rt) = refresh_token.map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("x-jike-refresh-token={rt}"));
    }
    if let Some(did) = device_id.map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("x-jike-device-id={did}"));
    }
    parts.join("; ")
}

fn apply_jike_api_headers(
    req: reqwest::RequestBuilder,
    access_token: &str,
    device_id: Option<&str>,
) -> reqwest::RequestBuilder {
    let mut req = req
        .header("User-Agent", DESKTOP_UA)
        .header("x-jike-access-token", access_token)
        .header("platform", "web")
        .header("Origin", "https://web.okjike.com")
        .header("Referer", "https://web.okjike.com/");
    if let Some(did) = device_id.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.header("x-jike-device-id", did);
    }
    req
}

async fn refresh_jike_token(
    state: &SipState,
    refresh_token: &str,
    device_id: Option<&str>,
) -> Option<(String, Option<String>)> {
    let mut req = state
        .http
        .post("https://api.ruguoapp.com/app_auth_tokens.refresh")
        .header("User-Agent", DESKTOP_UA)
        .header("x-jike-refresh-token", refresh_token)
        .header("platform", "web")
        .header("Origin", "https://web.okjike.com")
        .header("Referer", "https://web.okjike.com/")
        .json(&json!({}));
    if let Some(did) = device_id.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.header("x-jike-device-id", did);
    }
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let v: Value = resp.json().await.ok()?;
    let new_access = v
        .get("x-jike-access-token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| s.len() >= 12)?
        .to_string();
    let new_refresh = v
        .get("x-jike-refresh-token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| Some(refresh_token.to_string()));
    let formatted = format_jike_auth(&new_access, new_refresh.as_deref(), device_id);
    let _ = state.set_local_api_key(KEY_JIKE_COOKIE, &formatted);
    Some((new_access, new_refresh))
}

async fn fetch_jike_api_profile(
    state: &SipState,
    auth: &JikeAuth,
    username: Option<&str>,
) -> std::result::Result<Value, u16> {
    let Some(tok) = auth.access_token.as_deref().filter(|s| !s.is_empty()) else {
        return Err(401);
    };
    let mut req = apply_jike_api_headers(
        state.http.get("https://api.ruguoapp.com/1.0/users/profile"),
        tok,
        auth.device_id.as_deref(),
    );
    if let Some(u) = username.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.query(&[("username", u)]);
    }
    let resp = req.send().await.map_err(|_| 0u16)?;
    let status = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(status);
    }
    let v: Value = resp.json().await.map_err(|_| 500u16)?;
    if v.get("code").and_then(Value::as_str) == Some("E101") {
        return Err(401);
    }
    v.get("user").cloned().ok_or(500u16)
}

fn parse_jike_posts(
    proxy_fn: impl Fn(&str) -> String,
    feed_id: &str,
    user_id: &str,
    user: &Value,
    posts: &[Value],
) -> (String, Option<String>, Vec<RssArticle>) {
    let display_name = user
        .get("screenName")
        .or_else(|| user.get("nickname"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(user_id)
        .to_string();
    let avatar = user
        .pointer("/avatarImage/picUrl")
        .or_else(|| user.pointer("/avatarImage/thumbnailUrl"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(&proxy_fn);

    let mut out = Vec::new();
    for p in posts.iter().take(25) {
        let pid = p.get("id").and_then(Value::as_str).unwrap_or("");
        if pid.is_empty() {
            continue;
        }
        let text = p.get("content").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let created = p.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let ts = chrono::DateTime::parse_from_rfc3339(created)
            .map(|d| d.timestamp_millis())
            .unwrap_or(0);
        let p_type = p.get("type").and_then(Value::as_str).unwrap_or("ORIGINAL_POST");
        let link = format!("https://m.okjike.com/originalPosts/{pid}");

        let mut images = Vec::new();
        if let Some(pics) = p.get("pictures").and_then(Value::as_array) {
            for pic in pics.iter().take(9) {
                if let Some(u) = pic
                    .get("picUrl")
                    .or_else(|| pic.get("middlePicUrl"))
                    .or_else(|| pic.get("thumbnailUrl"))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    images.push(proxy_fn(u));
                }
            }
        }
        let jike_vid_url = p
            .pointer("/video/url")
            .or_else(|| p.pointer("/video/hlsUrl"))
            .or_else(|| p.pointer("/originalVideo/url"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| s.starts_with("http"))
            .map(&proxy_fn);
        let jike_vid_poster = p
            .pointer("/video/image/picUrl")
            .or_else(|| p.pointer("/video/image/thumbnailUrl"))
            .and_then(Value::as_str)
            .map(&proxy_fn);
        let jike_video = jike_vid_url.map(|url| SocialVideoMeta {
            url,
            poster: jike_vid_poster.clone(),
            duration_ms: p.pointer("/video/duration").and_then(Value::as_i64).map(|d| d * 1000),
            is_gif: false,
        });
        if images.is_empty() && jike_video.is_none() {
            if let Some(u) = jike_vid_poster {
                images.push(u);
            }
        }

        let link_card = p.get("linkInfo").and_then(|li| {
            let url = li.get("linkUrl").and_then(Value::as_str)?.trim().to_string();
            if url.is_empty() {
                return None;
            }
            let thumb = li
                .get("pictureUrl")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(&proxy_fn);
            let domain = reqwest::Url::parse(&url)
                .ok()
                .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
                .unwrap_or_default();
            Some(SocialLinkCard {
                title: li.get("title").and_then(Value::as_str).unwrap_or(&url).trim().to_string(),
                description: li.get("abstract").and_then(Value::as_str).unwrap_or("").trim().to_string(),
                thumb,
                domain,
                url,
            })
        });

        let quoted = p.get("target").and_then(|t| {
            let qt = t.get("content").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if qt.is_empty() {
                return None;
            }
            let q_user = t
                .pointer("/user/screenName")
                .and_then(Value::as_str)
                .unwrap_or("即友")
                .to_string();
            let q_uid = t.pointer("/user/username").and_then(Value::as_str).unwrap_or("");
            let q_id = t.get("id").and_then(Value::as_str).unwrap_or("");
            Some(SocialQuotedPost {
                author: q_user.clone(),
                handle: if q_uid.is_empty() { String::new() } else { format!("@{q_user}") },
                text: qt,
                url: if q_id.is_empty() {
                    None
                } else {
                    Some(format!("https://m.okjike.com/originalPosts/{q_id}"))
                },
                images: Vec::new(),
                video: None,
            })
        });

        let cover_image = images
            .first()
            .cloned()
            .or_else(|| jike_video.as_ref().and_then(|v| v.poster.clone()))
            .or_else(|| link_card.as_ref().and_then(|c| c.thumb.clone()));
        let links: Vec<SocialLinkCard> = link_card.iter().cloned().collect();

        let meta = SocialPostMeta {
            platform: "jike".to_string(),
            author: display_name.clone(),
            handle: format!("jike:{}", user_id.chars().take(12).collect::<String>()),
            avatar: avatar.clone(),
            images,
            video: jike_video.clone(),
            quoted,
            link_card: link_card.clone(),
            links,
            repost_by: None,
            likes: p.get("likeCount").and_then(Value::as_i64).unwrap_or(0),
            reposts: p.get("repostCount").and_then(Value::as_i64).unwrap_or(0),
            replies: p.get("commentCount").and_then(Value::as_i64).unwrap_or(0),
            is_repost: p_type.eq_ignore_ascii_case("REPOST"),
        };

        let clean_text = if text.is_empty() {
            link_card.as_ref().map(|c| c.title.clone()).unwrap_or_default()
        } else {
            text.clone()
        };

        out.push(RssArticle {
            id: format!("social:jike:{pid}"),
            source_id: feed_id.to_string(),
            source_name: display_name.clone(),
            origin: "social".to_string(),
            title: make_post_title(&clean_text, &display_name),
            title_zh: None,
            summary: clean_text.chars().take(280).collect(),
            link,
            image: cover_image,
            audio_url: None,
            video_url: jike_video.as_ref().map(|v| v.url.clone()),
            published: Some(created.to_string()),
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
            labels: vec!["即刻".to_string()],
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 1,
            highlight_count: 0,
            social_meta_json: serde_json::to_string(&meta).ok(),
        });
    }
    (display_name, avatar, out)
}

fn parse_jike_next_data(
    proxy_fn: impl Fn(&str) -> String,
    feed_id: &str,
    user_id: &str,
    html: &str,
) -> Option<(String, Option<String>, Vec<RssArticle>)> {
    static NEXT_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<script[^>]*id=["']__NEXT_DATA__["'][^>]*>(.*?)</script>"#).unwrap()
    });
    let json_str = NEXT_RE.captures(html)?.get(1)?.as_str();
    let v: Value = serde_json::from_str(json_str).ok()?;
    let page_props = v.pointer("/props/pageProps")?;
    let posts = page_props.get("posts").and_then(Value::as_array)?;
    let user = page_props.get("user").unwrap_or(&Value::Null);
    Some(parse_jike_posts(proxy_fn, feed_id, user_id, user, posts))
}

async fn fetch_jike_user_via_api(
    state: &SipState,
    feed_id: &str,
    clean: &str,
    initial_auth: &JikeAuth,
) -> std::result::Result<(String, Option<String>, Vec<RssArticle>), String> {
    let Some(mut access_token) = initial_auth.access_token.clone() else {
        return Err("缺少即刻访问令牌".to_string());
    };
    let mut active_auth = initial_auth.clone();
    let body = json!({ "username": clean, "limit": 20 });

    let mut resp = apply_jike_api_headers(
        state.http.post("https://api.ruguoapp.com/1.0/personalUpdate/single"),
        &access_token,
        active_auth.device_id.as_deref(),
    )
    .json(&body)
    .send()
    .await
    .map_err(|e| format!("api.ruguoapp.com 请求失败：{e}"))?;

    let mut status = resp.status();
    let mut v: Value = resp
        .json()
        .await
        .map_err(|_| format!("api.ruguoapp.com 返回 HTTP {}", status.as_u16()))?;

    let needs_refresh = status.as_u16() == 401 || v.get("code").and_then(Value::as_str) == Some("E101");
    if needs_refresh {
        if let Some(rt) = active_auth.refresh_token.as_deref() {
            if let Some((new_tok, new_rt)) =
                refresh_jike_token(state, rt, active_auth.device_id.as_deref()).await
            {
                access_token = new_tok.clone();
                active_auth.access_token = Some(new_tok);
                active_auth.refresh_token = new_rt;
                resp = apply_jike_api_headers(
                    state.http.post("https://api.ruguoapp.com/1.0/personalUpdate/single"),
                    &access_token,
                    active_auth.device_id.as_deref(),
                )
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("api.ruguoapp.com 重试失败：{e}"))?;
                status = resp.status();
                v = resp
                    .json()
                    .await
                    .map_err(|_| format!("api.ruguoapp.com 返回 HTTP {}", status.as_u16()))?;
            }
        }
    }

    if !status.is_success() || v.get("code").and_then(Value::as_str) == Some("E101") {
        return Err(format!("api.ruguoapp.com 返回 HTTP {}", status.as_u16()));
    }

    let posts = v
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "api.ruguoapp.com 未返回动态列表".to_string())?;
    let user_val = fetch_jike_api_profile(state, &active_auth, Some(clean))
        .await
        .ok()
        .or_else(|| posts.first().and_then(|p| p.get("user")).cloned())
        .unwrap_or(Value::Null);
    Ok(parse_jike_posts(
        |u| proxy_if_needed(state, u),
        feed_id,
        clean,
        &user_val,
        posts,
    ))
}

async fn fetch_jike_user(
    state: &SipState,
    feed_id: &str,
    user_id: &str,
) -> Result<(String, Option<String>, String, Vec<RssArticle>)> {
    let clean = user_id.trim();
    let site_url = format!("https://web.okjike.com/u/{clean}");
    let mobile_url = format!("https://m.okjike.com/users/{clean}");
    let mut errs: Vec<String> = Vec::new();
    let jike_auth = get_secret(state, KEY_JIKE_COOKIE).map(|c| parse_jike_auth(&c));

    if let Some(auth) = jike_auth.as_ref().filter(|a| a.access_token.is_some()) {
        match fetch_jike_user_via_api(state, feed_id, clean, auth).await {
            Ok((name, avatar, arts)) if !arts.is_empty() => {
                return Ok((name, avatar, site_url, arts));
            }
            Ok(_) => errs.push("api.ruguoapp.com 未返回动态".to_string()),
            Err(e) => errs.push(e),
        }
    }

    let mut req = state
        .http
        .get(&mobile_url)
        .header("User-Agent", MOBILE_UA)
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .header("Referer", "https://m.okjike.com/");
    if let Some(auth) = jike_auth.as_ref() {
        if !auth.raw_cookie.is_empty() {
            req = req.header("Cookie", &auth.raw_cookie);
        }
        if let Some(tok) = auth.access_token.as_deref() {
            req = req.header("x-jike-access-token", tok);
        }
    }

    if let Ok(resp) = req.send().await {
        if resp.status().is_success() {
            if let Ok(html) = resp.text().await {
                if let Some((name, avatar, arts)) =
                    parse_jike_next_data(|u| proxy_if_needed(state, u), feed_id, clean, &html)
                {
                    if !arts.is_empty() {
                        return Ok((name, avatar, site_url, arts));
                    }
                }
            }
        } else {
            errs.push(format!("m.okjike.com 返回 HTTP {}", resp.status().as_u16()));
        }
    } else {
        errs.push("m.okjike.com 请求失败".to_string());
    }

    // Fallback to configured RSSHub `/jike/user/:id`
    let rh_url = expand_rsshub_url(state, &format!("jike/user/{clean}"));
    if let Ok((title, site, arts)) =
        fetch_social_rss_xml(state, feed_id, &rh_url, "jike", &format!("jike:{clean}"), None).await
    {
        if !arts.is_empty() {
            return Ok((title, None, site.unwrap_or(site_url), arts));
        }
    }

    Err(anyhow!(
        "无法读取该即刻主页（{}）。可在「设置 → 订阅与社交源 → 即刻」一键登录后重试，或配置自建 RSSHub。",
        if errs.is_empty() { "未返回公开动态".to_string() } else { errs.join("；") }
    ))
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
        "jike" => "即刻",
        "zhihu" => "知乎",
        "reddit" => "Reddit",
        "github" => "GitHub",
        "hn" => "Hacker News",
        "mastodon" => "Mastodon",
        "substack" => "Substack",
        "v2ex" => "V2EX",
        "xiaohongshu" => "小红书",
        "threads" => "Threads",
        "bilibili" => "B 站",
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
        static VID_RE: Lazy<Regex> = Lazy::new(|| {
            Regex::new(r#"(?i)<(?:video|source)[^>]+src=["'](https?://[^"']+)["']"#).unwrap()
        });
        static A_LINK_RE: Lazy<Regex> = Lazy::new(|| {
            Regex::new(r#"(?is)<a[^>]+href=["'](https?://[^"']+)["'][^>]*>([^<]*)</a>"#).unwrap()
        });
        let vid_url = art
            .video_url
            .clone()
            .filter(|s| s.starts_with("http"))
            .or_else(|| {
                VID_RE
                    .captures(html)
                    .and_then(|c| c.get(1).map(|m| m.as_str().to_string()))
            })
            .map(|u| normalize_social_media_url(&u));
        let rss_video = vid_url.clone().map(|url| SocialVideoMeta {
            url,
            poster: imgs.first().cloned().or_else(|| art.image.clone()),
            duration_ms: None,
            is_gif: false,
        });
        let mut links: Vec<SocialLinkCard> = Vec::new();
        for cap in A_LINK_RE.captures_iter(html) {
            let href = cap.get(1).map(|m| m.as_str().trim()).unwrap_or("");
            let anchor_txt = cap.get(2).map(|m| m.as_str().trim()).unwrap_or("");
            let dom = domain_from_url(href);
            if href.is_empty()
                || href == art.link
                || links.iter().any(|l| l.url.eq_ignore_ascii_case(href))
            {
                continue;
            }
            links.push(SocialLinkCard {
                url: href.to_string(),
                title: if !anchor_txt.is_empty() && anchor_txt.chars().count() >= 4 {
                    anchor_txt.to_string()
                } else {
                    dom.clone()
                },
                description: String::new(),
                thumb: None,
                domain: dom,
            });
            if links.len() >= 4 {
                break;
            }
        }
        if art.image.is_none() {
            art.image = imgs.first().cloned();
        } else if let Some(ref im) = art.image {
            art.image = Some(proxy_if_needed(state, im));
        }
        art.video_url = vid_url;
        let meta = SocialPostMeta {
            platform: platform.to_string(),
            author: title.clone(),
            handle: handle.to_string(),
            avatar: avatar.clone(),
            images: imgs,
            video: rss_video,
            quoted: None,
            link_card: links.first().cloned(),
            links,
            repost_by: None,
            likes: 0,
            reposts: 0,
            replies: 0,
            is_repost: false,
        };
        if !plain.is_empty() {
            art.summary = plain.chars().take(280).collect();
            art.content_html = Some(plain_social_text_to_html(&plain));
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

async fn fetch_zhihu_items(
    state: &SipState,
    feed_id: &str,
    api_url: &str,
    fallback_route: &str,
    handle: &str,
    site_url: String,
    default_title: String,
) -> Result<(String, Option<String>, String, Vec<RssArticle>)> {
    let mut req = state
        .http
        .get(api_url)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", "https://www.zhihu.com/")
        .header("Accept", "application/json, text/plain, */*");
    if let Some(c) = get_secret(state, KEY_ZHIHU_COOKIE) {
        req = req.header("Cookie", c);
    }

    let mut api_err: Option<String> = None;
    if let Ok(resp) = req.send().await {
        if resp.status().is_success() {
            if let Ok(v) = resp.json::<Value>().await {
                let items = v.get("data").and_then(Value::as_array).cloned().unwrap_or_default();
                let mut articles = Vec::new();
                let mut resolved_name = default_title.clone();
                let mut resolved_avatar: Option<String> = None;
                for item in items {
                    let obj = item.get("target").unwrap_or(&item);
                    let id = obj
                        .get("id")
                        .and_then(|x| x.as_i64().map(|n| n.to_string()).or_else(|| x.as_str().map(String::from)))
                        .unwrap_or_else(|| sha256_short(&item.to_string()));
                    let q_title = obj
                        .pointer("/question/title")
                        .and_then(Value::as_str)
                        .or_else(|| obj.get("title").and_then(Value::as_str))
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let raw_content = obj
                        .get("content")
                        .and_then(Value::as_str)
                        .or_else(|| obj.get("excerpt").and_then(Value::as_str))
                        .unwrap_or("");
                    let plain = strip_tags_keep_breaks(raw_content);
                    let title = if !q_title.is_empty() {
                        q_title
                    } else {
                        plain.lines().next().unwrap_or("知乎动态").chars().take(60).collect()
                    };
                    if let Some(a_name) = obj.pointer("/author/name").and_then(Value::as_str) {
                        if !a_name.trim().is_empty() {
                            resolved_name = a_name.trim().to_string();
                        }
                    }
                    if resolved_avatar.is_none() {
                        resolved_avatar = obj
                            .pointer("/author/avatar_url")
                            .and_then(Value::as_str)
                            .map(|u| proxy_if_needed(state, u));
                    }
                    let q_id = obj
                        .pointer("/question/id")
                        .and_then(|x| x.as_i64().map(|n| n.to_string()).or_else(|| x.as_str().map(String::from)));
                    let link = if let Some(qid) = q_id {
                        format!("https://www.zhihu.com/question/{qid}/answer/{id}")
                    } else if obj.get("type").and_then(Value::as_str) == Some("article") {
                        format!("https://zhuanlan.zhihu.com/p/{id}")
                    } else {
                        site_url.clone()
                    };
                    let ts_sec = obj
                        .get("updated_time")
                        .or_else(|| obj.get("created_time"))
                        .or_else(|| obj.get("updated"))
                        .or_else(|| obj.get("created"))
                        .and_then(Value::as_i64)
                        .unwrap_or_else(|| chrono::Utc::now().timestamp());
                    let imgs: Vec<String> = extract_all_images(raw_content)
                        .into_iter()
                        .map(|u| proxy_if_needed(state, &u))
                        .collect();
                    let likes = obj
                        .get("voteup_count")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    let replies = obj
                        .get("comment_count")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    let content_html = if !raw_content.trim().is_empty() {
                        raw_content.to_string()
                    } else {
                        plain_social_text_to_html(&plain)
                    };
                    let meta = SocialPostMeta {
                        platform: "zhihu".to_string(),
                        author: resolved_name.clone(),
                        handle: handle.to_string(),
                        avatar: resolved_avatar.clone(),
                        images: imgs.clone(),
                        video: None,
                        quoted: None,
                        link_card: None,
                        links: Vec::new(),
                        repost_by: None,
                        likes,
                        reposts: 0,
                        replies,
                        is_repost: false,
                    };
                    articles.push(RssArticle {
                        id: format!("{feed_id}:zhihu:{id}"),
                        source_id: feed_id.to_string(),
                        source_name: resolved_name.clone(),
                        origin: "social".to_string(),
                        title,
                        title_zh: None,
                        summary: plain.chars().take(280).collect(),
                        link,
                        image: imgs.first().cloned(),
                        audio_url: None,
                        video_url: None,
                        published: chrono::DateTime::<chrono::Utc>::from_timestamp(ts_sec, 0)
                            .map(|d| d.to_rfc3339()),
                        published_ts: ts_sec * 1000,
                        content_html: Some(content_html),
                        rewrite_title: None,
                        rewrite_body: None,
                        translation_md: None,
                        is_read: false,
                        is_bookmarked: false,
                        has_rewrite: false,
                        has_translation: false,
                        local_path: None,
                        labels: vec!["知乎".to_string()],
                        doc_note: None,
                        triage_status: String::new(),
                        reading_minutes: ((plain.chars().count() / 350).max(1)) as i32,
                        highlight_count: 0,
                        social_meta_json: serde_json::to_string(&meta).ok(),
                    });
                }
                if !articles.is_empty() {
                    return Ok((resolved_name, resolved_avatar, site_url, articles));
                }
            }
        } else {
            api_err = Some(format!("HTTP {}", resp.status().as_u16()));
        }
    }

    let rh_url = expand_rsshub_url(state, fallback_route);
    if let Ok((title, site, arts)) =
        fetch_social_rss_xml(state, feed_id, &rh_url, "zhihu", handle, None).await
    {
        if !arts.is_empty() {
            return Ok((title, None, site.unwrap_or(site_url), arts));
        }
    }

    Err(anyhow!(
        "无法读取该知乎主页（{}）。请一键扫码登录知乎后重试。",
        api_err.unwrap_or_else(|| "需要知乎登录态".to_string())
    ))
}

async fn fetch_hackernews(
    state: &SipState,
    feed_id: &str,
    kind: &str,
) -> Result<(String, Option<String>, String, Vec<RssArticle>)> {
    let (tag, title, site_url) = match kind {
        "show" => ("show_hn", "Show HN", "https://news.ycombinator.com/show"),
        "ask" => ("ask_hn", "Ask HN", "https://news.ycombinator.com/ask"),
        "best" => ("story", "Hacker News Best", "https://news.ycombinator.com/best"),
        _ => ("front_page", "Hacker News 热门", "https://news.ycombinator.com/"),
    };
    let api_url = format!(
        "https://hn.algolia.com/api/v1/search?tags={tag}&hitsPerPage=25"
    );
    let resp = state.http.get(&api_url).send().await?.error_for_status()?;
    let v: Value = resp.json().await?;
    let hits = v.get("hits").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut articles = Vec::new();
    for h in hits {
        let oid = h.get("objectID").and_then(Value::as_str).unwrap_or("");
        let item_title = h.get("title").and_then(Value::as_str).unwrap_or("").trim();
        if oid.is_empty() || item_title.is_empty() {
            continue;
        }
        let author = h.get("author").and_then(Value::as_str).unwrap_or("hn");
        let points = h.get("points").and_then(Value::as_i64).unwrap_or(0);
        let comments = h.get("num_comments").and_then(Value::as_i64).unwrap_or(0);
        let hn_url = format!("https://news.ycombinator.com/item?id={oid}");
        let ext_url = h
            .get("url")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&hn_url)
            .to_string();
        let story_text = h.get("story_text").and_then(Value::as_str).unwrap_or("");
        let plain = strip_tags_keep_breaks(story_text);
        let summary = if !plain.is_empty() {
            plain.chars().take(240).collect()
        } else {
            format!("{points} points · {comments} comments · by {author}")
        };
        let ts_sec = h
            .get("created_at_i")
            .and_then(Value::as_i64)
            .unwrap_or_else(|| chrono::Utc::now().timestamp());
        let dom = domain_from_url(&ext_url);
        let card = SocialLinkCard {
            url: ext_url.clone(),
            title: item_title.to_string(),
            description: format!("{dom} · {points}▲ · {comments} 评论"),
            thumb: None,
            domain: dom,
        };
        let hn_card = SocialLinkCard {
            url: hn_url.clone(),
            title: format!("Hacker News 原讨论（{comments} 条评论）"),
            description: String::new(),
            thumb: None,
            domain: "news.ycombinator.com".to_string(),
        };
        let links = if ext_url != hn_url {
            vec![card.clone(), hn_card]
        } else {
            vec![card.clone()]
        };
        let meta = SocialPostMeta {
            platform: "hn".to_string(),
            author: author.to_string(),
            handle: format!("hn:{author}"),
            avatar: None,
            images: Vec::new(),
            video: None,
            quoted: None,
            link_card: Some(card),
            links,
            repost_by: None,
            likes: points,
            reposts: 0,
            replies: comments,
            is_repost: false,
        };
        let body = if !plain.is_empty() {
            plain_social_text_to_html(&plain)
        } else {
            plain_social_text_to_html(&format!("{item_title}\n\n来源：{ext_url}\n讨论：{hn_url}"))
        };
        articles.push(RssArticle {
            id: format!("{feed_id}:hn:{oid}"),
            source_id: feed_id.to_string(),
            source_name: title.to_string(),
            origin: "social".to_string(),
            title: item_title.to_string(),
            title_zh: None,
            summary,
            link: ext_url,
            image: None,
            audio_url: None,
            video_url: None,
            published: h.get("created_at").and_then(Value::as_str).map(String::from),
            published_ts: ts_sec * 1000,
            content_html: Some(body),
            rewrite_title: None,
            rewrite_body: None,
            translation_md: None,
            is_read: false,
            is_bookmarked: false,
            has_rewrite: false,
            has_translation: false,
            local_path: None,
            labels: vec!["Hacker News".to_string()],
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 1,
            highlight_count: 0,
            social_meta_json: serde_json::to_string(&meta).ok(),
        });
    }
    Ok((title.to_string(), None, site_url.to_string(), articles))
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
        SocialTarget::Jike { id } => {
            let (name, av, site, arts) = fetch_jike_user(state, feed_id, id).await?;
            Ok(SocialFetchOutcome {
                title: name,
                avatar: av,
                site_url: Some(site),
                articles: arts,
                fetch_mode: "jike_direct",
                notice: None,
            })
        }
        SocialTarget::ZhihuPeople { token } => {
            let api = format!("https://www.zhihu.com/api/v4/members/{token}/answers?include=data[*].question,content,voteup_count,comment_count&limit=20&sort_by=created");
            let (name, av, site, arts) = fetch_zhihu_items(
                state,
                feed_id,
                &api,
                &format!("zhihu/people/activities/{token}"),
                &format!("zhihu:{token}"),
                format!("https://www.zhihu.com/people/{token}"),
                token.clone(),
            )
            .await?;
            Ok(SocialFetchOutcome {
                title: name,
                avatar: av,
                site_url: Some(site),
                articles: arts,
                fetch_mode: "zhihu_direct",
                notice: None,
            })
        }
        SocialTarget::ZhihuColumn { id } => {
            let api = format!("https://www.zhihu.com/api/v4/columns/{id}/items?limit=20");
            let (name, av, site, arts) = fetch_zhihu_items(
                state,
                feed_id,
                &api,
                &format!("zhihu/zhuanlan/{id}"),
                &format!("专栏:{id}"),
                format!("https://zhuanlan.zhihu.com/{id}"),
                format!("知乎专栏 · {id}"),
            )
            .await?;
            Ok(SocialFetchOutcome {
                title: name,
                avatar: av,
                site_url: Some(site),
                articles: arts,
                fetch_mode: "zhihu_direct",
                notice: None,
            })
        }
        SocialTarget::RedditSub { sub } => {
            let url = format!("https://www.reddit.com/r/{sub}/.rss?limit=25");
            let (title, site, arts) = fetch_social_rss_xml(
                state,
                feed_id,
                &url,
                "reddit",
                &format!("r/{sub}"),
                None,
            )
            .await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site.or_else(|| Some(format!("https://www.reddit.com/r/{sub}"))),
                articles: arts,
                fetch_mode: "reddit_rss",
                notice: None,
            })
        }
        SocialTarget::RedditUser { user } => {
            let url = format!("https://www.reddit.com/user/{user}/.rss?limit=25");
            let (title, site, arts) = fetch_social_rss_xml(
                state,
                feed_id,
                &url,
                "reddit",
                &format!("u/{user}"),
                None,
            )
            .await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site.or_else(|| Some(format!("https://www.reddit.com/user/{user}"))),
                articles: arts,
                fetch_mode: "reddit_rss",
                notice: None,
            })
        }
        SocialTarget::GitHubRepo { owner, repo } => {
            let rel_url = format!("https://github.com/{owner}/{repo}/releases.atom");
            let commit_url = format!("https://github.com/{owner}/{repo}/commits.atom");
            let (title, site, arts) = match fetch_social_rss_xml(
                state,
                feed_id,
                &rel_url,
                "github",
                &format!("{owner}/{repo}"),
                None,
            )
            .await
            {
                Ok((_, site, arts)) if !arts.is_empty() => (format!("{owner}/{repo}"), site, arts),
                _ => {
                    let (_, site, arts) = fetch_social_rss_xml(
                        state,
                        feed_id,
                        &commit_url,
                        "github",
                        &format!("{owner}/{repo}"),
                        None,
                    )
                    .await?;
                    (format!("{owner}/{repo}"), site, arts)
                }
            };
            Ok(SocialFetchOutcome {
                title,
                avatar: Some(format!("https://github.com/{owner}.png")),
                site_url: site.or_else(|| Some(format!("https://github.com/{owner}/{repo}"))),
                articles: arts,
                fetch_mode: "github_atom",
                notice: None,
            })
        }
        SocialTarget::GitHubUser { user } => {
            let url = format!("https://github.com/{user}.atom");
            let (_, site, arts) = fetch_social_rss_xml(
                state,
                feed_id,
                &url,
                "github",
                &format!("@{user}"),
                Some(format!("https://github.com/{user}.png")),
            )
            .await?;
            Ok(SocialFetchOutcome {
                title: user.clone(),
                avatar: Some(format!("https://github.com/{user}.png")),
                site_url: site.or_else(|| Some(format!("https://github.com/{user}"))),
                articles: arts,
                fetch_mode: "github_atom",
                notice: None,
            })
        }
        SocialTarget::HackerNews { kind } => {
            let (title, av, site, arts) = fetch_hackernews(state, feed_id, kind).await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: av,
                site_url: Some(site),
                articles: arts,
                fetch_mode: "hn_algolia",
                notice: None,
            })
        }
        SocialTarget::V2ex { target: t } => {
            let url = if t == "hot" || t == "index" {
                "https://www.v2ex.com/index.xml".to_string()
            } else if let Some(u) = t.strip_prefix("member:") {
                format!("https://www.v2ex.com/feed/member/{u}.xml")
            } else {
                format!("https://www.v2ex.com/feed/{t}.xml")
            };
            let (title, site, arts) =
                fetch_social_rss_xml(state, feed_id, &url, "v2ex", &target.handle_label(), None)
                    .await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site,
                articles: arts,
                fetch_mode: "v2ex_rss",
                notice: None,
            })
        }
        SocialTarget::Substack { host } => {
            let url = format!("https://{host}/feed");
            let (title, site, arts) =
                fetch_social_rss_xml(state, feed_id, &url, "substack", host, None).await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site.or_else(|| Some(format!("https://{host}"))),
                articles: arts,
                fetch_mode: "substack_rss",
                notice: None,
            })
        }
        SocialTarget::XiaohongshuUser { id } => {
            let url = expand_rsshub_url(state, &format!("xiaohongshu/user/{id}/notes"));
            let (title, site, arts) =
                fetch_social_rss_xml(state, feed_id, &url, "xiaohongshu", &target.handle_label(), None)
                    .await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site.or_else(|| Some(format!("https://www.xiaohongshu.com/user/profile/{id}"))),
                articles: arts,
                fetch_mode: "rsshub",
                notice: Some("小红书博主订阅通过 RSSHub 安全代理更新，零主号封号风险；单篇笔记也可直接粘贴链接进 Sip 精读。".to_string()),
            })
        }
        SocialTarget::ThreadsUser { handle } => {
            let h = handle.trim_start_matches('@');
            let url = expand_rsshub_url(state, &format!("threads/{h}"));
            let (title, site, arts) =
                fetch_social_rss_xml(state, feed_id, &url, "threads", &format!("@{h}"), None)
                    .await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site.or_else(|| Some(format!("https://www.threads.net/@{h}"))),
                articles: arts,
                fetch_mode: "rsshub",
                notice: None,
            })
        }
        SocialTarget::BilibiliUser { uid } => {
            let url = expand_rsshub_url(state, &format!("bilibili/user/dynamic/{uid}"));
            let (title, site, arts) =
                fetch_social_rss_xml(state, feed_id, &url, "bilibili", &format!("B站:{uid}"), None)
                    .await?;
            Ok(SocialFetchOutcome {
                title,
                avatar: None,
                site_url: site.or_else(|| Some(format!("https://space.bilibili.com/{uid}"))),
                articles: arts,
                fetch_mode: "rsshub",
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
    let clean_in = normalize_pasted_url(input);
    let Some(target) = resolve_social_target(&clean_in) else {
        if is_single_post_url(&clean_in) {
            let clipped = clip_single_url(state, &clean_in).await?;
            let article_val = clipped.get("article").cloned().unwrap_or(Value::Null);
            let platform = clipped.get("platform").and_then(Value::as_str).unwrap_or("rsshub");
            let author_name = clipped
                .get("authorName")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .or_else(|| article_val.get("sourceName").and_then(Value::as_str))
                .unwrap_or("单篇精读")
                .to_string();
            let feed_url = clipped
                .get("authorFeedUrl")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(&clean_in)
                .to_string();
            let avatar = article_val
                .get("socialMetaJson")
                .and_then(Value::as_str)
                .and_then(|s| serde_json::from_str::<Value>(s).ok())
                .and_then(|m| m.get("avatar").and_then(Value::as_str).map(String::from));
            let title = custom_title
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .unwrap_or(author_name);
            return Ok(json!({
                "feedUrl": feed_url,
                "title": title,
                "platform": platform,
                "handle": article_val
                    .get("socialMetaJson")
                    .and_then(Value::as_str)
                    .and_then(|s| serde_json::from_str::<Value>(s).ok())
                    .and_then(|m| m.get("handle").and_then(Value::as_str).map(String::from))
                    .unwrap_or_else(|| domain_from_url(&clean_in)),
                "avatar": avatar,
                "siteUrl": clean_in,
                "fetchMode": "single_post",
                "notice": Value::Null,
                "articles": [article_val],
            }));
        }
        return Err(anyhow!("无法识别的动态链接或路由：{input}"));
    };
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
            if updated.title.trim().is_empty()
                || (updated.title.trim().starts_with('@') && !outcome.title.trim().starts_with('@'))
            {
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
        ("jike", "瓦恁", "jike:82D23B32", "https://web.okjike.com/u/82D23B32-CF36-4C59-AD6F-D05E3552CBF3", "即刻 CEO，产品设计、创业复盘与 AI 工具观察。", "产品与思考"),
        ("jike", "歸藏", "jike:0ae2afa7", "https://web.okjike.com/u/0ae2afa7-9b10-4b3a-ab7e-15fbf847038d", "AI、大模型、独立开发与产品设计一线观察。", "AI 前沿"),
        ("jike", "李继刚", "jike:752D3103", "https://web.okjike.com/u/752D3103-1107-43A0-BA49-20EC29D09E36", "提示词架构师、深度思考与知识工具写作。", "思维与创作"),
        ("zhihu", "张佳玮", "zhihu:zhang-jia-wei", "https://www.zhihu.com/people/zhang-jia-wei", "随笔、文化、历史与体育长文写作者。", "人文与长文"),
        ("zhihu", "李开复", "zhihu:kaifulee", "https://www.zhihu.com/people/kaifulee", "AI 产业、技术趋势与创业思考（知乎精选）。", "AI 与科技"),
        ("reddit", "r/LocalLLaMA", "r/LocalLLaMA", "https://www.reddit.com/r/LocalLLaMA", "开源大模型、本地推理与量化实战社区（免登录直连）。", "AI 开源"),
        ("reddit", "r/ClaudeAI", "r/ClaudeAI", "https://www.reddit.com/r/ClaudeAI", "Claude Code、工作流与工程提示词实践交流（免登录直连）。", "AI 工程"),
        ("reddit", "r/SideProject", "r/SideProject", "https://www.reddit.com/r/SideProject", "全球独立开发者产品冷启动与收入复盘（免登录直连）。", "独立开发"),
        ("github", "Claude Code Releases", "anthropics/claude-code", "https://github.com/anthropics/claude-code", "Anthropic 官方终端 AI 编码助手发版更新（免登录 Atom）。", "开源发版"),
        ("github", "DeepSeek V3", "deepseek-ai/DeepSeek-V3", "https://github.com/deepseek-ai/DeepSeek-V3", "DeepSeek 模型开源仓库动态与版本发布。", "开源发版"),
        ("github", "simonw/llm", "simonw/llm", "https://github.com/simonw/llm", "Simon Willison 维护的命令行大模型工具箱更新。", "开源工具"),
        ("hn", "Hacker News 热门", "HN Front Page", "https://news.ycombinator.com/", "硅谷一线开发者实时热议技术与创业文章（免登录直连）。", "科技资讯"),
        ("hn", "Show HN 创造者", "Show HN", "https://news.ycombinator.com/show", "每日独立开发者亲手发布的最新作品与开源项目。", "独立开发"),
        ("mastodon", "Simon Willison (Fediverse)", "@simon@fedi.simonwillison.net", "https://fedi.simonwillison.net/@simon", "开放协议 Fediverse 动态全文直连（免登录）。", "独立开发"),
        ("substack", "One Useful Thing", "oneusefulthing.substack.com", "https://www.oneusefulthing.org/", "Ethan Mollick 的 AI 实证观察长文专栏。", "AI 深度"),
        ("v2ex", "V2EX 创造者", "v2ex/create", "https://www.v2ex.com/go/create", "中文开发者创意分享、独立产品上线与反馈节点（免登录）。", "独立开发"),
        ("v2ex", "V2EX 酷工作/分享", "v2ex/share", "https://www.v2ex.com/go/share", "中文工程师效率工具与踩坑经验分享。", "效率与工具"),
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

fn known_readwise_x_profile(handle_low: &str) -> Option<(&'static str, &'static str)> {
    Some(match handle_low {
        "sahilbloom" => ("Sahil Bloom", "Curiosity Chronicle 主理人，商业洞察、心智模型与长期复利方法论。"),
        "dickiebush" => ("Dickie Bush", "Ship 30 for 30 联合创始人，数字写作与个人成长长推。"),
        "justinsaas" => ("Justin Welsh", "Solo 创业者导师，一人公司架构与内容变现体系。"),
        "shaneaparrish" | "farnamstreet" => ("Shane Parrish (Farnam Street)", "清晰思考、心智模型与长期决策阅读札记。"),
        "iammarkmanson" | "markmanson" => ("Mark Manson", "《The Subtle Art of Not Giving a F*ck》作者，反直觉自我成长观察。"),
        "_alexbrogan" | "alexbrogan" => ("Alex Brogan", "Faster Than Normal 作者，心理偏误、决策模型与人物传记笔记。"),
        "david_perell" => ("David Perell", "Write of Passage 创始人，写作思考、阅读札记与文化观察。"),
        "dotey" => ("宝玉", "高质量中文 AI 译介、大模型论文与工程实践长推。"),
        "alexandbooks_" => ("Alex & Books", "书评与精读博主，经典非虚构书籍核心笔记整理。"),
        "matt_gray_" => ("Matt Gray", "Founder OS 创始人，创始人系统化运营与增长手册。"),
        "shreyas" => ("Shreyas Doshi", "前 Stripe/Twitter 产品负责人，硅谷经典产品思维框架与组织洞察。"),
        "aliabdaal" => ("Ali Abdaal", "《Feel-Good Productivity》作者，高效学习、生产力与创作体系。"),
        "gregisenberg" => ("Greg Isenberg", "AI 时代社区驱动型 SaaS 与独立创业点子拆解。"),
        "systemsunday" => ("Ben Meer", "System Sunday 作者，生活操作系统与习惯养成清单。"),
        "nicolascole77" => ("Nicolas Cole", "《The Art and Business of Online Writing》作者，数字写作框架。"),
        "codie_sanchez" => ("Codie Sanchez", "逆向思维商业并购与现金流生意观察。"),
        "brianferoldi" => ("Brian Feroldi", "公司基本面、护城河与长期投资可视化拆解。"),
        "fortelabs" => ("Tiago Forte", "《打造第二大脑》作者，PARA 笔记法与个人知识管理。"),
        "culturaltutor" => ("The Cultural Tutor", "历史、建筑、艺术与古典文化深度图文长推。"),
        "george__mack" => ("George Mack", "高密度认知框架、高执行力（High Agency）与商业启发。"),
        "svpino" => ("Santiago", "一线机器学习工程师，实用 AI / ML 工程教程与避坑。"),
        "emollick" => ("Ethan Mollick", "沃顿教授，《Co-Intelligence》作者，真实场景 AI 评测。"),
        "op7418" => ("歸藏 (Guizang)", "AI 设计工具、视觉生成与前沿产品实测长推。"),
        "trungtphan" => ("Trung Phan", "商业史、科技巨擘趣闻与跨行业深度长推。"),
        "naval" => ("Naval Ravikant", "AngelList 联合创始人，财富杠杆、判断力与理性思考。"),
        "julian" => ("Julian Shapiro", "创业写作与消费级增长手册作者。"),
        "visakanv" => ("Visakan Veerasamy", "互联网沉思者，社交连接、自我剖析与长期写作笔记。"),
        "thedankoe" => ("Dan Koe", "一人企业、深度聚焦与当代创作者经济思考。"),
        "rowancheung" => ("Rowan Cheung", "The Rundown AI 创始人，每日全球 AI 动态汇总。"),
        "balajis" => ("Balaji Srinivasan", "《网络国家》作者，科技演化、密码学与地缘趋势。"),
        "wes_kao" => ("Wes Kao", "Maven 联合创始人，高质量表达、管理沟通与课程设计。"),
        "paulg" => ("Paul Graham", "Y Combinator 联合创始人，创业与独立思考随笔。"),
        "jamesclear" => ("James Clear", "《原子习惯》作者，习惯养成与微习惯行为设计。"),
        "alexhormozi" => ("Alex Hormozi", "《$100M Offers》作者，商业定价与增长实战。"),
        "ryanholiday" => ("Ryan Holiday", "当代斯多葛哲学作家，日常反思与历史人物笔记。"),
        "tferriss" => ("Tim Ferriss", "《每周工作4小时》作者，世界级跨界人物访谈精选。"),
        "levelsio" => ("Pieter Levels", "独立开发者代表，公开透明分享 AI 产品与营收增长。"),
        "karpathy" => ("Andrej Karpathy", "Eureka Labs 创始人，大模型第一性原理科普与代码实践。"),
        "adammgrant" => ("Adam Grant", "沃顿组织心理学教授，《Think Again》作者。"),
        "founderspodcast" => ("Founders Podcast", "David Senra 精读数百本创业家与历史巨擘传记摘要。"),
        "robertgreene" => ("Robert Greene", "《权力的48条法则》等畅销书作者，人性与战略洞察。"),
        "vista8" => ("向阳乔木", "AI 产品深度实测、独立开发与创作方法论。"),
        _ => return None,
    })
}

fn normalize_readwise_x_handle(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches('@');
    let low = trimmed.to_ascii_lowercase();
    match low.as_str() {
        "" | "orangebook_" | "raaveee1" => None,
        "shaneaparrish" => Some("farnamstreet".to_string()),
        "iammarkmanson" => Some("MarkManson".to_string()),
        "_alexbrogan" => Some("alexbrogan".to_string()),
        _ => Some(trimmed.to_string()),
    }
}

fn format_readwise_saves(saves: u64) -> String {
    if saves >= 10_000 {
        format!("{:.1}万 次 Readwise 收藏", saves as f64 / 10_000.0)
    } else {
        format!("{saves} 次 Readwise 收藏")
    }
}

pub(crate) fn parse_readwise_leaderboard_html(html: &str, mode: &str) -> Vec<SocialSearchPerson> {
    static ENTRY_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(
            r#"(?is)<li[^>]*>\s*<a[^>]+href=["']https?://(?:twitter|x)\.com/@?([A-Za-z0-9_]{1,25})["'][^>]*>[^<]*</a>\s*\((\d+)\s*saves?\)"#,
        )
        .unwrap()
    });
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let kind_label = if mode == "tweets" { "单推榜" } else { "长推榜" };
    for cap in ENTRY_RE.captures_iter(html) {
        let Some(handle_m) = cap.get(1) else { continue };
        let Some(saves_m) = cap.get(2) else { continue };
        let Some(handle) = normalize_readwise_x_handle(handle_m.as_str()) else {
            continue;
        };
        let low = handle.to_ascii_lowercase();
        if !seen.insert(low.clone()) {
            continue;
        }
        let saves: u64 = saves_m.as_str().parse().unwrap_or(0);
        let rank = out.len() + 1;
        let known = known_readwise_x_profile(&low);
        let name = known.map(|(n, _)| n.to_string()).unwrap_or_else(|| format!("@{handle}"));
        let bio = known
            .map(|(_, b)| b.to_string())
            .unwrap_or_else(|| format!("Readwise 全球高被引 X {kind_label} 第 {rank} 位"));
        out.push(SocialSearchPerson {
            id: format!("readwise:{mode}:{handle}"),
            platform: "x".to_string(),
            name,
            handle: format!("@{handle}"),
            bio,
            avatar: None,
            followers: Some(format_readwise_saves(saves)),
            input_url: format!("https://x.com/{handle}"),
            category: format!("Readwise #{rank} · {kind_label}"),
            curated: true,
            subscribed: false,
        });
        if out.len() >= 250 {
            break;
        }
    }
    out
}

fn bundled_readwise_leaderboard(mode: &str) -> Vec<SocialSearchPerson> {
    let entries: &[(&str, u64)] = if mode == "tweets" {
        &[
            ("navalismhq", 16556), ("sahilbloom", 15904), ("dickiebush", 14456),
            ("naval", 13740), ("alexhormozi", 13376), ("jamesclear", 11892), ("david_perell", 11729),
            ("fortelabs", 11500), ("farnamstreet", 10866), ("elonmusk", 10293),
            ("paulg", 9749), ("kapilguptamd", 9568), ("ryanholiday", 9196), ("dotey", 8613),
            ("thedankoe", 8552), ("drgurner", 8407), ("gregisenberg", 7929), ("rainmaker1973", 7800),
            ("justinsaas", 7438), ("MarkManson", 7089), ("emollick", 6802), ("shreyas", 6786),
            ("tferriss", 6476), ("adammgrant", 5703), ("levelsio", 5203), ("karpathy", 5018),
            ("balajis", 4910), ("founderspodcast", 4877), ("robertgreene", 4841),
        ]
    } else {
        &[
            ("sahilbloom", 23449), ("dickiebush", 14722), ("justinsaas", 8686), ("david_perell", 7843),
            ("dotey", 7134), ("alexandbooks_", 6906), ("matt_gray_", 6629), ("shreyas", 6506),
            ("aliabdaal", 6466), ("alexbrogan", 6065), ("gregisenberg", 6013), ("systemsunday", 5718),
            ("theholisticpsyc", 5642), ("nicolascole77", 5571), ("blakeaburge", 5527), ("codie_sanchez", 5352),
            ("brianferoldi", 5241), ("fortelabs", 4814), ("heyeaslo", 4778), ("culturaltutor", 4691),
            ("fitfounder", 4645), ("prathkum", 4594), ("george__mack", 4519), ("sweatystartup", 4469),
            ("svpino", 4269), ("emollick", 4252), ("op7418", 4167), ("alexgarcia_atx", 4139),
            ("aaditsh", 4026), ("makadiaharsh", 4003), ("trungtphan", 3724), ("naval", 3591),
            ("julian", 3547), ("visakanv", 3390), ("thedankoe", 3300), ("rowancheung", 3200),
            ("balajis", 3100), ("wes_kao", 3000),
        ]
    };
    let kind_label = if mode == "tweets" { "单推榜" } else { "长推榜" };
    let mut out = Vec::new();
    for (raw_handle, saves) in entries {
        let Some(handle) = normalize_readwise_x_handle(raw_handle) else {
            continue;
        };
        let rank = out.len() + 1;
        let known = known_readwise_x_profile(&handle.to_ascii_lowercase());
        let name = known.map(|(n, _)| n.to_string()).unwrap_or_else(|| format!("@{handle}"));
        let bio = known
            .map(|(_, b)| b.to_string())
            .unwrap_or_else(|| format!("Readwise 全球高被引 X {kind_label} 第 {rank} 位"));
        out.push(SocialSearchPerson {
            id: format!("readwise:{mode}:{handle}"),
            platform: "x".to_string(),
            name,
            handle: format!("@{handle}"),
            bio,
            avatar: None,
            followers: Some(format_readwise_saves(*saves)),
            input_url: format!("https://x.com/{handle}"),
            category: format!("Readwise #{rank} · {kind_label}"),
            curated: true,
            subscribed: false,
        });
    }
    out
}

pub async fn list_readwise_leaderboard(
    state: &SipState,
    mode: &str,
    query: &str,
    limit: usize,
    refresh: bool,
) -> Result<Value> {
    static CACHE: Lazy<std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, Vec<SocialSearchPerson>)>>> =
        Lazy::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

    let norm_mode = if mode.eq_ignore_ascii_case("tweets") { "tweets" } else { "threads" };
    let source_url = if norm_mode == "tweets" {
        "https://readwise.io/twitter_leaderboard"
    } else {
        "https://readwise.io/twitter_leaderboard?threads"
    };

    let cached_valid = if !refresh {
        CACHE
            .lock()
            .ok()
            .and_then(|map| map.get(norm_mode).cloned())
            .filter(|(ts, list)| !list.is_empty() && ts.elapsed().as_secs() < 6 * 3600)
            .map(|(_, list)| list)
    } else {
        None
    };

    let mut catalog = if let Some(hit) = cached_valid {
        hit
    } else {
        let fetched = match state
            .http
            .get(source_url)
            .header("User-Agent", DESKTOP_UA)
            .timeout(std::time::Duration::from_secs(7))
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                let html = resp.text().await.unwrap_or_default();
                parse_readwise_leaderboard_html(&html, norm_mode)
            }
            _ => Vec::new(),
        };
        let resolved = if fetched.is_empty() {
            bundled_readwise_leaderboard(norm_mode)
        } else {
            fetched
        };
        if let Ok(mut map) = CACHE.lock() {
            map.insert(norm_mode.to_string(), (std::time::Instant::now(), resolved.clone()));
        }
        resolved
    };

    let subscribed_urls: std::collections::HashSet<String> = state
        .rss_db
        .lock()
        .list_personal_feeds()
        .unwrap_or_default()
        .into_iter()
        .map(|f| f.url.trim().trim_end_matches('/').to_ascii_lowercase())
        .collect();

    for p in &mut catalog {
        p.subscribed = subscribed_urls.contains(&p.input_url.to_ascii_lowercase());
    }

    let catalog_total = catalog.len();
    let q_low = query.trim().to_lowercase();
    if !q_low.is_empty() {
        let terms: Vec<&str> = q_low.split_whitespace().collect();
        catalog.retain(|p| {
            let hay = format!("{} {} {} {}", p.name, p.handle, p.bio, p.category).to_lowercase();
            terms.iter().all(|t| hay.contains(t))
        });
    }

    let total = catalog.len();
    catalog.truncate(limit.clamp(1, 250));
    Ok(json!({
        "items": catalog,
        "total": total,
        "catalogTotal": catalog_total,
        "mode": norm_mode,
        "sourceUrl": source_url,
    }))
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

async fn search_x_live(state: &SipState, query: &str) -> (Vec<SocialSearchPerson>, bool) {
    let mut out: Vec<SocialSearchPerson> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let has_cookie = crate::x_client::has_x_cookie_configured(state);
    let api_key = get_secret(state, KEY_TWITTERAPI_KEY);
    let available = has_cookie || api_key.is_some();

    if has_cookie {
        if let Ok(users) = crate::x_client::search_x_users_via_cookie(state, query).await {
            for u in users {
                let low = u.screen_name.to_ascii_lowercase();
                if !seen.insert(low) {
                    continue;
                }
                let followers = u.followers.map(|n| {
                    if n >= 10_000 {
                        format!("{:.1}万 关注", n as f64 / 10_000.0)
                    } else {
                        format!("{n} 关注")
                    }
                });
                out.push(SocialSearchPerson {
                    id: format!("x:{}", u.screen_name),
                    platform: "x".to_string(),
                    name: u.name,
                    handle: format!("@{}", u.screen_name),
                    bio: u.bio,
                    avatar: u.avatar.map(|s| proxy_if_needed(state, &s)),
                    followers,
                    input_url: format!("https://x.com/{}", u.screen_name),
                    category: if u.verified {
                        "X 认证".to_string()
                    } else {
                        "X 搜索".to_string()
                    },
                    curated: false,
                    subscribed: false,
                });
            }
        }
    }

    if out.len() < 6 {
        if let Some(key) = api_key {
            let url = format!(
                "https://api.twitterapi.io/twitter/user/search?query={}",
                urlencoding::encode(query)
            );
            if let Ok(resp) = state.http.get(&url).header("X-API-Key", key).send().await {
                if resp.status().is_success() {
                    if let Ok(v) = resp.json::<Value>().await {
                        let users = v
                            .get("users")
                            .or_else(|| v.pointer("/data/users"))
                            .and_then(Value::as_array)
                            .cloned()
                            .unwrap_or_default();
                        for u in users.into_iter().take(8) {
                            let Some(uname) = u.get("userName").or_else(|| u.get("screen_name")).and_then(Value::as_str) else {
                                continue;
                            };
                            if !seen.insert(uname.to_ascii_lowercase()) {
                                continue;
                            }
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
                            out.push(SocialSearchPerson {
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
                            });
                        }
                    }
                }
            }
        }
    }

    (out, available)
}

pub(crate) fn bluesky_actor_matches_query(query: &str, name: &str, handle: &str, bio: &str) -> bool {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return true;
    }
    let has_cjk = trimmed.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c));
    if !has_cjk || trimmed.chars().count() < 2 {
        return true;
    }
    let hay = format!("{name} {handle} {bio}").to_lowercase();
    let q_low = trimmed.to_lowercase();
    let terms: Vec<&str> = q_low.split_whitespace().collect();
    if terms.len() > 1 {
        terms.iter().all(|t| hay.contains(t))
    } else {
        hay.contains(&q_low)
    }
}

async fn search_bluesky_live(state: &SipState, query: &str) -> Vec<SocialSearchPerson> {
    let url = format!(
        "https://public.api.bsky.app/xrpc/app.bsky.actor.searchActors?q={}&limit=8",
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
            if !bluesky_actor_matches_query(query, name, handle, &bio) {
                return None;
            }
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

    // 2. Concurrent live search across X (Cookie typeahead / twitterapi.io), Weibo, and Bluesky
    let (wb_hits, (x_hits, x_live_available), bsky_hits) = tokio::join!(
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
                (Vec::new(), true)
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

    for mut p in x_hits.into_iter().chain(wb_hits).chain(bsky_hits) {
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
    Ok(json!({ "results": results, "curatedOnly": false, "xLiveAvailable": x_live_available }))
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
        "bluesky" => {
            let (name, _, _, arts) = fetch_bluesky_user(state, "test:bsky", "simonwillison.net").await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("Bluesky 免登录直连成功（已读取「{name}」最新 {} 条）", arts.len()),
            }))
        }
        "jike" => {
            if let Some(raw) = get_secret(state, KEY_JIKE_COOKIE) {
                let mut auth = parse_jike_auth(&raw);
                if auth.access_token.is_some() {
                    let mut profile_res = fetch_jike_api_profile(state, &auth, None).await;
                    if profile_res == Err(401) {
                        if let Some(rt) = auth.refresh_token.as_deref() {
                            if let Some((new_tok, new_rt)) =
                                refresh_jike_token(state, rt, auth.device_id.as_deref()).await
                            {
                                auth.access_token = Some(new_tok);
                                auth.refresh_token = new_rt;
                                profile_res = fetch_jike_api_profile(state, &auth, None).await;
                            }
                        }
                    }
                    match profile_res {
                        Ok(my_user) => {
                            let my_name = my_user
                                .get("screenName")
                                .or_else(|| my_user.get("nickname"))
                                .and_then(Value::as_str)
                                .filter(|s| !s.is_empty())
                                .unwrap_or("已登录");
                            let (name, _, _, arts) = fetch_jike_user(
                                state,
                                "test:jike",
                                "82D23B32-CF36-4C59-AD6F-D05E3552CBF3",
                            )
                            .await?;
                            return Ok(json!({
                                "ok": true,
                                "ms": started.elapsed().as_millis() as i64,
                                "message": format!("即刻登录态有效（{my_name}），已读取「{name}」最新 {} 条", arts.len()),
                            }));
                        }
                        Err(401) => {
                            return Err(anyhow!("即刻登录态已失效，请点击「重新登录」扫码刷新凭证"));
                        }
                        Err(code) => {
                            return Err(anyhow!("即刻登录校验失败（HTTP {code}），请稍后重试或重新登录"));
                        }
                    }
                }
            }
            let (name, _, _, arts) = fetch_jike_user(state, "test:jike", "82D23B32-CF36-4C59-AD6F-D05E3552CBF3").await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("即刻公开主页直连成功（已读取「{name}」最新 {} 条）", arts.len()),
            }))
        }
        "zhihu" => {
            let api = "https://www.zhihu.com/api/v4/members/zhang-jia-wei/answers?include=data[*].question,content,voteup_count,comment_count&limit=5&sort_by=created";
            let (name, _, _, arts) = fetch_zhihu_items(
                state,
                "test:zhihu",
                api,
                "zhihu/people/activities/zhang-jia-wei",
                "zhihu:zhang-jia-wei",
                "https://www.zhihu.com/people/zhang-jia-wei".to_string(),
                "知乎".to_string(),
            )
            .await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("知乎直连成功（已读取「{name}」最新 {} 条）", arts.len()),
            }))
        }
        "xiaohongshu" => {
            let Some(cookie) = get_secret(state, KEY_XHS_COOKIE) else {
                return Err(anyhow!("尚未登录小红书，请点击「登录小红书」扫码授权"));
            };
            let resp = state
                .http
                .get("https://www.xiaohongshu.com/explore")
                .header("User-Agent", DESKTOP_UA)
                .header("Cookie", &cookie)
                .header("Referer", "https://www.xiaohongshu.com/")
                .send()
                .await
                .map_err(|e| anyhow!("小红书连接失败：{e}"))?;
            let status = resp.status().as_u16();
            let final_url = resp.url().to_string();
            let body = resp.text().await.unwrap_or_default();
            if status == 401 || status == 403 || final_url.contains("/404") || body.contains("error_code=300031") {
                return Err(anyhow!("小红书 Cookie 已失效（HTTP {status}），请重新扫码登录小红书"));
            }
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": "小红书 Cookie 已连接，可直接粘贴单篇笔记直读",
            }))
        }
        "reddit" => {
            let (_, _, arts) = fetch_social_rss_xml(
                state,
                "test:reddit",
                "https://www.reddit.com/r/LocalLLaMA/.rss?limit=5",
                "reddit",
                "r/LocalLLaMA",
                None,
            )
            .await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("Reddit 免登录直连成功（r/LocalLLaMA {} 条）", arts.len()),
            }))
        }
        "github" => {
            let (_, _, arts) = fetch_social_rss_xml(
                state,
                "test:github",
                "https://github.com/anthropics/claude-code/releases.atom",
                "github",
                "anthropics/claude-code",
                None,
            )
            .await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("GitHub Atom 直连成功（{} 条发布记录）", arts.len()),
            }))
        }
        "hn" => {
            let (name, _, _, arts) = fetch_hackernews(state, "test:hn", "frontpage").await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("Hacker News 直连成功（{name} {} 条）", arts.len()),
            }))
        }
        "v2ex" => {
            let (title, _, arts) = fetch_social_rss_xml(
                state,
                "test:v2ex",
                "https://www.v2ex.com/feed/create.xml",
                "v2ex",
                "v2ex/create",
                None,
            )
            .await?;
            Ok(json!({
                "ok": true,
                "ms": started.elapsed().as_millis() as i64,
                "message": format!("V2EX 免登录直连成功（{title} {} 条）", arts.len()),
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

pub(crate) fn normalize_pasted_url(raw: &str) -> String {
    static SHARE_URL_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"https?://[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%\u{FF1F}\u{FF06}]+").unwrap()
    });
    let s = raw.trim();
    let extracted = SHARE_URL_RE
        .find(s)
        .map(|m| m.as_str())
        .unwrap_or(s)
        .trim_end_matches(|c: char| matches!(c, '，' | '。' | '！' | ',' | '.' | ')' | ']' | '》'));
    extracted.replace('？', "?").replace('＆', "&")
}

fn is_single_post_url(url: &str) -> bool {
    let low = url.to_ascii_lowercase();
    low.contains("xiaohongshu.com/explore/")
        || low.contains("xiaohongshu.com/discovery/item/")
        || low.contains("xhslink.com/")
        || (low.contains("zhihu.com/question/") && low.contains("/answer/"))
        || low.contains("zhuanlan.zhihu.com/p/")
        || ((low.contains("x.com/") || low.contains("twitter.com/")) && low.contains("/status/"))
        || (low.contains("reddit.com/r/") && low.contains("/comments/"))
        || low.contains("news.ycombinator.com/item?id=")
        || low.contains("v2ex.com/t/")
        || (low.contains("bsky.app/profile/") && low.contains("/post/"))
        || low.contains("okjike.com/originalpost")
        || low.contains("m.weibo.cn/detail/")
        || low.contains("m.weibo.cn/status/")
}

#[derive(Debug, Default)]
pub(crate) struct XhsNoteParsed {
    pub title: String,
    pub desc: String,
    pub author_name: String,
    pub author_id: String,
    pub avatar: Option<String>,
    pub images: Vec<String>,
    pub video: Option<SocialVideoMeta>,
    pub likes: i64,
    pub comments: i64,
}

fn xhs_str_count(v: Option<&Value>) -> i64 {
    let Some(val) = v else { return 0 };
    if let Some(n) = val.as_i64() {
        return n;
    }
    if let Some(s) = val.as_str() {
        let clean = s.trim();
        if let Some(w) = clean.strip_suffix('万') {
            if let Ok(f) = w.parse::<f64>() {
                return (f * 10_000.0) as i64;
            }
        }
        return clean.parse::<i64>().unwrap_or(0);
    }
    0
}

fn xhs_upgrade_url(raw: &str) -> String {
    let s = raw.trim().replace("\\u002F", "/").replace("\\u0026", "&");
    if s.starts_with("//") {
        format!("https:{s}")
    } else if let Some(rest) = s.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        s
    }
}

pub(crate) fn parse_xiaohongshu_note_html(html: &str) -> Option<XhsNoteParsed> {
    static INIT_STATE_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"(?is)window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*</script>").unwrap()
    });
    let raw_state = INIT_STATE_RE.captures(html)?.get(1)?.as_str();
    let json_ready = raw_state
        .replace(":undefined", ":null")
        .replace(",undefined", ",null")
        .replace("[undefined", "[null");
    let root: Value = serde_json::from_str(&json_ready).ok()?;

    let mut note_val: Option<&Value> = None;
    if let Some(map) = root.pointer("/note/noteDetailMap").and_then(Value::as_object) {
        for entry in map.values() {
            if let Some(n) = entry.get("note") {
                if n.get("noteId").is_some() || n.get("title").is_some() || n.get("desc").is_some() || n.get("imageList").is_some() {
                    note_val = Some(n);
                    break;
                }
            }
        }
    }
    if note_val.is_none() {
        note_val = root.pointer("/noteData/data/noteData");
    }
    let note = note_val?;

    let title = note.get("title").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let desc = note.get("desc").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let user = note.get("user");
    let author_name = user
        .and_then(|u| u.get("nickname").or_else(|| u.get("nickName")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let author_id = user
        .and_then(|u| u.get("userId").or_else(|| u.get("userid")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let avatar = user
        .and_then(|u| u.get("avatar").or_else(|| u.get("images")))
        .and_then(Value::as_str)
        .map(|s| normalize_social_media_url(&xhs_upgrade_url(s)))
        .filter(|s| !s.is_empty());

    let mut images = Vec::new();
    let mut seen = std::collections::HashSet::new();
    if let Some(arr) = note.get("imageList").and_then(Value::as_array) {
        for item in arr {
            let mut candidate = item
                .get("urlDefault")
                .or_else(|| item.get("url"))
                .or_else(|| item.get("urlPre"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            if candidate.is_none() {
                if let Some(infos) = item.get("infoList").and_then(Value::as_array) {
                    candidate = infos
                        .iter()
                        .filter_map(|i| i.get("url").and_then(Value::as_str))
                        .map(str::trim)
                        .find(|s| !s.is_empty())
                        .map(str::to_string);
                }
            }
            if let Some(raw_img) = candidate {
                let norm = normalize_social_media_url(&xhs_upgrade_url(&raw_img));
                if !norm.is_empty() && seen.insert(norm.clone()) {
                    images.push(norm);
                }
            }
        }
    }

    let video_url = note
        .pointer("/video/media/stream/h264/0/masterUrl")
        .or_else(|| note.pointer("/video/media/stream/h265/0/masterUrl"))
        .and_then(Value::as_str)
        .map(xhs_upgrade_url)
        .filter(|s| !s.is_empty());
    let video = video_url.map(|u| SocialVideoMeta {
        url: u,
        poster: images.first().cloned(),
        duration_ms: note
            .pointer("/video/media/video/duration")
            .and_then(Value::as_i64)
            .map(|sec| if sec > 10_000 { sec } else { sec * 1000 }),
        is_gif: false,
    });

    if title.is_empty() && desc.is_empty() && images.is_empty() && video.is_none() {
        return None;
    }

    let likes = xhs_str_count(note.pointer("/interactInfo/likedCount"));
    let comments = xhs_str_count(note.pointer("/interactInfo/commentCount"));
    Some(XhsNoteParsed {
        title,
        desc,
        author_name,
        author_id,
        avatar,
        images,
        video,
        likes,
        comments,
    })
}

pub async fn clip_single_url(state: &SipState, raw_url: &str) -> Result<Value> {
    let url = normalize_pasted_url(raw_url);
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(anyhow!("仅支持 http/https 链接"));
    }
    let parsed = reqwest::Url::parse(&url).map_err(|e| anyhow!("无效链接：{e}"))?;
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();

    let (platform, label) = if host.contains("zhihu.com") {
        ("zhihu", "知乎")
    } else if host.contains("xiaohongshu.com") || host.contains("xhslink.com") {
        ("xiaohongshu", "小红书")
    } else if host.contains("reddit.com") {
        ("reddit", "Reddit")
    } else if host.contains("news.ycombinator.com") {
        ("hn", "Hacker News")
    } else if host.contains("github.com") {
        ("github", "GitHub")
    } else if host.contains("v2ex.com") {
        ("v2ex", "V2EX")
    } else if host.contains("x.com") || host.contains("twitter.com") {
        ("x", "X")
    } else if host.contains("weibo.") {
        ("weibo", "微博")
    } else if host.contains("okjike.com") {
        ("jike", "即刻")
    } else if host.contains("bsky.app") {
        ("bluesky", "Bluesky")
    } else {
        ("rsshub", "网页")
    };

    let mut req = state
        .http
        .get(&url)
        .header("User-Agent", DESKTOP_UA)
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8");
    if host.contains("zhihu.com") {
        if let Some(c) = get_secret(state, KEY_ZHIHU_COOKIE) {
            req = req.header("Cookie", c);
        }
        req = req.header("Referer", "https://www.zhihu.com/");
    } else if host.contains("xiaohongshu.com") || host.contains("xhslink.com") {
        if let Some(c) = get_secret(state, KEY_XHS_COOKIE) {
            req = req.header("Cookie", c);
        }
        req = req.header("Referer", "https://www.xiaohongshu.com/");
    } else if host.contains("weibo.") {
        if let Some(c) = get_secret(state, KEY_WEIBO_COOKIE) {
            req = req.header("Cookie", c);
        }
    } else if host.contains("okjike.com") {
        if let Some(c) = get_secret(state, KEY_JIKE_COOKIE) {
            let auth = parse_jike_auth(&c);
            if !auth.raw_cookie.is_empty() {
                req = req.header("Cookie", auth.raw_cookie);
            }
            if let Some(tok) = auth.access_token {
                req = req.header("x-jike-access-token", tok);
            }
        }
    }

    let resp = req.send().await.map_err(|e| anyhow!("抓取页面失败：{e}"))?;
    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    if status == 401 || status == 403 {
        if platform == "zhihu" {
            return Err(anyhow!("无法读取该知乎页面（HTTP {status}），请扫码登录知乎后重试。"));
        }
        if platform == "xiaohongshu" {
            return Err(anyhow!("需要扫码登录小红书才能读取该笔记（HTTP {status}），请点击登录小红书后重试。"));
        }
        return Err(anyhow!("{label} 返回 HTTP {status}，可在浏览器打开查看"));
    }
    let html = resp.text().await.unwrap_or_default();

    if platform == "xiaohongshu" {
        if let Some(note) = parse_xiaohongshu_note_html(&html) {
            let author_name = if !note.author_name.is_empty() {
                note.author_name.clone()
            } else {
                "小红书作者".to_string()
            };
            let title = if !note.title.is_empty() {
                note.title.clone()
            } else {
                note.desc.lines().next().unwrap_or("小红书笔记").chars().take(60).collect()
            };
            let body_text = if !note.title.is_empty() && !note.desc.is_empty() && !note.desc.starts_with(&note.title) {
                format!("{}\n\n{}", note.title, note.desc)
            } else if !note.desc.is_empty() {
                note.desc.clone()
            } else {
                title.clone()
            };
            let content_html = plain_social_text_to_html(&body_text);
            let now_ms = chrono::Utc::now().timestamp_millis();
            let author_feed_url = if !note.author_id.is_empty() {
                Some(format!("https://www.xiaohongshu.com/user/profile/{}", note.author_id))
            } else {
                None
            };
            let meta = SocialPostMeta {
                platform: "xiaohongshu".to_string(),
                author: author_name.clone(),
                handle: if !note.author_id.is_empty() {
                    format!("xhs:{}", note.author_id)
                } else {
                    "xiaohongshu.com".to_string()
                },
                avatar: note.avatar,
                images: note.images.clone(),
                video: note.video,
                quoted: None,
                link_card: None,
                links: vec![],
                repost_by: None,
                likes: note.likes,
                reposts: 0,
                replies: note.comments,
                is_repost: false,
            };
            let article = RssArticle {
                id: format!("clip:{}", sha256_short(&final_url)),
                source_id: format!("preview-clip:{}", sha256_short(&final_url)),
                source_name: format!("小红书 · {author_name}"),
                origin: "social".to_string(),
                title,
                title_zh: None,
                summary: body_text.chars().take(240).collect(),
                link: final_url.clone(),
                image: note.images.first().cloned(),
                audio_url: None,
                video_url: meta.video.as_ref().map(|v| v.url.clone()),
                published: Some(chrono::Utc::now().to_rfc3339()),
                published_ts: now_ms,
                content_html: Some(content_html),
                rewrite_title: None,
                rewrite_body: None,
                translation_md: None,
                is_read: false,
                is_bookmarked: false,
                has_rewrite: false,
                has_translation: false,
                local_path: None,
                labels: vec!["小红书".to_string()],
                doc_note: None,
                triage_status: String::new(),
                reading_minutes: ((body_text.chars().count() / 350).max(1)) as i32,
                highlight_count: 0,
                social_meta_json: serde_json::to_string(&meta).ok(),
            };
            return Ok(json!({
                "article": article,
                "platform": "xiaohongshu",
                "authorName": author_name,
                "authorFeedUrl": author_feed_url,
            }));
        }
        let has_xhs_cookie = get_secret(state, KEY_XHS_COOKIE).is_some();
        if final_url.contains("/404") || html.contains("error_code=300031") || html.contains("xhs_sec_server") || html.contains("小红书 - 你的生活兴趣社区") || html.contains("小红书 - 你访问的页面不见了") {
            if !has_xhs_cookie {
                return Err(anyhow!("需要扫码登录小红书才能读取该笔记（小红书限制未登录访问，请点击登录小红书后自动重试）。"));
            }
            return Err(anyhow!("小红书暂无法读取该笔记（可能是链接中的 xsec_token 已过期，或需要重新登录小红书刷新凭证）。"));
        }
    }

    static SCRIPT_STYLE_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?is)<(?:script|style|noscript)[^>]*>[\s\S]*?</(?:script|style|noscript)>").unwrap());
    static OG_TITLE_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<meta[^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]+content=["']([^"']+)["']"#).unwrap()
    });
    static HTML_TITLE_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)<title[^>]*>([^<]+)</title>"#).unwrap());
    static OG_DESC_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']+)["']"#).unwrap()
    });
    static OG_IMG_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']"#).unwrap()
    });
    static AUTHOR_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<meta[^>]+(?:name|property)=["']author["'][^>]+content=["']([^"']+)["']"#).unwrap()
    });

    let title = OG_TITLE_RE
        .captures(&html)
        .or_else(|| HTML_TITLE_RE.captures(&html))
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| final_url.clone());

    let desc = OG_DESC_RE
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .unwrap_or_default();

    let og_img = OG_IMG_RE
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| proxy_if_needed(state, m.as_str().trim()));

    let author_name = AUTHOR_RE
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| domain_from_url(&final_url));

    let mut imgs: Vec<String> = extract_all_images(&html)
        .into_iter()
        .take(6)
        .map(|u| proxy_if_needed(state, &u))
        .collect();
    if let Some(ref og) = og_img {
        if !og.is_empty() && !imgs.contains(og) {
            imgs.insert(0, og.clone());
        }
    }

    let cleaned_html = SCRIPT_STYLE_RE.replace_all(&html, "");
    let plain_body = strip_tags_keep_breaks(&cleaned_html);
    let body_text = if plain_body.chars().count() >= 40 {
        plain_body
    } else if !desc.is_empty() {
        format!("{title}\n\n{desc}")
    } else {
        title.clone()
    };
    let content_html = plain_social_text_to_html(&body_text);
    let now_ms = chrono::Utc::now().timestamp_millis();

    let meta = SocialPostMeta {
        platform: platform.to_string(),
        author: author_name.clone(),
        handle: domain_from_url(&final_url),
        avatar: None,
        images: imgs.clone(),
        video: None,
        quoted: None,
        link_card: None,
        links: vec![SocialLinkCard {
            url: final_url.clone(),
            title: title.clone(),
            description: desc.chars().take(140).collect(),
            thumb: og_img.clone(),
            domain: domain_from_url(&final_url),
        }],
        repost_by: None,
        likes: 0,
        reposts: 0,
        replies: 0,
        is_repost: false,
    };

    let author_feed_url: Option<String> = resolve_social_target(&final_url).map(|t| t.canonical_url());

    let article = RssArticle {
        id: format!("clip:{}", sha256_short(&final_url)),
        source_id: format!("preview-clip:{}", sha256_short(&final_url)),
        source_name: format!("{label} · {author_name}"),
        origin: "social".to_string(),
        title,
        title_zh: None,
        summary: if !desc.is_empty() {
            desc.chars().take(240).collect()
        } else {
            body_text.chars().take(240).collect()
        },
        link: final_url,
        image: og_img.or_else(|| imgs.first().cloned()),
        audio_url: None,
        video_url: None,
        published: Some(chrono::Utc::now().to_rfc3339()),
        published_ts: now_ms,
        content_html: Some(content_html),
        rewrite_title: None,
        rewrite_body: None,
        translation_md: None,
        is_read: false,
        is_bookmarked: false,
        has_rewrite: false,
        has_translation: false,
        local_path: None,
        labels: vec![label.to_string()],
        doc_note: None,
        triage_status: String::new(),
        reading_minutes: ((body_text.chars().count() / 350).max(1)) as i32,
        highlight_count: 0,
        social_meta_json: serde_json::to_string(&meta).ok(),
    };

    Ok(json!({
        "article": article,
        "authorFeedUrl": author_feed_url,
        "authorName": author_name,
        "platform": platform,
    }))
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
        assert_eq!(
            resolve_social_target("https://web.okjike.com/u/82D23B32-CF36-4C59-AD6F-D05E3552CBF3"),
            Some(SocialTarget::Jike { id: "82D23B32-CF36-4C59-AD6F-D05E3552CBF3".into() })
        );
        assert_eq!(
            resolve_social_target("https://m.okjike.com/users/5582722be4b0cd5b6292a58e").unwrap().platform(),
            "jike"
        );
        assert_eq!(
            resolve_social_target("https://www.zhihu.com/people/zhang-jia-wei"),
            Some(SocialTarget::ZhihuPeople { token: "zhang-jia-wei".into() })
        );
        assert_eq!(
            resolve_social_target("https://zhuanlan.zhihu.com/c_123456"),
            Some(SocialTarget::ZhihuColumn { id: "c_123456".into() })
        );
        assert_eq!(
            resolve_social_target("https://www.reddit.com/r/LocalLLaMA"),
            Some(SocialTarget::RedditSub { sub: "LocalLLaMA".into() })
        );
        assert_eq!(
            resolve_social_target("https://github.com/anthropics/claude-code"),
            Some(SocialTarget::GitHubRepo { owner: "anthropics".into(), repo: "claude-code".into() })
        );
        assert_eq!(
            resolve_social_target("https://news.ycombinator.com/show"),
            Some(SocialTarget::HackerNews { kind: "show".into() })
        );
        assert_eq!(
            resolve_social_target("https://www.v2ex.com/go/create"),
            Some(SocialTarget::V2ex { target: "create".into() })
        );
        assert_eq!(
            resolve_social_target("https://oneusefulthing.substack.com"),
            Some(SocialTarget::Substack { host: "oneusefulthing.substack.com".into() })
        );
        assert_eq!(
            resolve_social_target("https://www.xiaohongshu.com/user/profile/5f1234"),
            Some(SocialTarget::XiaohongshuUser { id: "5f1234".into() })
        );
        assert_eq!(
            resolve_social_target("https://www.threads.net/@zuck"),
            Some(SocialTarget::ThreadsUser { handle: "zuck".into() })
        );
        assert_eq!(
            resolve_social_target("https://space.bilibili.com/946974"),
            Some(SocialTarget::BilibiliUser { uid: "946974".into() })
        );
        assert_eq!(
            resolve_social_target("@simon@fedi.simonwillison.net").unwrap().platform(),
            "mastodon"
        );
    }

    #[test]
    fn curated_social_picks_cover_x_weibo_bluesky_and_jike() {
        let picks = social_picks();
        assert!(picks.iter().any(|p| p.platform == "x" && p.handle == "@vista8"));
        assert!(picks.iter().any(|p| p.platform == "weibo" && p.name == "雷军"));
        assert!(picks.iter().any(|p| p.platform == "bluesky"));
        assert!(picks.iter().any(|p| p.platform == "jike"));
        assert!(picks.iter().any(|p| p.platform == "zhihu"));
        assert!(picks.iter().any(|p| p.platform == "reddit"));
        assert!(picks.iter().any(|p| p.platform == "github"));
        assert!(picks.iter().any(|p| p.platform == "hn"));
    }

    #[test]
    fn bluesky_normalizes_cdn_images_and_extracts_all_four_embed_variants() {
        assert_eq!(
            normalize_bsky_img("https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:abc/bafkreixyz"),
            "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:abc/bafkreixyz@jpeg"
        );
        assert_eq!(
            normalize_bsky_img("https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:abc/bafkreixyz@png"),
            "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:abc/bafkreixyz@png"
        );

        // 1. images#view
        let (imgs, vid1, card, q) = extract_bsky_embed(&json!({
            "$type": "app.bsky.embed.images#view",
            "images": [{ "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:1/bafkrei111" }]
        }), 0);
        assert_eq!(imgs, vec!["https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:1/bafkrei111@jpeg"]);
        assert!(vid1.is_none());
        assert!(card.is_none());
        assert!(q.is_none());

        // 2. recordWithMedia#view (media images + quoted record)
        let (imgs2, _, _, q2) = extract_bsky_embed(&json!({
            "$type": "app.bsky.embed.recordWithMedia#view",
            "media": {
                "$type": "app.bsky.embed.images#view",
                "images": [{ "fullsize": "https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:2/bafkrei222" }]
            },
            "record": {
                "record": {
                    "$type": "app.bsky.embed.record#viewRecord",
                    "uri": "at://did:plc:orig/app.bsky.feed.post/3abc",
                    "author": { "handle": "orig.bsky.social", "displayName": "Original Author" },
                    "value": { "text": "Quoted Bluesky body" },
                    "embeds": []
                }
            }
        }), 0);
        assert_eq!(imgs2, vec!["https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:2/bafkrei222@jpeg"]);
        let quoted = q2.unwrap();
        assert_eq!(quoted.author, "Original Author");
        assert_eq!(quoted.url.as_deref(), Some("https://bsky.app/profile/orig.bsky.social/post/3abc"));

        // 3. external#view
        let (_, _, card3, _) = extract_bsky_embed(&json!({
            "$type": "app.bsky.embed.external#view",
            "external": {
                "uri": "https://simonwillison.net/2026/12/test/",
                "title": "Link Title",
                "description": "Summary here",
                "thumb": "https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:3/bafkrei333"
            }
        }), 0);
        let c3 = card3.unwrap();
        assert_eq!(c3.domain, "simonwillison.net");
        assert_eq!(c3.thumb.as_deref(), Some("https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:3/bafkrei333@jpeg"));

        // 4. video#view (thumbnail fallback + HLS playlist video)
        let (imgs4, vid4, _, _) = extract_bsky_embed(&json!({
            "$type": "app.bsky.embed.video#view",
            "thumbnail": "https://video.cdn.bsky.app/hls/did:plc:4/thumb.jpg"
        }), 0);
        assert!(vid4.is_none());
        assert_eq!(imgs4, vec!["https://video.cdn.bsky.app/hls/did:plc:4/thumb.jpg"]);

        let (imgs5, vid5, _, _) = extract_bsky_embed(&json!({
            "$type": "app.bsky.embed.video#view",
            "playlist": "https://video.bsky.app/watch/did:plc:4/playlist.m3u8",
            "thumbnail": "https://video.cdn.bsky.app/hls/did:plc:4/thumb.jpg"
        }), 0);
        assert!(imgs5.is_empty());
        let v5 = vid5.unwrap();
        assert_eq!(v5.url, "https://video.bsky.app/watch/did:plc:4/playlist.m3u8");
        assert_eq!(v5.poster.as_deref(), Some("https://video.cdn.bsky.app/hls/did:plc:4/thumb.jpg"));
    }

    #[test]
    fn parses_jike_next_data_and_keeps_quote_out_of_content_html() {
        let html = r#"<html><head></head><body><script id="__NEXT_DATA__" type="application/json">{
            "props": {
                "pageProps": {
                    "user": { "screenName": "瓦恁", "avatarImage": { "picUrl": "https://cdnv2.ruguoapp.com/av.jpg" } },
                    "posts": [{
                        "id": "post-j1",
                        "type": "REPOST",
                        "content": "很有启发的思考\n\n值得细读。",
                        "createdAt": "2026-12-13T10:00:00.000Z",
                        "pictures": [{ "picUrl": "https://cdnv2.ruguoapp.com/p1.jpg" }],
                        "target": { "id": "orig-1", "content": "Quoted Jike original body", "user": { "screenName": "原作者", "username": "orig" } },
                        "likeCount": 88
                    }]
                }
            }
        }</script></body></html>"#;
        let (name, av, arts) = parse_jike_next_data(|u| format!("/p?u={u}"), "social:jk", "u1", html).unwrap();
        assert_eq!(name, "瓦恁");
        assert_eq!(av.as_deref(), Some("/p?u=https://cdnv2.ruguoapp.com/av.jpg"));
        assert_eq!(arts.len(), 1);
        let body_html = arts[0].content_html.as_deref().unwrap();
        assert!(body_html.contains("<p>很有启发的思考</p>"));
        assert!(!body_html.contains("Quoted Jike original body"));
        assert_eq!(arts[0].image.as_deref(), Some("/p?u=https://cdnv2.ruguoapp.com/p1.jpg"));
        let meta: SocialPostMeta = serde_json::from_str(arts[0].social_meta_json.as_deref().unwrap()).unwrap();
        assert_eq!(meta.platform, "jike");
        assert_eq!(meta.quoted.unwrap().text, "Quoted Jike original body");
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
                "retweeted_status": { "idstr": "4999", "text_raw": "被转发的长原博正文不应该污染主正文", "user": { "screen_name": "原博主" } },
                "url_struct": [{ "short_url": "http://t.cn/A6x", "ori_url": "https://mi.com/su7", "url_title": "小米 SU7 介绍" }],
                "attitudes_count": 100
            }),
            json!({
                "idstr": "5002",
                "mblogid": "AbCd2",
                "created_at": "Sun Dec 13 18:00:00 +0800 2026",
                "text_raw": "最新一条微博动态 https://mi.com/video",
                "user": { "screen_name": "雷军", "avatar_hd": "https://tvax1.sinaimg.cn/a.jpg" },
                "pic_ids": ["p1"],
                "pic_infos": {
                    "p1": { "largest": { "url": "https://wx1.sinaimg.cn/large/p1.jpg" } }
                },
                "page_info": {
                    "object_type": "video",
                    "page_pic": { "url": "https://wx1.sinaimg.cn/large/vp.jpg" },
                    "media_info": { "mp4_720p_mp4": "https://f.video.weibocdn.com/test.mp4", "duration": 22 }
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
        assert_eq!(arts[0].video_url.as_deref(), Some("https://f.video.weibocdn.com/test.mp4"));
        assert!(arts[0].content_html.as_deref().unwrap().contains("<a href=\"https://mi.com/video\">"));
        assert_eq!(arts[1].id, "social:wb:5001");
        assert!(!arts[1].content_html.as_deref().unwrap().contains("被转发的长原博正文"));
        let meta1: SocialPostMeta = serde_json::from_str(arts[1].social_meta_json.as_deref().unwrap()).unwrap();
        assert_eq!(meta1.links[0].title, "小米 SU7 介绍");
    }

    #[test]
    fn parses_jike_auth_from_cookie_pairs_and_bare_token() {
        let full = parse_jike_auth(
            "x-jike-access-token=eyJhbGciOiJIUzI1NiJ9.abc; x-jike-refresh-token=rt_1234567890; x-jike-device-id=dev-42",
        );
        assert_eq!(full.access_token.as_deref(), Some("eyJhbGciOiJIUzI1NiJ9.abc"));
        assert_eq!(full.refresh_token.as_deref(), Some("rt_1234567890"));
        assert_eq!(full.device_id.as_deref(), Some("dev-42"));

        let bare = parse_jike_auth("eyJhbGciOiJIUzI1NiJ9.baretoken");
        assert_eq!(bare.access_token.as_deref(), Some("eyJhbGciOiJIUzI1NiJ9.baretoken"));
        assert_eq!(bare.raw_cookie, "x-jike-access-token=eyJhbGciOiJIUzI1NiJ9.baretoken");

        let empty = parse_jike_auth("   ");
        assert_eq!(empty.access_token, None);
        assert!(empty.raw_cookie.is_empty());
    }

    #[test]
    fn parses_jike_posts_from_api_payload() {
        let user = json!({
            "screenName": "瓦恁",
            "avatarImage": { "picUrl": "https://cdnv2.ruguoapp.com/av.jpg" }
        });
        let posts = vec![json!({
            "id": "api-post-1",
            "type": "ORIGINAL_POST",
            "content": "API 返回的即刻动态",
            "createdAt": "2026-12-14T08:00:00.000Z",
            "pictures": [{ "picUrl": "https://cdnv2.ruguoapp.com/pic1.jpg" }],
            "likeCount": 12,
            "repostCount": 3,
            "commentCount": 4
        })];
        let (name, av, arts) = parse_jike_posts(|u| format!("/p?u={u}"), "social:jk", "u1", &user, &posts);
        assert_eq!(name, "瓦恁");
        assert_eq!(av.as_deref(), Some("/p?u=https://cdnv2.ruguoapp.com/av.jpg"));
        assert_eq!(arts.len(), 1);
        assert_eq!(arts[0].id, "social:jike:api-post-1");
        assert_eq!(arts[0].image.as_deref(), Some("/p?u=https://cdnv2.ruguoapp.com/pic1.jpg"));
        let meta: SocialPostMeta = serde_json::from_str(arts[0].social_meta_json.as_deref().unwrap()).unwrap();
        assert_eq!(meta.likes, 12);
        assert_eq!(meta.reposts, 3);
        assert_eq!(meta.replies, 4);
    }

    #[test]
    fn bluesky_cjk_filter_rejects_partial_kanji_noise() {
        assert!(!bluesky_actor_matches_query("玉伯", "玉之けだま", "tama.bsky.social", "ゲーム"));
        assert!(!bluesky_actor_matches_query("玉伯", "咚伯木", "dong.bsky.social", "人生好可怕"));
        assert!(bluesky_actor_matches_query("玉伯", "玉伯", "yubo.bsky.social", ""));
        assert!(bluesky_actor_matches_query("玉伯", "Lifesinger", "yubo.bsky.social", "这里是玉伯"));
        assert!(bluesky_actor_matches_query("karpathy", "Andrej Karpathy", "karpathy.bsky.social", ""));
    }

    #[test]
    fn parses_readwise_leaderboard_html_entries() {
        let html = r#"
            <ol>
                <li><a href="https://twitter.com/@orangebook_">@orangebook_</a> (19077 saves)</li>
                <li><a href="https://twitter.com/@sahilbloom">@sahilbloom</a> (23449 saves)</li>
                <li><a href="https://twitter.com/@shaneaparrish">@shaneaparrish</a> (10866 saves)</li>
                <li><a href="https://x.com/dotey">@dotey</a> (7134 saves)</li>
                <li><a href="https://twitter.com/@somehandle">@somehandle</a> (1200 saves)</li>
            </ol>
        "#;
        let items = parse_readwise_leaderboard_html(html, "threads");
        assert_eq!(items.len(), 4);
        assert_eq!(items[0].handle, "@sahilbloom");
        assert_eq!(items[0].name, "Sahil Bloom");
        assert_eq!(items[0].input_url, "https://x.com/sahilbloom");
        assert_eq!(items[0].followers.as_deref(), Some("2.3万 次 Readwise 收藏"));
        assert_eq!(items[0].category, "Readwise #1 · 长推榜");
        assert_eq!(items[1].handle, "@farnamstreet");
        assert!(items[1].name.contains("Farnam Street"));
        assert_eq!(items[2].name, "宝玉");
        assert_eq!(items[2].followers.as_deref(), Some("7134 次 Readwise 收藏"));
        assert_eq!(items[3].name, "@somehandle");
    }

    #[test]
    fn normalizes_pasted_xhs_share_text_and_protocol_relative_media() {
        let dirty = "76 复制打开小红书：https://www.xiaohongshu.com/explore/6b1fa1a5000000000d0396d5？xsec_token=ABUJI&xsec_source=pc_feed，快来看";
        assert_eq!(
            normalize_pasted_url(dirty),
            "https://www.xiaohongshu.com/explore/6b1fa1a5000000000d0396d5?xsec_token=ABUJI&xsec_source=pc_feed"
        );
        assert_eq!(
            normalize_social_media_url("//picasso-static.xiaohongshu.com/fe-platform/demo.png"),
            "https://picasso-static.xiaohongshu.com/fe-platform/demo.png"
        );
    }

    #[test]
    fn parses_xiaohongshu_initial_state_note_with_images_and_author() {
        let html = r#"
            <html><head><title>测试笔记</title></head><body>
            <script>window.__INITIAL_STATE__={"note":{"noteDetailMap":{"6b1fa1a5":{"note":{"noteId":"6b1fa1a5","title":"Sip 阅读工作流实测","desc":"支持播客双语精读\n还支持 X 书签与小红书配图。","user":{"nickname":"向阳乔木","userId":"5f998877","avatar":"//sns-avatar-qc.xhscdn.com/a.jpg"},"imageList":[{"urlDefault":"http://sns-img-bd.xhscdn.com/pic1.jpg"},{"urlPre":"https://sns-img-bd.xhscdn.com/pic2.jpg"}],"interactInfo":{"likedCount":"1.2万","commentCount":"86"}}}}}}</script>
            </body></html>
        "#;
        let parsed = parse_xiaohongshu_note_html(html).expect("parsed xhs note");
        assert_eq!(parsed.title, "Sip 阅读工作流实测");
        assert_eq!(parsed.author_name, "向阳乔木");
        assert_eq!(parsed.author_id, "5f998877");
        assert_eq!(parsed.avatar.as_deref(), Some("https://sns-avatar-qc.xhscdn.com/a.jpg"));
        assert_eq!(parsed.images.len(), 2);
        assert_eq!(parsed.images[0], "https://sns-img-bd.xhscdn.com/pic1.jpg");
        assert_eq!(parsed.likes, 12_000);
        assert_eq!(parsed.comments, 86);
    }
}
