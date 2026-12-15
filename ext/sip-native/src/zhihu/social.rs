/**
 * [INPUT]: depends on super::{is_zhihu_antibot, is_zhihu_auth_error, json_id_str, strip_zhihu_em, wk_fetch_zhihu, zhihu_get_json, ZhihuAccountInfo}, state::SipState, social::{format_jike_followers, get_secret, proxy_if_needed, strip_tags_keep_breaks, SocialSearchPerson, KEY_ZHIHU_COOKIE}, serde_json, tokio
 * [OUTPUT]: exports fetch_zhihu_current_user, invalidate_zhihu_following_cache, list_zhihu_following (paginated followees + following columns with WKWebView fallback & 5-min cache), and search_zhihu_live (concurrent people + columns search)
 * [POS]: Zhihu authenticated social graph & live search module inside ext/sip-native/src/zhihu
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
use super::{
    is_zhihu_antibot, is_zhihu_auth_error, json_id_str, strip_zhihu_em, wk_fetch_zhihu,
    zhihu_get_json, ZhihuAccountInfo,
};
use crate::social::{
    format_jike_followers, get_secret, proxy_if_needed, strip_tags_keep_breaks, SocialSearchPerson,
    KEY_ZHIHU_COOKIE,
};
use crate::state::SipState;
use anyhow::{anyhow, Result};
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Clone, Debug)]
struct ZhihuFollowingCacheEntry {
    account_name: Option<String>,
    account_avatar: Option<String>,
    users: Vec<SocialSearchPerson>,
    topics: Vec<SocialSearchPerson>,
    has_more_users: bool,
    has_more_topics: bool,
}

static ZHIHU_FOLLOWING_CACHE: Lazy<
    std::sync::Mutex<Option<(std::time::Instant, ZhihuFollowingCacheEntry)>>,
> = Lazy::new(|| std::sync::Mutex::new(None));

pub(crate) fn invalidate_zhihu_following_cache() {
    if let Ok(mut guard) = ZHIHU_FOLLOWING_CACHE.lock() {
        *guard = None;
    }
}

const ZHIHU_WK_ME_JS: &str = r##"(() => {
  try {
    const el = document.getElementById("js-initialData");
    if (!el) return JSON.stringify({ ready: false });
    const st = (JSON.parse(el.textContent || "{}")).initialState || {};
    const token = typeof st.currentUser === "string" ? st.currentUser.trim() : "";
    const users = (st.entities && st.entities.users) || {};
    const me = token ? (users[token] || Object.values(users).find((u) => u && u.urlToken === token)) : null;
    if (token && me && me.name) {
      return JSON.stringify({ ready: true, loggedIn: true, urlToken: token, name: me.name, avatarUrl: me.avatarUrl || "" });
    }
    return JSON.stringify({ ready: true, loggedIn: false });
  } catch { return JSON.stringify({ ready: false }); }
})()"##;

const ZHIHU_WK_FOLLOWING_JS: &str = r##"(() => {
  try {
    const items = [];
    document.querySelectorAll(".List-item, .ContentItem").forEach((card) => {
      const a = card.querySelector('a.UserLink-link[href*="/people/"], a.ColumnLink[href*="/column/"], a[href*="zhuanlan.zhihu.com/"]');
      if (!a) return;
      const href = a.getAttribute("href") || "";
      const name = (a.textContent || "").trim();
      const bioEl = card.querySelector(".ztext, .ContentItem-meta, .RichText");
      const imgEl = card.querySelector("img.Avatar");
      if (name && href) items.push({ name, href, bio: bioEl ? (bioEl.textContent || "").trim() : "", avatar: imgEl ? (imgEl.getAttribute("src") || "") : "" });
    });
    return JSON.stringify({ ready: items.length > 0 || Boolean(document.querySelector(".ProfileMain, .FollowingMain")), items });
  } catch { return JSON.stringify({ ready: false }); }
})()"##;

const ZHIHU_WK_SEARCH_JS: &str = r##"(() => {
  try {
    const hits = [];
    document.querySelectorAll(".SearchResult-Card, .List-item").forEach((card) => {
      const a = card.querySelector('a[href*="/people/"], a[href*="/org/"], a[href*="/column/"], a[href*="zhuanlan.zhihu.com/"]');
      if (!a) return;
      const href = a.getAttribute("href") || "";
      const name = (a.textContent || "").trim();
      const bioEl = card.querySelector(".RichText, .SearchItem-meta, .ContentItem-status");
      const imgEl = card.querySelector("img.Avatar");
      if (name && href) hits.push({ name, href, bio: bioEl ? (bioEl.textContent || "").trim() : "", avatar: imgEl ? (imgEl.getAttribute("src") || "") : "" });
    });
    return JSON.stringify({ ready: hits.length > 0 || Boolean(document.querySelector(".SearchMain, .SearchTabs")), hits });
  } catch { return JSON.stringify({ ready: false }); }
})()"##;

pub(crate) async fn fetch_zhihu_current_user(
    state: &SipState,
    cookie: &str,
) -> std::result::Result<ZhihuAccountInfo, (bool, String)> {
    match zhihu_get_json(
        state,
        "https://www.zhihu.com/api/v4/me?include=url_token,name,avatar_url,headline",
        Some(cookie),
        "https://www.zhihu.com/",
    )
    .await
    {
        Ok(v) => {
            let token = v.get("url_token").and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
            let name = v.get("name").and_then(Value::as_str).map(str::trim).unwrap_or("知乎用户").to_string();
            let avatar = v.get("avatar_url").and_then(Value::as_str).map(|u| proxy_if_needed(state, u));
            if !token.is_empty() {
                return Ok(ZhihuAccountInfo { url_token: token, name, avatar });
            }
            Err((true, "知乎登录态缺少 url_token，请重新扫码登录。".to_string()))
        }
        Err((status, body)) if is_zhihu_auth_error(status, &body) => {
            Err((true, "知乎登录态已失效，请重新扫码登录。".to_string()))
        }
        Err((status, body)) if is_zhihu_antibot(status, &body) => {
            if let Some(wk) = wk_fetch_zhihu("https://www.zhihu.com/", ZHIHU_WK_ME_JS, 10_000).await {
                if wk.get("loggedIn").and_then(Value::as_bool) == Some(true) {
                    let token = wk.get("urlToken").and_then(Value::as_str).unwrap_or("").trim().to_string();
                    if !token.is_empty() {
                        let name = wk.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&token).to_string();
                        let avatar = wk.get("avatarUrl").and_then(Value::as_str).filter(|s| !s.is_empty()).map(|u| proxy_if_needed(state, u));
                        return Ok(ZhihuAccountInfo { url_token: token, name, avatar });
                    }
                } else if wk.get("ready").and_then(Value::as_bool) == Some(true) {
                    return Err((true, "知乎登录态已失效，请重新扫码登录。".to_string()));
                }
            }
            Err((false, format!("知乎账号校验暂受风控限制（HTTP {status}）")))
        }
        Err((status, body)) => Err((
            false,
            format!("无法读取知乎账号信息（HTTP {status}：{}）", body.chars().take(80).collect::<String>()),
        )),
    }
}

pub(crate) fn parse_zhihu_following_users(
    proxy: impl Fn(&str) -> String,
    val: &Value,
) -> (Vec<SocialSearchPerson>, bool) {
    let mut out = Vec::new();
    let has_more = !val.pointer("/paging/is_end").and_then(Value::as_bool).unwrap_or(true);
    for u in val.get("data").and_then(Value::as_array).into_iter().flatten() {
        let Some(tok) = u.get("url_token").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let name = u.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).unwrap_or(tok).to_string();
        let bio = u.get("headline").and_then(Value::as_str).map(strip_tags_keep_breaks).unwrap_or_default();
        let avatar = u.get("avatar_url").and_then(Value::as_str).filter(|s| !s.is_empty()).map(&proxy);
        let followers = u.get("follower_count").and_then(Value::as_i64).filter(|&n| n > 0).map(format_jike_followers);
        out.push(SocialSearchPerson {
            id: format!("zhihu:{tok}"),
            platform: "zhihu".to_string(),
            name,
            handle: format!("zhihu:{tok}"),
            bio: bio.chars().take(120).collect(),
            avatar,
            followers,
            input_url: format!("https://www.zhihu.com/people/{tok}"),
            category: "我关注的答主".to_string(),
            curated: false,
            subscribed: false,
        });
    }
    (out, has_more)
}

pub(crate) fn parse_zhihu_following_columns(
    proxy: impl Fn(&str) -> String,
    val: &Value,
) -> (Vec<SocialSearchPerson>, bool) {
    let mut out = Vec::new();
    let has_more = !val.pointer("/paging/is_end").and_then(Value::as_bool).unwrap_or(true);
    for c in val.get("data").and_then(Value::as_array).into_iter().flatten() {
        let cid = c.get("id").and_then(json_id_str).or_else(|| c.get("url_token").and_then(Value::as_str).map(|s| s.trim().to_string()));
        let Some(id) = cid.filter(|s| !s.is_empty()) else { continue };
        let title = c.get("title").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).unwrap_or(&id).to_string();
        let bio = c.get("intro").or_else(|| c.get("description")).and_then(Value::as_str).map(strip_tags_keep_breaks).unwrap_or_default();
        let avatar = c.get("image_url").and_then(Value::as_str).filter(|s| !s.is_empty()).map(&proxy);
        let followers = c.get("followers").or_else(|| c.get("followers_count")).and_then(Value::as_i64).filter(|&n| n > 0).map(format_jike_followers);
        out.push(SocialSearchPerson {
            id: format!("zhihu:column:{id}"),
            platform: "zhihu".to_string(),
            name: title,
            handle: format!("zhihu:column:{id}"),
            bio: bio.chars().take(120).collect(),
            avatar,
            followers,
            input_url: format!("https://zhuanlan.zhihu.com/{id}"),
            category: "我关注的专栏".to_string(),
            curated: false,
            subscribed: false,
        });
    }
    (out, has_more)
}

fn person_from_href(proxy: impl Fn(&str) -> String, href: &str, name: &str, bio: &str, avatar_raw: &str, user_cat: &str, col_cat: &str) -> Option<SocialSearchPerson> {
    if let Some(tok) = href.split("/people/").nth(1).map(|s| s.split(['/', '?', '#']).next().unwrap_or("").trim()).filter(|s| !s.is_empty()) {
        return Some(SocialSearchPerson {
            id: format!("zhihu:{tok}"),
            platform: "zhihu".to_string(),
            name: if name.is_empty() { tok.to_string() } else { name.to_string() },
            handle: format!("zhihu:{tok}"),
            bio: bio.chars().take(120).collect(),
            avatar: (!avatar_raw.is_empty()).then(|| proxy(avatar_raw)),
            followers: None,
            input_url: format!("https://www.zhihu.com/people/{tok}"),
            category: user_cat.to_string(),
            curated: false,
            subscribed: false,
        });
    }
    let cid = href.split("/column/").nth(1).or_else(|| href.split("zhuanlan.zhihu.com/").nth(1)).map(|s| s.split(['/', '?', '#']).next().unwrap_or("").trim()).filter(|s| !s.is_empty() && *s != "p")?;
    Some(SocialSearchPerson {
        id: format!("zhihu:column:{cid}"),
        platform: "zhihu".to_string(),
        name: if name.is_empty() { cid.to_string() } else { name.to_string() },
        handle: format!("zhihu:column:{cid}"),
        bio: bio.chars().take(120).collect(),
        avatar: (!avatar_raw.is_empty()).then(|| proxy(avatar_raw)),
        followers: None,
        input_url: format!("https://zhuanlan.zhihu.com/{cid}"),
        category: col_cat.to_string(),
        curated: false,
        subscribed: false,
    })
}

async fn fetch_zhihu_following_wk(state: &SipState, url_token: &str) -> (Vec<SocialSearchPerson>, Vec<SocialSearchPerson>) {
    let u_url = format!("https://www.zhihu.com/people/{url_token}/following");
    let c_url = format!("https://www.zhihu.com/people/{url_token}/following/columns");
    let (wk_u, wk_c) = tokio::join!(
        wk_fetch_zhihu(&u_url, ZHIHU_WK_FOLLOWING_JS, 11_000),
        wk_fetch_zhihu(&c_url, ZHIHU_WK_FOLLOWING_JS, 11_000)
    );
    let mut users = Vec::new();
    let mut seen_u = HashSet::new();
    for item in wk_u.as_ref().and_then(|v| v.get("items")?.as_array()).into_iter().flatten() {
        let href = item.get("href").and_then(Value::as_str).unwrap_or("");
        let name = item.get("name").and_then(Value::as_str).unwrap_or("").trim();
        let bio = item.get("bio").and_then(Value::as_str).unwrap_or("").trim();
        let av = item.get("avatar").and_then(Value::as_str).unwrap_or("");
        if let Some(p) = person_from_href(|u| proxy_if_needed(state, u), href, name, bio, av, "我关注的答主", "我关注的专栏") {
            if p.handle != format!("zhihu:{url_token}") && seen_u.insert(p.id.clone()) {
                users.push(p);
            }
        }
    }
    let mut topics = Vec::new();
    let mut seen_c = HashSet::new();
    for item in wk_c.as_ref().and_then(|v| v.get("items")?.as_array()).into_iter().flatten() {
        let href = item.get("href").and_then(Value::as_str).unwrap_or("");
        let name = item.get("name").and_then(Value::as_str).unwrap_or("").trim();
        let bio = item.get("bio").and_then(Value::as_str).unwrap_or("").trim();
        let av = item.get("avatar").and_then(Value::as_str).unwrap_or("");
        if let Some(p) = person_from_href(|u| proxy_if_needed(state, u), href, name, bio, av, "我关注的答主", "我关注的专栏") {
            if p.id.starts_with("zhihu:column:") && seen_c.insert(p.id.clone()) {
                topics.push(p);
            }
        }
    }
    (users, topics)
}

pub(crate) async fn list_zhihu_following(state: &SipState, query: &str, refresh: bool) -> Result<Value> {
    let Some(cookie) = get_secret(state, KEY_ZHIHU_COOKIE) else {
        return Ok(json!({
            "loggedIn": false, "authExpired": false, "accountName": null, "accountAvatar": null,
            "users": [], "topics": [], "totalUsers": 0, "totalTopics": 0, "hasMoreUsers": false, "hasMoreTopics": false,
        }));
    };

    let cached_valid = if !refresh {
        ZHIHU_FOLLOWING_CACHE.lock().ok().and_then(|g| g.clone()).filter(|(ts, _)| ts.elapsed().as_secs() < 300).map(|(_, e)| e)
    } else {
        None
    };

    let entry = if let Some(hit) = cached_valid {
        hit
    } else {
        let account = match fetch_zhihu_current_user(state, &cookie).await {
            Ok(info) => info,
            Err((true, _)) => {
                return Ok(json!({
                    "loggedIn": false, "authExpired": true, "accountName": null, "accountAvatar": null,
                    "users": [], "topics": [], "totalUsers": 0, "totalTopics": 0, "hasMoreUsers": false, "hasMoreTopics": false,
                }));
            }
            Err((false, msg)) => return Err(anyhow!(msg)),
        };

        let referer = format!("https://www.zhihu.com/people/{}/following", account.url_token);
        let mut users = Vec::new();
        let mut seen_u = HashSet::new();
        let mut has_more_users = false;
        let mut api_blocked = false;
        for page in 0..5usize {
            let offset = page * 20;
            let url = format!(
                "https://www.zhihu.com/api/v4/members/{}/followees?include=data[*].answer_count,articles_count,follower_count,headline,avatar_url&offset={offset}&limit=20",
                account.url_token
            );
            match zhihu_get_json(state, &url, Some(&cookie), &referer).await {
                Ok(v) => {
                    let (chunk, more) = parse_zhihu_following_users(|u| proxy_if_needed(state, u), &v);
                    for p in chunk { if seen_u.insert(p.id.clone()) { users.push(p); } }
                    has_more_users = more;
                    if !more { break; }
                }
                Err((st, body)) if is_zhihu_antibot(st, &body) => { api_blocked = true; break; }
                Err(_) => break,
            }
        }

        let mut topics = Vec::new();
        let mut seen_c = HashSet::new();
        let mut has_more_topics = false;
        for page in 0..5usize {
            let offset = page * 20;
            let url = format!(
                "https://www.zhihu.com/api/v4/members/{}/following-columns?include=data[*].intro,followers,articles_count,image_url,title&offset={offset}&limit=20",
                account.url_token
            );
            match zhihu_get_json(state, &url, Some(&cookie), &referer).await {
                Ok(v) => {
                    let (chunk, more) = parse_zhihu_following_columns(|u| proxy_if_needed(state, u), &v);
                    for p in chunk { if seen_c.insert(p.id.clone()) { topics.push(p); } }
                    has_more_topics = more;
                    if !more { break; }
                }
                Err((st, body)) if is_zhihu_antibot(st, &body) => { api_blocked = true; break; }
                Err(_) => break,
            }
        }

        if api_blocked && users.is_empty() && topics.is_empty() {
            let (wk_u, wk_t) = fetch_zhihu_following_wk(state, &account.url_token).await;
            users = wk_u;
            topics = wk_t;
        }

        let built = ZhihuFollowingCacheEntry {
            account_name: Some(account.name),
            account_avatar: account.avatar,
            users,
            topics,
            has_more_users,
            has_more_topics,
        };
        if let Ok(mut guard) = ZHIHU_FOLLOWING_CACHE.lock() {
            *guard = Some((std::time::Instant::now(), built.clone()));
        }
        built
    };

    let subscribed_urls: HashSet<String> = state
        .rss_db
        .lock()
        .list_personal_feeds()
        .unwrap_or_default()
        .into_iter()
        .map(|f| f.url.trim().to_ascii_lowercase())
        .collect();
    let terms: Vec<String> = query.split_whitespace().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect();
    let filter_fn = |items: &[SocialSearchPerson]| -> Vec<SocialSearchPerson> {
        items
            .iter()
            .filter(|p| terms.is_empty() || {
                let hay = format!("{} {} {}", p.name, p.handle, p.bio).to_lowercase();
                terms.iter().all(|t| hay.contains(t))
            })
            .cloned()
            .map(|mut p| { p.subscribed = subscribed_urls.contains(&p.input_url.to_ascii_lowercase()); p })
            .collect()
    };

    Ok(json!({
        "loggedIn": true,
        "authExpired": false,
        "accountName": entry.account_name,
        "accountAvatar": entry.account_avatar,
        "users": filter_fn(&entry.users),
        "topics": filter_fn(&entry.topics),
        "totalUsers": entry.users.len(),
        "totalTopics": entry.topics.len(),
        "hasMoreUsers": entry.has_more_users,
        "hasMoreTopics": entry.has_more_topics,
    }))
}

pub(crate) fn parse_zhihu_search_results(
    proxy: impl Fn(&str) -> String,
    val: &Value,
    kind: &str,
) -> Vec<SocialSearchPerson> {
    let mut out = Vec::new();
    for item in val.get("data").and_then(Value::as_array).into_iter().flatten() {
        let obj = item.get("object").unwrap_or(item);
        if kind == "column" {
            let cid = obj.get("id").and_then(json_id_str).or_else(|| obj.get("url_token").and_then(Value::as_str).map(|s| s.trim().to_string()));
            let Some(id) = cid.filter(|s| !s.is_empty()) else { continue };
            let title = strip_zhihu_em(obj.get("title").or_else(|| item.pointer("/highlight/title")).and_then(Value::as_str).unwrap_or(&id));
            let bio = strip_zhihu_em(&strip_tags_keep_breaks(obj.get("intro").or_else(|| obj.get("description")).and_then(Value::as_str).unwrap_or("")));
            let avatar = obj.get("image_url").and_then(Value::as_str).filter(|s| !s.is_empty()).map(&proxy);
            let followers = obj.get("followers").or_else(|| obj.get("followers_count")).and_then(Value::as_i64).filter(|&n| n > 0).map(format_jike_followers);
            out.push(SocialSearchPerson {
                id: format!("zhihu:column:{id}"),
                platform: "zhihu".to_string(),
                name: title,
                handle: format!("zhihu:column:{id}"),
                bio: bio.chars().take(120).collect(),
                avatar,
                followers,
                input_url: format!("https://zhuanlan.zhihu.com/{id}"),
                category: "知乎专栏".to_string(),
                curated: false,
                subscribed: false,
            });
        } else {
            let Some(tok) = obj.get("url_token").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else { continue };
            let name = strip_zhihu_em(obj.get("name").or_else(|| item.pointer("/highlight/title")).and_then(Value::as_str).unwrap_or(tok));
            let bio = strip_zhihu_em(&strip_tags_keep_breaks(obj.get("headline").or_else(|| obj.get("description")).and_then(Value::as_str).unwrap_or("")));
            let avatar = obj.get("avatar_url").and_then(Value::as_str).filter(|s| !s.is_empty()).map(&proxy);
            let followers = obj.get("follower_count").and_then(Value::as_i64).filter(|&n| n > 0).map(format_jike_followers);
            out.push(SocialSearchPerson {
                id: format!("zhihu:{tok}"),
                platform: "zhihu".to_string(),
                name,
                handle: format!("zhihu:{tok}"),
                bio: bio.chars().take(120).collect(),
                avatar,
                followers,
                input_url: format!("https://www.zhihu.com/people/{tok}"),
                category: "知乎答主".to_string(),
                curated: false,
                subscribed: false,
            });
        }
    }
    out
}

pub(crate) async fn search_zhihu_live(state: &SipState, query: &str) -> (Vec<SocialSearchPerson>, bool, bool) {
    let Some(cookie) = get_secret(state, KEY_ZHIHU_COOKIE) else {
        return (Vec::new(), false, false);
    };
    let enc = urlencoding::encode(query.trim());
    let referer = format!("https://www.zhihu.com/search?type=people&q={enc}");
    let people_url = format!("https://www.zhihu.com/api/v4/search_v3?t=people&q={enc}&offset=0&limit=10");
    let col_url = format!("https://www.zhihu.com/api/v4/search_v3?t=column&q={enc}&offset=0&limit=8");
    let (p_res, c_res) = tokio::join!(
        zhihu_get_json(state, &people_url, Some(&cookie), &referer),
        zhihu_get_json(state, &col_url, Some(&cookie), &referer)
    );

    if [&p_res, &c_res].into_iter().any(|r| matches!(r, Err((st, body)) if is_zhihu_auth_error(*st, body))) {
        return (Vec::new(), false, true);
    }

    let mut out = Vec::new();
    if let Ok(v) = &p_res { out.extend(parse_zhihu_search_results(|u| proxy_if_needed(state, u), v, "people")); }
    if let Ok(v) = &c_res { out.extend(parse_zhihu_search_results(|u| proxy_if_needed(state, u), v, "column")); }

    let blocked = [&p_res, &c_res].into_iter().any(|r| matches!(r, Err((st, body)) if is_zhihu_antibot(*st, body)));
    if out.is_empty() && blocked {
        if let Some(wk) = wk_fetch_zhihu(&referer, ZHIHU_WK_SEARCH_JS, 11_000).await {
            for hit in wk.get("hits").and_then(Value::as_array).into_iter().flatten() {
                let href = hit.get("href").and_then(Value::as_str).unwrap_or("");
                let name = hit.get("name").and_then(Value::as_str).unwrap_or("").trim();
                let bio = hit.get("bio").and_then(Value::as_str).unwrap_or("").trim();
                let av = hit.get("avatar").and_then(Value::as_str).unwrap_or("");
                if let Some(p) = person_from_href(|u| proxy_if_needed(state, u), href, name, bio, av, "知乎答主", "知乎专栏") {
                    out.push(p);
                }
            }
        }
    }

    (out, true, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_zhihu_following_and_live_search_payloads() {
        let followees = json!({
            "paging": { "is_end": false },
            "data": [{
                "url_token": "zhang-jia-wei",
                "name": "张佳玮",
                "headline": "写作人",
                "avatar_url": "https://picx.zhimg.com/a.jpg",
                "follower_count": 3_500_000
            }]
        });
        let (users, more_u) = parse_zhihu_following_users(|u| u.to_string(), &followees);
        assert!(more_u);
        assert_eq!(users.len(), 1);
        assert_eq!(users[0].id, "zhihu:zhang-jia-wei");
        assert_eq!(users[0].followers.as_deref(), Some("350.0万 关注"));

        let cols = json!({
            "paging": { "is_end": true },
            "data": [{
                "id": "c_12345",
                "title": "AI 工程笔记",
                "intro": "系统思考与工程实践",
                "image_url": "https://picx.zhimg.com/c.jpg",
                "followers": 12_000
            }]
        });
        let (topics, more_t) = parse_zhihu_following_columns(|u| u.to_string(), &cols);
        assert!(!more_t);
        assert_eq!(topics.len(), 1);
        assert_eq!(topics[0].id, "zhihu:column:c_12345");
        assert_eq!(topics[0].input_url, "https://zhuanlan.zhihu.com/c_12345");

        let search_col = json!({
            "data": [{
                "object": {
                    "id": "c_999",
                    "title": "<em>大模型</em>前沿",
                    "intro": "<em>AI</em> 深度研究",
                    "followers_count": 8800
                }
            }]
        });
        let hits = parse_zhihu_search_results(|u| u.to_string(), &search_col, "column");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "大模型前沿");
        assert_eq!(hits[0].bio, "AI 深度研究");
    }
}
