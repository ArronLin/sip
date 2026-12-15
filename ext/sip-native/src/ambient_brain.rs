/**
 * [INPUT]: depends on serde, serde_json, state::SipState, rss_db::{HighlightItem, RssArticle}, subcast_core::{db, model::{Segment, short_hash}}
 * [OUTPUT]: exports cross-modal bilingual hybrid search across highlights, full-history articles, books, Obsidian notes, and ALL SubCast media episodes (including `tr_cache`/`title-zh` translated Chinese titles and transcript/guide/deep-read content, with exact + multi-token + CJK/EN bigram IDF cosine + RRF fusion) and Ambient Connections recommender
 * [POS]: Local privacy-first personal knowledge brain powering Ambient Connections while reading, Cmd+K Spotlight, and sip-mcp retrieval
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
use crate::state::SipState;
use anyhow::Result;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use subcast_core::model::{short_hash, Segment};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AmbientConnection {
    pub highlight_id: String,
    pub source_kind: String,
    pub source_id: String,
    pub source_title: String,
    pub source_author: String,
    pub source_url: String,
    pub quote_orig: String,
    pub quote_zh: String,
    pub note: String,
    pub time_label: String,
    pub score: f64,
    pub matched_terms: Vec<String>,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrainSearchHit {
    pub kind: String, // "highlight" | "article" | "book" | "obsidian" | "episode"
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub snippet: String,
    pub url: String,
    pub source_kind: String,
    pub score: f64,
    pub matched_terms: Vec<String>,
}

const STOPWORDS: &[&str] = &[
    "the", "and", "for", "that", "this", "with", "from", "have", "are", "was", "were", "not",
    "but", "you", "your", "our", "their", "about", "into", "more", "can", "will", "just", "what",
    "when", "how", "why", "all", "one", "out", "use", "using", "http", "https", "www", "com",
    "我们", "你们", "他们", "这个", "那个", "一个", "可以", "不是", "没有", "已经", "就是", "进行",
    "通过", "以及", "因为", "所以", "如果", "但是", "还是", "什么", "如何", "怎么", "自己", "时候",
    "需要", "非常", "可能", "应该", "文章", "内容", "阅读", "笔记",
];

static STOPWORD_SET: Lazy<HashSet<&'static str>> = Lazy::new(|| STOPWORDS.iter().copied().collect());

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x4E00..=0x9FFF | 0x3400..=0x4DBF)
}

/// Extracts bilingual semantic terms: English/ASCII words (>=2 chars) + CJK bigrams & trigrams.
pub fn extract_terms(text: &str) -> Vec<String> {
    let stop = &*STOPWORD_SET;
    let mut terms: Vec<String> = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_run: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if buf.len() >= 2 {
            let low = buf.to_ascii_lowercase();
            if !stop.contains(low.as_str()) && !low.chars().all(|c| c.is_ascii_digit()) {
                out.push(low);
            }
        }
        buf.clear();
    };
    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        if run.len() >= 2 {
            for w in run.windows(2) {
                let s: String = w.iter().collect();
                if !stop.contains(s.as_str()) {
                    out.push(s);
                }
            }
        }
        run.clear();
    };

    for ch in text.chars().take(12_000) {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            if !cjk_run.is_empty() {
                flush_cjk(&mut cjk_run, &mut terms);
            }
            if ch != '-' && ch != '_' {
                ascii_buf.push(ch);
            } else {
                flush_ascii(&mut ascii_buf, &mut terms);
            }
        } else if is_cjk(ch) {
            if !ascii_buf.is_empty() {
                flush_ascii(&mut ascii_buf, &mut terms);
            }
            cjk_run.push(ch);
        } else {
            if !ascii_buf.is_empty() {
                flush_ascii(&mut ascii_buf, &mut terms);
            }
            if !cjk_run.is_empty() {
                flush_cjk(&mut cjk_run, &mut terms);
            }
        }
    }
    flush_ascii(&mut ascii_buf, &mut terms);
    flush_cjk(&mut cjk_run, &mut terms);
    terms
}

fn term_freq(terms: &[String]) -> HashMap<String, f64> {
    let mut tf: HashMap<String, f64> = HashMap::new();
    for t in terms {
        *tf.entry(t.clone()).or_insert(0.0_f64) += 1.0_f64;
    }
    for v in tf.values_mut() {
        *v = 1.0_f64 + (*v).ln();
    }
    tf
}

fn score_tf_idf_cosine(
    q_tf: &HashMap<String, f64>,
    d_tf: &HashMap<String, f64>,
    idf: &HashMap<String, f64>,
) -> (f64, Vec<String>) {
    let mut dot = 0.0;
    let mut q_norm = 0.0;
    let mut d_norm = 0.0;
    let mut matched: Vec<(String, f64)> = Vec::new();

    for (t, &qw) in q_tf {
        let w = *idf.get(t).unwrap_or(&1.5);
        let qv = qw * w;
        q_norm += qv * qv;
        if let Some(&dw) = d_tf.get(t) {
            let dv = dw * w;
            dot += qv * dv;
            matched.push((t.clone(), qv * dv));
        }
    }
    for (t, &dw) in d_tf {
        let w = *idf.get(t).unwrap_or(&1.5);
        let dv = dw * w;
        d_norm += dv * dv;
    }
    if dot <= 0.0 || q_norm <= 0.0 || d_norm <= 0.0 {
        return (0.0, Vec::new());
    }
    matched.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let top_terms: Vec<String> = matched
        .into_iter()
        .map(|(t, _)| t)
        .take(4)
        .collect();
    (dot / (q_norm.sqrt() * d_norm.sqrt()), top_terms)
}

/// Surfaces semantically related past highlights from OTHER sources while reading an article/note.
pub fn find_ambient_connections(
    state: &SipState,
    article_id: Option<&str>,
    query_text: Option<&str>,
    limit: usize,
) -> Result<Value> {
    let (seed_text, exclude_source_id) = if let Some(aid) = article_id.filter(|s| !s.is_empty()) {
        let art = state.resolve_article(aid)?;
        match art {
            Some(a) => {
                let text = format!(
                    "{} {} {} {} {}",
                    a.title,
                    a.title_zh.as_deref().unwrap_or(""),
                    a.summary,
                    a.labels.join(" "),
                    a.content_html
                        .as_deref()
                        .unwrap_or("")
                        .chars()
                        .take(3000)
                        .collect::<String>()
                );
                (text, Some(a.id))
            }
            None => (query_text.unwrap_or("").to_string(), Some(aid.to_string())),
        }
    } else {
        (query_text.unwrap_or("").to_string(), None)
    };

    let q_terms = extract_terms(&seed_text);
    if q_terms.is_empty() {
        return Ok(json!({ "connections": [] }));
    }
    let q_tf = term_freq(&q_terms);

    let mut ranked_terms: Vec<(&String, &f64)> = q_tf.iter().collect();
    ranked_terms.sort_by(|a, b| b.1.partial_cmp(a.1).unwrap_or(std::cmp::Ordering::Equal));
    let top_seed_terms: Vec<String> = ranked_terms
        .into_iter()
        .filter(|(t, _)| t.chars().count() >= 3)
        .take(10)
        .map(|(t, _)| t.clone())
        .collect();

    let highlights = {
        let db = state.rss_read();
        let mut recalled = db.fts_recall_highlights_by_terms(&top_seed_terms, 200)?;
        if recalled.len() < 40 {
            let mut seen: HashSet<String> = recalled.iter().map(|h| h.id.clone()).collect();
            for h in db.list_highlights_limit(120).unwrap_or_default() {
                if seen.insert(h.id.clone()) {
                    recalled.push(h);
                }
            }
        }
        recalled
    };
    if highlights.is_empty() {
        return Ok(json!({ "connections": [] }));
    }

    let mut doc_tfs: Vec<(usize, HashMap<String, f64>)> = Vec::new();
    let mut df: HashMap<String, usize> = HashMap::new();
    for (idx, h) in highlights.iter().enumerate() {
        if exclude_source_id.as_deref() == Some(h.source_id.as_str()) {
            continue;
        }
        let body = format!(
            "{} {} {} {} {}",
            h.quote_orig,
            h.quote_zh,
            h.note,
            h.source_title,
            h.tags.join(" ")
        );
        let terms = extract_terms(&body);
        if terms.is_empty() {
            continue;
        }
        let tf = term_freq(&terms);
        for k in tf.keys() {
            *df.entry(k.clone()).or_insert(0) += 1;
        }
        doc_tfs.push((idx, tf));
    }

    let n_docs = (doc_tfs.len().max(1)) as f64;
    let idf: HashMap<String, f64> = df
        .into_iter()
        .map(|(k, c)| (k, ((n_docs + 1.0) / (c as f64 + 1.0)).ln() + 1.0))
        .collect();

    let mut scored: Vec<AmbientConnection> = Vec::new();
    for (idx, d_tf) in doc_tfs {
        let (sim, matched_terms) = score_tf_idf_cosine(&q_tf, &d_tf, &idf);
        if sim < 0.045 || matched_terms.is_empty() {
            continue;
        }
        let h = &highlights[idx];
        // Slight cross-modal serendipity boost for books, WeRead, media & Obsidian
        let cross_boost = match h.source_kind.as_str() {
            "weread" | "book" | "media" | "obsidian" => 1.12,
            _ => 1.0,
        };
        let final_score = ((sim * cross_boost * 100.0).min(99.0) * 10.0).round() / 10.0;
        scored.push(AmbientConnection {
            highlight_id: h.id.clone(),
            source_kind: h.source_kind.clone(),
            source_id: h.source_id.clone(),
            source_title: h.source_title.clone(),
            source_author: h.source_author.clone(),
            source_url: h.source_url.clone(),
            quote_orig: h.quote_orig.clone(),
            quote_zh: h.quote_zh.clone(),
            note: h.note.clone(),
            time_label: h.time_label.clone(),
            score: final_score,
            matched_terms,
            created_at: h.created_at,
        });
    }

    scored.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.created_at.cmp(&a.created_at))
    });
    // Ensure diversity: at most 2 highlights per source
    let mut per_source: HashMap<String, usize> = HashMap::new();
    let mut diverse = Vec::new();
    for item in scored {
        let cnt = per_source.entry(item.source_id.clone()).or_insert(0);
        if *cnt >= 2 {
            continue;
        }
        *cnt += 1;
        diverse.push(item);
        if diverse.len() >= limit.clamp(1, 20) {
            break;
        }
    }

    Ok(json!({ "connections": diverse }))
}

fn extract_around_keyword(raw: &str, needle_low: &str, max_chars: usize) -> String {
    let cleaned: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = cleaned.chars().collect();
    if chars.len() <= max_chars {
        return cleaned;
    }
    let low = cleaned.to_lowercase();
    if let Some(byte_pos) = low.find(needle_low) {
        let char_pos = low[..byte_pos].chars().count();
        let start = char_pos.saturating_sub(max_chars / 3);
        let end = (start + max_chars).min(chars.len());
        let slice: String = chars[start..end].iter().collect();
        return if start > 0 { format!("…{slice}") } else { slice };
    }
    chars.into_iter().take(max_chars).collect()
}

/// Cross-modal hybrid search across Highlights, Articles (RSS + Obsidian), Media Episodes (full history + zh titles + transcripts), and Books with RRF fusion.
pub fn hybrid_search_knowledge(
    state: &SipState,
    query: &str,
    source_types: Option<&[String]>,
    limit: usize,
) -> Result<Value> {
    let clean_q = query.trim();
    if clean_q.is_empty() {
        return Ok(json!({ "hits": [], "total": 0 }));
    }
    let q_low = clean_q.to_lowercase();
    let q_tokens: Vec<String> = clean_q
        .split_whitespace()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
        .collect();
    let q_terms = extract_terms(clean_q);
    let q_tf = term_freq(&q_terms);
    let filter_set: Option<HashSet<String>> = source_types.and_then(|arr| {
        if arr.is_empty() {
            None
        } else {
            Some(arr.iter().map(|s| s.to_ascii_lowercase()).collect())
        }
    });

    let allow = |k: &str| -> bool {
        match &filter_set {
            None => true,
            Some(set) => set.contains("all") || set.contains(k),
        }
    };

    let mut raw_docs: Vec<(BrainSearchHit, String)> = Vec::new();

    if allow("highlight") || allow("weread") || allow("obsidian") || allow("media") || allow("book") {
        let (matched_hls, recent_hls) = {
            let db = state.rss_read();
            let m = db.list_highlights(None, Some(clean_q)).unwrap_or_default();
            let r = db.list_highlights_limit(100).unwrap_or_default();
            (m, r)
        };
        let mut seen_hl_ids: HashSet<String> = HashSet::new();
        for h in matched_hls.into_iter().chain(recent_hls.into_iter()) {
            if !seen_hl_ids.insert(h.id.clone()) {
                continue;
            }
            if !allow("highlight") && !allow(&h.source_kind) {
                continue;
            }
            let text = format!(
                "{} {} {} {} {}",
                h.quote_orig,
                h.quote_zh,
                h.note,
                h.source_title,
                h.tags.join(" ")
            );
            raw_docs.push((
                BrainSearchHit {
                    kind: "highlight".to_string(),
                    id: h.id,
                    title: h.source_title,
                    subtitle: format!("{} · {}", h.source_kind, h.source_author),
                    snippet: h.quote_orig.chars().take(240).collect(),
                    url: h.source_url,
                    source_kind: h.source_kind,
                    score: 0.0,
                    matched_terms: Vec::new(),
                },
                text,
            ));
        }
    }

    if allow("article") || allow("rss") || allow("obsidian") {
        let mut seen_article_ids: HashSet<String> = HashSet::new();
        let (matched_arts, recent_arts) = {
            let db = state.rss_read();
            let m = db
                .list_articles(None, None, None, None, false, false, Some(clean_q), 80)
                .unwrap_or_default();
            let r = db
                .list_articles(None, None, None, None, false, false, None, 40)?;
            (m, r)
        };
        for a in matched_arts.into_iter().chain(recent_arts.into_iter()) {
            if !seen_article_ids.insert(a.id.clone()) {
                continue;
            }
            let k = if a.origin == "obsidian" {
                "obsidian"
            } else {
                "rss"
            };
            if !allow("article") && !allow(k) {
                continue;
            }
            let text = format!(
                "{} {} {} {} {} {}",
                a.title,
                a.title_zh.as_deref().unwrap_or(""),
                a.summary,
                a.source_name,
                a.doc_note.as_deref().unwrap_or(""),
                a.labels.join(" ")
            );
            raw_docs.push((
                BrainSearchHit {
                    kind: if a.origin == "obsidian" {
                        "obsidian".to_string()
                    } else {
                        "article".to_string()
                    },
                    id: a.id,
                    title: a.title_zh.unwrap_or(a.title),
                    subtitle: a.source_name,
                    snippet: a.summary.chars().take(240).collect(),
                    url: a.link,
                    source_kind: a.origin,
                    score: 0.0,
                    matched_terms: Vec::new(),
                },
                text,
            ));
        }
    }

    if allow("episode") || allow("media") {
        let custom_show_names = state.rss_read().get_media_show_names();
        let primary_needle = q_tokens.first().map(String::as_str).unwrap_or(q_low.as_str());
        let like_pat = format!("%{primary_needle}%");

        struct LightEpisode {
            id: String,
            show_id: String,
            title: String,
            show_title: String,
            duration: f64,
            is_video: bool,
            link: String,
        }

        let (all_eps, tr_map, title_zh_blobs, content_snippets) = {
            let conn = state.subcast.db.lock();
            let mut eps_out: Vec<LightEpisode> = Vec::new();
            if let Ok(mut st) = conn.prepare(
                "SELECT e.id, e.show_id, e.title, COALESCE(s.title, ''), COALESCE(e.duration, 0.0),
                        (e.video_id IS NOT NULL AND e.video_id != ''), COALESCE(e.link, '')
                 FROM episodes e
                 LEFT JOIN shows s ON s.id = e.show_id
                 ORDER BY e.published DESC",
            ) {
                if let Ok(rows) = st.query_map([], |r| {
                    Ok(LightEpisode {
                        id: r.get(0)?,
                        show_id: r.get(1)?,
                        title: r.get(2)?,
                        show_title: r.get(3)?,
                        duration: r.get(4)?,
                        is_video: r.get(5)?,
                        link: r.get(6)?,
                    })
                }) {
                    eps_out.extend(rows.flatten());
                }
            }

            let mut tr_cache_map: HashMap<String, String> = HashMap::new();
            if let Ok(mut st) = conn.prepare("SELECT key, value FROM tr_cache") {
                if let Ok(rows) = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                    for (k, v) in rows.flatten() {
                        tr_cache_map.insert(k, v);
                    }
                }
            }

            let mut blob_titles: HashMap<String, String> = HashMap::new();
            if let Ok(mut st) = conn.prepare("SELECT episode_id, data FROM blobs WHERE kind = 'title-zh'") {
                if let Ok(rows) = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                    for (eid, val) in rows.flatten() {
                        if !val.trim().is_empty() {
                            blob_titles.insert(eid, val);
                        }
                    }
                }
            }

            let mut snippets: HashMap<String, String> = HashMap::new();
            if !primary_needle.is_empty() {
                if let Ok(mut st) = conn.prepare(
                    "SELECT episode_id, segments FROM transcripts WHERE segments LIKE ?1 LIMIT 60",
                ) {
                    if let Ok(rows) = st.query_map([&like_pat], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                    }) {
                        for (eid, raw_segs) in rows.flatten() {
                            if let Ok(segs) = serde_json::from_str::<Vec<Segment>>(&raw_segs) {
                                if let Some(hit_seg) = segs
                                    .iter()
                                    .find(|s| s.text.to_lowercase().contains(primary_needle))
                                {
                                    snippets.insert(eid, hit_seg.text.chars().take(220).collect());
                                    continue;
                                }
                            }
                            snippets.insert(eid, extract_around_keyword(&raw_segs, primary_needle, 180));
                        }
                    }
                }
                if let Ok(mut st) = conn.prepare(
                    "SELECT episode_id, kind, data FROM blobs
                     WHERE kind IN ('zh:zh-CN', 'article', 'guide') AND data LIKE ?1 LIMIT 60",
                ) {
                    if let Ok(rows) = st.query_map([&like_pat], |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                        ))
                    }) {
                        for (eid, kind, data) in rows.flatten() {
                            if snippets.contains_key(&eid) {
                                continue;
                            }
                            if kind.starts_with("zh:") {
                                if let Ok(lines) = serde_json::from_str::<Vec<Option<String>>>(&data) {
                                    if let Some(line) = lines
                                        .into_iter()
                                        .flatten()
                                        .find(|l| l.to_lowercase().contains(primary_needle))
                                    {
                                        snippets.insert(eid, line.chars().take(220).collect());
                                        continue;
                                    }
                                }
                            }
                            snippets.insert(eid, extract_around_keyword(&data, primary_needle, 180));
                        }
                    }
                }
            }

            (eps_out, tr_cache_map, blob_titles, snippets)
        };

        let mut matched_count = 0usize;
        let mut fallback_recent = 0usize;
        for ep in all_eps {
            let show_name = custom_show_names
                .get(&ep.show_id)
                .filter(|s| !s.trim().is_empty())
                .cloned()
                .unwrap_or_else(|| ep.show_title.clone());
            let ai_k = short_hash(&format!("bilingual-ai-v2|zh-CN|{}", ep.title), 24);
            let tr_k = short_hash(&format!("zh-CN|{}", ep.title), 24);
            let zh_title = tr_map
                .get(&ai_k)
                .or_else(|| tr_map.get(&tr_k))
                .or_else(|| title_zh_blobs.get(&ep.id))
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty() && s != ep.title.trim());
            let content_hit = content_snippets.get(&ep.id).cloned();

            let combined = format!(
                "{} {} {} {}",
                ep.title,
                zh_title.as_deref().unwrap_or(""),
                show_name,
                content_hit.as_deref().unwrap_or("")
            );
            let comb_low = combined.to_lowercase();
            let direct_hit = content_hit.is_some()
                || comb_low.contains(&q_low)
                || q_tokens.iter().any(|t| comb_low.contains(t))
                || q_terms.iter().any(|t| comb_low.contains(t));

            if direct_hit {
                if matched_count >= 160 {
                    continue;
                }
                matched_count += 1;
            } else if fallback_recent < 24 {
                fallback_recent += 1;
            } else {
                continue;
            }

            let mins = ep.duration.floor() as i64 / 60;
            let dur_label = if mins >= 60 {
                format!("{}h{}m", mins / 60, mins % 60)
            } else if mins >= 1 {
                format!("{}m", mins)
            } else {
                String::new()
            };
            let subtitle = match (show_name.is_empty(), dur_label.is_empty()) {
                (false, false) => format!("{show_name} · {dur_label}"),
                (false, true) => show_name.clone(),
                (true, false) => dur_label,
                (true, true) => "音视频单集".to_string(),
            };
            let display_title = zh_title.clone().unwrap_or_else(|| ep.title.clone());
            let snippet = if let Some( snip ) = content_hit {
                snip
            } else if zh_title.is_some() {
                ep.title.chars().take(220).collect()
            } else {
                show_name
            };
            let source_kind = if ep.is_video {
                "youtube".to_string()
            } else {
                "podcast".to_string()
            };
            raw_docs.push((
                BrainSearchHit {
                    kind: "episode".to_string(),
                    id: ep.id,
                    title: display_title,
                    subtitle,
                    snippet,
                    url: ep.link,
                    source_kind,
                    score: 0.0,
                    matched_terms: Vec::new(),
                },
                combined,
            ));
        }
    }

    if allow("book") {
        let books = state.book_db.lock().list_books().unwrap_or_default();
        for b in books {
            let text = format!("{} {} {} {}", b.title, b.author, b.description, b.tags);
            raw_docs.push((
                BrainSearchHit {
                    kind: "book".to_string(),
                    id: b.id.clone(),
                    title: b.title,
                    subtitle: b.author,
                    snippet: b.description.chars().take(220).collect(),
                    url: format!("sip://book/{}", b.id),
                    source_kind: "book".to_string(),
                    score: 0.0,
                    matched_terms: Vec::new(),
                },
                text,
            ));
        }
    }

    // Compute IDF + exact substring rank + cosine rank, then fuse with Reciprocal Rank Fusion (RRF)
    let mut tfs = Vec::with_capacity(raw_docs.len());
    let mut df: HashMap<String, usize> = HashMap::new();
    for (_hit, text) in &raw_docs {
        let terms = extract_terms(text);
        let tf = term_freq(&terms);
        for k in tf.keys() {
            *df.entry(k.clone()).or_insert(0) += 1;
        }
        tfs.push(tf);
    }
    let n = (raw_docs.len().max(1)) as f64;
    let idf: HashMap<String, f64> = df
        .into_iter()
        .map(|(k, c)| (k, ((n + 1.0) / (c as f64 + 1.0)).ln() + 1.0))
        .collect();

    let mut exact_ranked: Vec<(usize, f64)> = Vec::new();
    let mut sem_ranked: Vec<(usize, f64, Vec<String>)> = Vec::new();
    for (idx, (hit, text)) in raw_docs.iter().enumerate() {
        let low = text.to_lowercase();
        let title_low = hit.title.to_lowercase();
        let mut ex_score = 0.0;
        if title_low.contains(&q_low) {
            ex_score += 3.0;
        } else if q_tokens.len() > 1 && q_tokens.iter().all(|t| title_low.contains(t)) {
            ex_score += 2.4;
        }
        if low.contains(&q_low) {
            ex_score += 1.5;
        } else if q_tokens.len() > 1 && q_tokens.iter().all(|t| low.contains(t)) {
            ex_score += 1.2;
        }
        if ex_score > 0.0 {
            exact_ranked.push((idx, ex_score));
        }
        let (cos, matched) = score_tf_idf_cosine(&q_tf, &tfs[idx], &idf);
        if cos > 0.03 {
            sem_ranked.push((idx, cos, matched));
        }
    }

    exact_ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    sem_ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    let k_rrf = 30.0;
    let mut rrf_scores: HashMap<usize, f64> = HashMap::new();
    let mut matched_map: HashMap<usize, Vec<String>> = HashMap::new();
    for (rank, (idx, _)) in exact_ranked.into_iter().enumerate() {
        *rrf_scores.entry(idx).or_insert(0.0) += 1.2 / (k_rrf + rank as f64 + 1.0);
    }
    for (rank, (idx, _, terms)) in sem_ranked.into_iter().enumerate() {
        *rrf_scores.entry(idx).or_insert(0.0) += 1.0 / (k_rrf + rank as f64 + 1.0);
        matched_map.insert(idx, terms);
    }

    let mut ranked: Vec<(usize, f64)> = rrf_scores.into_iter().collect();
    ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    let cap = limit.clamp(1, 50);
    let total = ranked.len();
    let mut hits = Vec::new();
    for (idx, sc) in ranked.into_iter().take(cap) {
        let mut hit = raw_docs[idx].0.clone();
        hit.score = (sc * 1000.0).round() / 10.0;
        hit.matched_terms = matched_map.remove(&idx).unwrap_or_default();
        hits.push(hit);
    }

    Ok(json!({ "hits": hits, "total": total }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_bilingual_cjk_and_english_terms() {
        let terms = extract_terms("Agent Memory 架构与强化学习 Memory System");
        assert!(terms.iter().any(|t| t == "agent"));
        assert!(terms.iter().any(|t| t == "memory"));
        assert!(terms.iter().any(|t| t == "架构"));
        assert!(terms.iter().any(|t| t == "强化"));
    }

    #[test]
    fn recalls_episodes_beyond_400_cap_and_matches_tr_cache_zh_titles_and_transcripts() -> Result<()> {
        let state = SipState::global()?;
        {
            let conn = state.subcast.db.lock();
            conn.execute(
                "INSERT OR REPLACE INTO shows(id, kind, title, feed_url, updated_at)
                 VALUES('show-deep-500', 'podcast', 'Modern Wisdom', 'https://example.com/mw.xml', 1)",
                [],
            )?;
            let tx = conn.unchecked_transaction()?;
            // Insert 460 newer filler episodes so older episodes sit well past the old 400-episode hard limit
            for i in 0..460 {
                tx.execute(
                    "INSERT OR REPLACE INTO episodes(id, show_id, guid, title, published, duration)
                     VALUES(?1, 'show-deep-500', ?1, ?2, ?3, 1800.0)",
                    rusqlite::params![
                        format!("ep-filler-{i}"),
                        format!("Daily Filler Episode Number {i}"),
                        1_700_500_000_i64 - i as i64
                    ],
                )?;
            }
            // Episode #480: English title only in `episodes`, Chinese translation in `tr_cache`
            let deep_en_title = "How To Get Rich Without Getting Lucky";
            tx.execute(
                "INSERT OR REPLACE INTO episodes(id, show_id, guid, title, published, duration)
                 VALUES('ep-deep-naval-480', 'show-deep-500', 'g-480', ?1, 1600000000, 3900.0)",
                rusqlite::params![deep_en_title],
            )?;
            let tr_key = short_hash(&format!("zh-CN|{deep_en_title}"), 24);
            subcast_core::db::tr_put(&tx, &tr_key, "纳瓦尔：如何不靠运气致富")?;

            // Episode #481: Keyword exists ONLY inside its saved transcript!
            tx.execute(
                "INSERT OR REPLACE INTO episodes(id, show_id, guid, title, published, duration)
                 VALUES('ep-deep-transcript-481', 'show-deep-500', 'g-481', 'Episode 12: Quiet Focus', 1590000000, 2400.0)",
                [],
            )?;
            tx.execute(
                "INSERT OR REPLACE INTO transcripts(episode_id, source, language, segments, created_at)
                 VALUES('ep-deep-transcript-481', 'local', 'zh', '[{\"start\":12.0,\"end\":18.0,\"text\":\"注意力是你唯一真正拥有的稀缺货币\"}]', 1)",
                [],
            )?;
            tx.commit()?;
        }

        let res_zh = hybrid_search_knowledge(&state, "纳瓦尔", Some(&["episode".to_string()]), 20)?;
        let hits_zh = res_zh["hits"].as_array().expect("hits array");
        assert!(
            hits_zh.iter().any(|h| {
                h["id"].as_str() == Some("ep-deep-naval-480")
                    && h["title"].as_str() == Some("纳瓦尔：如何不靠运气致富")
            }),
            "expected episode beyond 400 cap to match tr_cache Chinese title, got: {hits_zh:?}"
        );

        let res_tr = hybrid_search_knowledge(&state, "稀缺货币", Some(&["episode".to_string()]), 20)?;
        let hits_tr = res_tr["hits"].as_array().expect("hits array");
        assert!(
            hits_tr.iter().any(|h| {
                h["id"].as_str() == Some("ep-deep-transcript-481")
                    && h["snippet"].as_str().unwrap_or("").contains("稀缺货币")
            }),
            "expected episode beyond 400 cap to match saved transcript segment, got: {hits_tr:?}"
        );
        Ok(())
    }
}
