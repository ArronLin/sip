/**
 * [INPUT]: depends on state::SipState, wk_cookies::fetch_page_via_wkwebview, social::{DESKTOP_UA, SocialLinkCard, domain_from_url, normalize_social_media_url, strip_tags_keep_breaks}, reqwest, regex, serde_json, tokio
 * [OUTPUT]: exports Zhihu module facades (`fetch_zhihu_person`, `fetch_zhihu_column`, `clip_zhihu_single_post`, `fetch_zhihu_current_user`, `invalidate_zhihu_following_cache`, `list_zhihu_following`, `search_zhihu_live`) plus shared Zhihu HTTP/WKWebView helpers, `normalize_zhihu_html`, and `extract_zhihu_single_target`
 * [POS]: Core facade and HTML/URL normalizer inside ext/sip-native/src/zhihu module directory
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
mod feeds;
mod social;

pub(crate) use feeds::{clip_zhihu_single_post, fetch_zhihu_column, fetch_zhihu_person};
pub(crate) use social::{
    fetch_zhihu_current_user, invalidate_zhihu_following_cache, list_zhihu_following,
    search_zhihu_live,
};

use crate::social::{
    domain_from_url, extract_all_images, normalize_social_media_url, strip_tags_keep_breaks,
    SocialLinkCard, DESKTOP_UA,
};
use crate::state::SipState;
use once_cell::sync::Lazy;
use regex::{Captures, Regex};
use serde_json::Value;

#[derive(Clone, Debug)]
pub(crate) struct ZhihuAccountInfo {
    pub url_token: String,
    pub name: String,
    pub avatar: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ZhihuSingleTarget {
    Answer {
        question_id: Option<String>,
        answer_id: String,
    },
    Article {
        article_id: String,
    },
    Pin {
        pin_id: String,
    },
}

fn extract_zhihu_xsrf(cookie: &str) -> Option<String> {
    cookie.split(';').find_map(|part| {
        let (k, v) = part.trim().split_once('=')?;
        if k.trim().eq_ignore_ascii_case("_xsrf") {
            let clean = v.trim();
            (!clean.is_empty()).then(|| clean.to_string())
        } else {
            None
        }
    })
}

pub(crate) fn apply_zhihu_headers(
    req: reqwest::RequestBuilder,
    cookie: Option<&str>,
    referer: &str,
) -> reqwest::RequestBuilder {
    let mut r = req
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", referer)
        .header("Accept", "application/json, text/plain, */*")
        .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
        .header("x-requested-with", "fetch");
    if let Some(c) = cookie.map(str::trim).filter(|s| !s.is_empty()) {
        r = r.header("Cookie", c);
        if let Some(xsrf) = extract_zhihu_xsrf(c) {
            r = r.header("x-xsrftoken", xsrf);
        }
    }
    r
}

pub(crate) fn is_zhihu_auth_error(status: u16, body: &str) -> bool {
    if status == 401 {
        return true;
    }
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        let code = v.pointer("/error/code").and_then(Value::as_i64);
        let msg = v.pointer("/error/message").and_then(Value::as_str).unwrap_or("");
        if code == Some(100) || msg.contains("用户未登录") || msg.contains("请先登录") {
            return true;
        }
    }
    false
}

pub(crate) fn is_zhihu_antibot(status: u16, body: &str) -> bool {
    if status == 403 {
        return true;
    }
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        let code = v.pointer("/error/code").and_then(Value::as_i64);
        if matches!(code, Some(40362) | Some(40352)) {
            return true;
        }
    }
    body.contains("40362") || body.contains("安全验证")
}

pub(crate) async fn zhihu_get_json(
    state: &SipState,
    url: &str,
    cookie: Option<&str>,
    referer: &str,
) -> Result<Value, (u16, String)> {
    let resp = apply_zhihu_headers(state.http().get(url), cookie, referer)
        .send()
        .await
        .map_err(|e| (0u16, format!("网络请求失败：{e}")))?;
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    if (200..300).contains(&status) {
        serde_json::from_str::<Value>(&text)
            .map_err(|_| (status, "知乎返回了非 JSON 响应".to_string()))
    } else {
        Err((status, text))
    }
}

pub(crate) async fn wk_fetch_zhihu(url: &str, js: &str, timeout_ms: i32) -> Option<Value> {
    let target = url.to_string();
    let script = js.to_string();
    tokio::task::spawn_blocking(move || {
        crate::wk_cookies::fetch_page_via_wkwebview(&target, &script, timeout_ms)
    })
    .await
    .ok()
    .flatten()
}

pub(crate) fn strip_zhihu_em(raw: &str) -> String {
    raw.replace("<em>", "")
        .replace("</em>", "")
        .replace("<EM>", "")
        .replace("</EM>", "")
        .trim()
        .to_string()
}

pub(crate) fn json_id_str(v: &Value) -> Option<String> {
    v.as_i64()
        .map(|n| n.to_string())
        .or_else(|| v.as_u64().map(|n| n.to_string()))
        .or_else(|| {
            v.as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
        })
}

pub(crate) fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub(crate) fn unwrap_zhihu_redirect_url(raw: &str) -> String {
    let decoded_amp = raw.replace("&amp;", "&");
    if let Ok(parsed) = reqwest::Url::parse(&decoded_amp) {
        if parsed
            .host_str()
            .is_some_and(|h| h.eq_ignore_ascii_case("link.zhihu.com"))
        {
            if let Some((_, target)) = parsed.query_pairs().find(|(k, _)| k == "target") {
                let t = target.trim();
                if t.starts_with("http://") || t.starts_with("https://") {
                    return t.to_string();
                }
            }
        }
    }
    raw.to_string()
}

pub(crate) fn is_usable_zhihu_image(url: &str) -> bool {
    let low = url.trim().to_ascii_lowercase();
    if !low.starts_with("http://") && !low.starts_with("https://") {
        return false;
    }
    !(low.contains("equation?tex=")
        || low.contains("/equation?")
        || low.ends_with(".svg")
        || low.contains("zhihu.com/favicon"))
}

/// Normalizes Zhihu HTML: removes `<noscript>` duplicates, promotes lazy `data-original` / `data-actualsrc` to `src`, unwraps `link.zhihu.com`, and extracts clean images + link cards.
pub(crate) fn normalize_zhihu_html(
    _state: &SipState,
    raw_html: &str,
) -> (String, Vec<String>, Vec<SocialLinkCard>) {
    normalize_zhihu_html_with(normalize_social_media_url, raw_html)
}

pub(crate) fn normalize_zhihu_html_with(
    proxy: impl Fn(&str) -> String,
    raw_html: &str,
) -> (String, Vec<String>, Vec<SocialLinkCard>) {
    static NOSCRIPT_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?is)<noscript[^>]*>[\s\S]*?</noscript>").unwrap());
    // Quote-aware attribute scan so `<svg xmlns='...'>` inside lazy `src` never truncates `<img ...>` early.
    static IMG_TAG_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)<img\b(?:[^>"']|"[^"]*"|'[^']*')*>"#).unwrap());
    static DATA_ORIG_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)\bdata-original=(?:"([^"]*)"|'([^']*)')"#).unwrap());
    static DATA_ACTUAL_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)\bdata-actualsrc=(?:"([^"]*)"|'([^']*)')"#).unwrap());
    static SRC_ATTR_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)\bsrc=(?:"[^"]*"|'[^']*')"#).unwrap());
    static LINK_REDIRECT_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)href=["'](https?://link\.zhihu\.com/\?[^"']+)["']"#).unwrap()
    });
    static LINK_CARD_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r#"(?is)<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)</a>"#).unwrap()
    });

    let pick_attr = |re: &Regex, tag: &str| -> Option<String> {
        let caps = re.captures(tag)?;
        let val = caps.get(1).or_else(|| caps.get(2))?.as_str().trim();
        val.starts_with("http").then(|| val.to_string())
    };

    let without_noscript = NOSCRIPT_RE.replace_all(raw_html, "");
    let fixed_imgs = IMG_TAG_RE.replace_all(&without_noscript, |caps: &Captures| {
        let tag = caps.get(0).map(|m| m.as_str()).unwrap_or("");
        let preferred = pick_attr(&DATA_ORIG_RE, tag).or_else(|| pick_attr(&DATA_ACTUAL_RE, tag));
        let Some(real_src) = preferred else {
            return tag.to_string();
        };
        let safe_src = html_escape(&proxy(&real_src));
        if SRC_ATTR_RE.is_match(tag) {
            SRC_ATTR_RE
                .replace(tag, format!(r#"src="{safe_src}""#))
                .to_string()
        } else {
            tag.replacen("<img", &format!(r#"<img src="{safe_src}""#), 1)
        }
    });

    let normalized_html = LINK_REDIRECT_RE
        .replace_all(&fixed_imgs, |caps: &Captures| {
            let orig = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let target = unwrap_zhihu_redirect_url(orig);
            format!(r#"href="{}""#, html_escape(&target))
        })
        .to_string();

    let mut images = Vec::new();
    for u in extract_all_images(&normalized_html) {
        if is_usable_zhihu_image(&u) {
            let p = proxy(&u);
            if !images.contains(&p) {
                images.push(p);
            }
        }
    }

    let mut links = Vec::new();
    for cap in LINK_CARD_RE.captures_iter(&normalized_html) {
        let full_a = cap.get(0).map(|m| m.as_str()).unwrap_or("");
        if !full_a.contains("link-card") && !full_a.contains("LinkCard") {
            continue;
        }
        let href = cap.get(1).map(|m| m.as_str().trim()).unwrap_or("");
        let clean_url = unwrap_zhihu_redirect_url(href);
        if !clean_url.starts_with("http") {
            continue;
        }
        let inner = strip_tags_keep_breaks(cap.get(2).map(|m| m.as_str()).unwrap_or(""));
        let card_title = inner
            .lines()
            .map(str::trim)
            .find(|s| !s.is_empty())
            .unwrap_or(&clean_url);
        links.push(SocialLinkCard {
            url: clean_url.clone(),
            title: card_title.chars().take(100).collect(),
            description: String::new(),
            thumb: None,
            domain: domain_from_url(&clean_url),
        });
        if links.len() >= 4 {
            break;
        }
    }

    (normalized_html, images, links)
}

/// Parses Zhihu single-post URLs: question answer, standalone answer, zhuanlan article (`/p/{id}`), or pin (`/pin/{id}`).
pub(crate) fn extract_zhihu_single_target(raw: &str) -> Option<ZhihuSingleTarget> {
    let trimmed = raw.trim();
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    let parsed = reqwest::Url::parse(&with_scheme).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    if !matches!(
        host.as_str(),
        "www.zhihu.com" | "zhihu.com" | "zhuanlan.zhihu.com"
    ) {
        return None;
    }
    let segs: Vec<&str> = parsed
        .path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).collect())
        .unwrap_or_default();

    if segs.len() >= 2 && segs[0] == "p" && segs[1].chars().all(|c| c.is_ascii_digit()) {
        return Some(ZhihuSingleTarget::Article {
            article_id: segs[1].to_string(),
        });
    }
    if host != "zhuanlan.zhihu.com" {
        if segs.len() >= 4
            && segs[0] == "question"
            && segs[2] == "answer"
            && segs[1].chars().all(|c| c.is_ascii_digit())
            && segs[3].chars().all(|c| c.is_ascii_digit())
        {
            return Some(ZhihuSingleTarget::Answer {
                question_id: Some(segs[1].to_string()),
                answer_id: segs[3].to_string(),
            });
        }
        if segs.len() >= 2 && segs[0] == "answer" && segs[1].chars().all(|c| c.is_ascii_digit()) {
            return Some(ZhihuSingleTarget::Answer {
                question_id: None,
                answer_id: segs[1].to_string(),
            });
        }
        if segs.len() >= 2 && segs[0] == "pin" && segs[1].chars().all(|c| c.is_ascii_digit()) {
            return Some(ZhihuSingleTarget::Pin {
                pin_id: segs[1].to_string(),
            });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_zhihu_single_post_targets() {
        assert_eq!(
            extract_zhihu_single_target("https://www.zhihu.com/question/12345/answer/67890"),
            Some(ZhihuSingleTarget::Answer {
                question_id: Some("12345".into()),
                answer_id: "67890".into(),
            })
        );
        assert_eq!(
            extract_zhihu_single_target("https://www.zhihu.com/answer/67890"),
            Some(ZhihuSingleTarget::Answer {
                question_id: None,
                answer_id: "67890".into(),
            })
        );
        assert_eq!(
            extract_zhihu_single_target("https://zhuanlan.zhihu.com/p/998877"),
            Some(ZhihuSingleTarget::Article {
                article_id: "998877".into(),
            })
        );
        assert_eq!(
            extract_zhihu_single_target("https://www.zhihu.com/p/998877"),
            Some(ZhihuSingleTarget::Article {
                article_id: "998877".into(),
            })
        );
        assert_eq!(
            extract_zhihu_single_target("https://www.zhihu.com/pin/11223344"),
            Some(ZhihuSingleTarget::Pin {
                pin_id: "11223344".into(),
            })
        );
        assert_eq!(
            extract_zhihu_single_target("https://www.zhihu.com/people/zhang-jia-wei"),
            None
        );
    }

    #[test]
    fn normalizes_zhihu_lazy_images_noscript_and_redirect_links() {
        let raw = r#"
            <p>段落一 <a href="https://link.zhihu.com/?target=https%3A//example.com/post%3Fa%3D1">外链</a></p>
            <a class="link-card" href="https://link.zhihu.com/?target=https%3A//github.com/openai/codex">Codex Repo</a>
            <figure>
                <noscript><img src="https://picx.zhimg.com/dup.jpg" /></noscript>
                <img src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'></svg>" data-original="https://picx.zhimg.com/real_orig.jpg" data-actualsrc="https://picx.zhimg.com/small.jpg" />
            </figure>
        "#;
        let (html, imgs, links) = normalize_zhihu_html_with(|u| u.to_string(), raw);
        assert!(!html.contains("<noscript>"));
        assert!(html.contains(r#"src="https://picx.zhimg.com/real_orig.jpg""#));
        assert!(html.contains(r#"href="https://example.com/post?a=1""#));
        assert_eq!(imgs, vec!["https://picx.zhimg.com/real_orig.jpg"]);
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].url, "https://github.com/openai/codex");
        assert_eq!(links[0].title, "Codex Repo");
    }
}
