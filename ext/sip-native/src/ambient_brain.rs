/**
 * [INPUT]: depends on serde, serde_json, state::SipState, rss_db::{HighlightItem, RssArticle}, subcast_core::{db, model::{Segment, short_hash}}
 * [OUTPUT]: exports cross-modal bilingual hybrid search across highlights, full-history articles, books, Obsidian notes, and ALL SubCast media episodes (including `tr_cache`/`title-zh` translated Chinese titles and transcript/guide/deep-read content, with exact + multi-token + CJK/EN bigram IDF cosine + RRF fusion) and precision-gated Ambient Connections recommender (markup/URL stripping, CJK bigrams+trigrams & particle/generic filtering, field-weighted query building, full-library recall excluding book-title hijack, overlap-collapsing phrase merging, strict multi-path admission gate)
 * [POS]: Local privacy-first personal knowledge brain powering Ambient Connections while reading, Cmd+K Spotlight, and sip-mcp retrieval
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
use crate::state::SipState;
use anyhow::Result;
use once_cell::sync::Lazy;
use regex::Regex;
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
    "to", "of", "in", "it", "is", "on", "at", "as", "by", "be", "or", "an", "am", "do", "no",
    "so", "up", "if", "my", "me", "we", "he", "us", "go", "oh", "ok", "re", "vs",
    "the", "and", "for", "that", "this", "with", "from", "have", "are", "was", "were", "not",
    "but", "you", "your", "our", "their", "about", "into", "more", "can", "will", "just", "what",
    "when", "how", "why", "all", "one", "out", "use", "using", "http", "https", "www", "com",
    "has", "had", "did", "her", "him", "his", "she", "its", "who", "any", "may", "now", "too",
    "yet", "off", "own", "two", "get", "got", "let", "put", "say", "see", "way", "new", "day",
    "also", "been", "being", "both", "came", "come", "could", "does", "done", "each", "even",
    "here", "know", "like", "make", "many", "most", "much", "must", "only", "other", "over",
    "said", "same", "should", "some", "such", "take", "than", "them", "then", "there", "these",
    "they", "those", "very", "want", "well", "where", "which", "while", "would", "don", "doesn",
    "didn", "won", "isn", "aren", "wasn", "weren", "ve", "ll",
    "我们", "你们", "他们", "这个", "那个", "一个", "可以", "不是", "没有", "已经", "就是", "进行",
    "通过", "以及", "因为", "所以", "如果", "但是", "还是", "什么", "如何", "怎么", "自己", "时候",
    "需要", "非常", "可能", "应该", "文章", "内容", "阅读", "笔记",
];

const MEANINGFUL_2CHAR: &[&str] = &[
    "ai", "ml", "dl", "rl", "ui", "ux", "os", "db", "io", "ip", "go", "js", "ts", "py", "rs",
    "vr", "ar", "xr", "3d", "4k", "5g", "kv", "qa", "pm", "vc", "pe", "hn", "k3", "v3", "o1",
    "o3", "r1", "llm",
];

static STOPWORD_SET: Lazy<HashSet<&'static str>> = Lazy::new(|| STOPWORDS.iter().copied().collect());
static MEANINGFUL_2CHAR_SET: Lazy<HashSet<&'static str>> =
    Lazy::new(|| MEANINGFUL_2CHAR.iter().copied().collect());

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
            let all_digits = low.chars().all(|c| c.is_ascii_digit());
            let keep = if low.len() >= 3 {
                !stop.contains(low.as_str()) && !all_digits
            } else {
                !stop.contains(low.as_str())
                    && (MEANINGFUL_2CHAR_SET.contains(low.as_str())
                        || (low.chars().any(|c| c.is_ascii_alphabetic())
                            && low.chars().any(|c| c.is_ascii_digit())))
            };
            if keep {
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

const HTML_WEB_STOPWORDS: &[&str] = &[
    "html", "htm", "head", "body", "meta", "title", "href", "src", "img", "div", "span", "class",
    "style", "width", "height", "font", "color", "rgba", "rgb", "px", "rem", "em", "alt", "target",
    "blank", "rel", "noopener", "noreferrer", "blockquote", "strong", "figcaption", "figure",
    "header", "footer", "section", "aside", "nav", "table", "thead", "tbody", "button", "script",
    "iframe", "webp", "jpeg", "jpg", "png", "svg", "gif", "mp4", "mp3", "m3u8", "cdn", "utm",
    "nbsp", "quot", "amp", "apos", "http", "https", "www", "com", "org", "net", "true", "false",
    "null", "undefined", "auto", "none", "block", "inline", "flex", "grid", "center", "left",
    "right", "border", "margin", "padding", "display", "position", "overflow", "pointer",
];

const AMBIENT_GENERIC_EN: &[&str] = &[
    "time", "times", "year", "years", "month", "months", "week", "weeks", "day", "days", "today",
    "yesterday", "tomorrow", "thing", "things", "people", "person", "world", "part", "parts",
    "case", "cases", "point", "points", "fact", "facts", "work", "works", "good", "great", "best",
    "better", "first", "last", "next", "long", "short", "high", "low", "real", "true", "news",
    "media", "article", "articles", "post", "posts", "read", "reading", "page", "pages", "link",
    "links", "company", "companies", "industry", "report", "reports", "story", "stories", "update",
    "updates", "share", "video", "videos", "image", "images", "photo", "photos", "still", "even",
    "back", "down", "over", "around", "through", "between", "under", "after", "before", "during",
    "since", "until", "without", "within", "never", "always", "often", "sometimes", "actually",
    "really", "almost", "already", "though", "however", "because", "whether", "either", "neither",
    "every", "another", "something", "anything", "nothing", "everything", "someone", "anyone",
    "everyone", "going", "doing", "making", "getting", "taking", "looking", "saying", "called",
    "means", "mean", "need", "needs", "used", "uses", "give", "gives", "given", "show", "shows",
    "shown", "find", "found", "keep", "kept", "help", "helps", "turn", "turns", "move", "moves",
    "start", "started", "based", "built", "build", "using", "across", "among", "against", "toward",
    "towards", "might", "shall", "ought", "able", "like", "just", "also", "much", "many",
];

const AMBIENT_GENERIC_ZH: &[&str] = &[
    "媒体", "世界", "全球", "中国", "美国", "国内", "国外", "海外", "公司", "企业", "行业", "领域",
    "市场", "时代", "历史", "未来", "社会", "人类", "生活", "人生", "工作", "时间", "问题", "方法",
    "方式", "方案", "过程", "结果", "效果", "原因", "理由", "影响", "意义", "价值", "目标", "方向",
    "趋势", "变化", "发展", "提高", "提升", "增加", "减少", "降低", "出现", "产生", "形成", "实现",
    "完成", "解决", "处理", "提供", "支持", "包含", "包括", "涉及", "相关", "重要", "关键", "核心",
    "主要", "基本", "简单", "复杂", "不同", "相同", "类似", "特别", "特殊", "具体", "实际", "真实",
    "正常", "普通", "一般", "常见", "典型", "传统", "现代", "全新", "最新", "最大", "最小", "最好",
    "更好", "更多", "更少", "过去", "以前", "之后", "第一", "第二", "第三", "方面", "部分", "情况",
    "状态", "条件", "环境", "背景", "基础", "前提", "原则", "规则", "标准", "水平", "程度", "范围",
    "规模", "数量", "比例", "机会", "挑战", "特点", "特征", "表现", "能力", "经验", "内容", "文章",
    "报道", "消息", "新闻", "观点", "想法", "理解", "感觉", "感受", "体验", "故事", "案例", "例子",
    "现象", "本质", "关系", "联系", "区别", "差异", "对比", "选择", "决定", "行动", "行为", "大家",
    "朋友", "作者", "研究", "报告", "分析", "总结", "介绍", "说明", "讨论", "分享", "推荐", "记录",
    "笔记", "合集", "动态", "系列", "专题", "章节", "目录", "正文", "标题", "封面", "来源", "原文",
    "译文", "翻译", "改写", "解读", "评论", "回复", "转发", "点赞", "收藏", "订阅", "关注", "发布",
    "更新", "下载", "安装", "打开", "点击", "查看", "使用", "利用", "应用", "巨头", "今年", "去年",
    "最近", "如今", "当下", "小时", "分钟", "今天", "昨天", "明天", "开始", "继续", "正在", "曾经",
    "现在", "目前", "其实", "当然", "必须", "应该", "需要", "能够", "无法", "不能", "不会", "不要",
    "不仅", "只要", "只有", "无论", "不管", "即使", "尽管", "所有", "每个", "任何", "其他", "别的",
    "真正", "确实", "大概", "几乎", "认为", "觉得", "发现", "表示", "指出", "提到", "知道", "看到",
    "听到", "想要", "希望", "成为", "作为", "关于", "对于", "由于", "按照", "根据", "同时", "另外",
    "此外", "因此", "于是", "这样", "那样", "这么", "那么", "这里", "那里", "其中", "之间", "而且",
    "并且", "或者", "甚至", "虽然", "然而", "不过", "已经", "一直", "依然", "仍然", "往往", "通常",
    "有时", "经常", "总是", "突然", "逐渐", "渐渐", "直接", "间接", "完全", "彻底", "足够", "至少",
    "最多", "左右", "以上", "以下", "之内", "之外", "之前", "之后", "以来", "以后", "以前", "整个",
    "全部", "部分", "多数", "少数", "大量", "少量", "许多", "一些", "一点", "一种", "东西",
    "事情", "地方", "时候", "目的", "作用", "功能", "性质", "角度", "层面", "维度",
    "流媒体", "全世界", "互联网", "高质量", "进一步", "换句话", "事实上", "实际上", "大多数",
    "越来越", "不一样", "有没有", "为什么", "怎么样", "是不是", "可以说", "也就是", "尤其是",
];

static HTML_WEB_STOPWORD_SET: Lazy<HashSet<&'static str>> =
    Lazy::new(|| HTML_WEB_STOPWORDS.iter().copied().collect());
static AMBIENT_GENERIC_EN_SET: Lazy<HashSet<&'static str>> =
    Lazy::new(|| AMBIENT_GENERIC_EN.iter().copied().collect());
static AMBIENT_GENERIC_ZH_SET: Lazy<HashSet<&'static str>> =
    Lazy::new(|| AMBIENT_GENERIC_ZH.iter().copied().collect());

static RE_SCRIPT_STYLE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?is)<(?:script|style)[^>]*>.*?</(?:script|style)>").expect("valid script regex")
});
static RE_HTML_COMMENT: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?s)<!--.*?-->").expect("valid comment regex"));
static RE_HTML_TAG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?s)<[^>]+>").expect("valid html tag regex"));
static RE_MD_IMAGE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"!\[[^\]]*\]\([^)]*\)").expect("valid md image regex"));
static RE_MD_LINK: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\[([^\]]+)\]\([^)]*\)").expect("valid md link regex"));
static RE_URL: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:https?://|www\.)\S+").expect("valid url regex"));

fn is_cjk_particle(c: char) -> bool {
    matches!(
        c,
        '的' | '了' | '着' | '吗' | '呢' | '吧' | '啊' | '呀' | '哦' | '嘛' | '啦' | '哇'
            | '么' | '们' | '这' | '那' | '哪' | '啥' | '就' | '都' | '也' | '很' | '太'
            | '把' | '被' | '给' | '让' | '却' | '嗯' | '呗' | '哟'
    )
}

/// Strips HTML/scripts/styles/comments, Markdown images/links, and bare URLs, decoding common entities.
fn strip_markup_and_urls(raw: &str, max_chars: usize) -> String {
    if raw.is_empty() || max_chars == 0 {
        return String::new();
    }
    let no_scripts = RE_SCRIPT_STYLE.replace_all(raw, " ");
    let no_comments = RE_HTML_COMMENT.replace_all(&no_scripts, " ");
    let no_tags = RE_HTML_TAG.replace_all(&no_comments, " ");
    let decoded = no_tags
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'");
    let no_md_img = RE_MD_IMAGE.replace_all(&decoded, " ");
    let unwrapped_links = RE_MD_LINK.replace_all(&no_md_img, "$1");
    let no_urls = RE_URL.replace_all(&unwrapped_links, " ");

    let mut out = String::with_capacity(no_urls.len().min(max_chars * 3));
    let mut chars_written = 0usize;
    let mut prev_ws = true;
    for ch in no_urls.chars() {
        if ch.is_whitespace() {
            if !prev_ws {
                if chars_written >= max_chars {
                    break;
                }
                out.push(' ');
                chars_written += 1;
                prev_ws = true;
            }
        } else {
            if chars_written >= max_chars {
                break;
            }
            out.push(ch);
            chars_written += 1;
            prev_ws = false;
        }
    }
    out.trim().to_string()
}

fn keep_ambient_ascii_token(low: &str) -> bool {
    if low.len() < 2 {
        return false;
    }
    if low.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return false;
    }
    let stop = &*STOPWORD_SET;
    let html_stop = &*HTML_WEB_STOPWORD_SET;
    let gen_en = &*AMBIENT_GENERIC_EN_SET;
    if stop.contains(low) || html_stop.contains(low) || gen_en.contains(low) {
        return false;
    }
    if low.contains('-') {
        return low.len() >= 3
            && low.chars().any(|c| c.is_ascii_alphabetic())
            && low.split('-').all(|p| !p.is_empty());
    }
    if low.len() >= 3 {
        true
    } else {
        MEANINGFUL_2CHAR_SET.contains(low)
            || (low.chars().any(|c| c.is_ascii_alphabetic())
                && low.chars().any(|c| c.is_ascii_digit()))
    }
}

/// Extracts high-signal ambient recall terms:
/// - ASCII words & hyphenated entity/model compounds (e.g. `kimi-k3` + `kimi` + `k3`)
/// - CJK bigrams AND trigrams with particle/generic/stopword filtering
fn extract_ambient_terms(text: &str) -> Vec<String> {
    let stop = &*STOPWORD_SET;
    let gen_zh = &*AMBIENT_GENERIC_ZH_SET;
    let mut terms: Vec<String> = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_run: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        let trimmed = buf.trim_matches('-');
        if !trimmed.is_empty() {
            let low = trimmed.to_ascii_lowercase();
            if low.contains('-') {
                let parts: Vec<&str> = low.split('-').filter(|p| !p.is_empty()).collect();
                if parts.len() >= 2 && keep_ambient_ascii_token(&low) {
                    out.push(low.clone());
                }
                for part in parts {
                    if keep_ambient_ascii_token(part) {
                        out.push(part.to_string());
                    }
                }
            } else if keep_ambient_ascii_token(&low) {
                out.push(low);
            }
        }
        buf.clear();
    };

    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        if run.len() >= 2 {
            for w in run.windows(2) {
                if w.iter().any(|&c| is_cjk_particle(c)) {
                    continue;
                }
                let s: String = w.iter().collect();
                if !stop.contains(s.as_str()) && !gen_zh.contains(s.as_str()) {
                    out.push(s);
                }
            }
        }
        if run.len() >= 3 {
            for w in run.windows(3) {
                if w.iter().any(|&c| is_cjk_particle(c)) {
                    continue;
                }
                let s: String = w.iter().collect();
                if !stop.contains(s.as_str()) && !gen_zh.contains(s.as_str()) {
                    out.push(s);
                }
            }
        }
        run.clear();
    };

    for ch in text.chars().take(12_000) {
        if ch.is_ascii_alphanumeric() {
            if !cjk_run.is_empty() {
                flush_cjk(&mut cjk_run, &mut terms);
            }
            ascii_buf.push(ch);
        } else if ch == '-' {
            if !cjk_run.is_empty() {
                flush_cjk(&mut cjk_run, &mut terms);
            }
            if !ascii_buf.is_empty() && !ascii_buf.ends_with('-') {
                ascii_buf.push('-');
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

fn is_all_cjk(s: &str) -> bool {
    !s.is_empty() && s.chars().all(is_cjk)
}

fn is_specific_ambient_term(term: &str) -> bool {
    if is_all_cjk(term) {
        term.chars().count() >= 3
    } else if term.is_ascii() {
        let low = term.to_ascii_lowercase();
        if AMBIENT_GENERIC_EN_SET.contains(low.as_str())
            || HTML_WEB_STOPWORD_SET.contains(low.as_str())
            || STOPWORD_SET.contains(low.as_str())
        {
            return false;
        }
        low.len() >= 3
            || (low.chars().any(|c| c.is_ascii_alphabetic())
                && low.chars().any(|c| c.is_ascii_digit()))
    } else {
        term.chars().count() >= 3
    }
}

fn score_tf_idf_cosine_with_details(
    q_tf: &HashMap<String, f64>,
    d_tf: &HashMap<String, f64>,
    idf: &HashMap<String, f64>,
) -> (f64, Vec<(String, f64)>, f64) {
    let mut dot = 0.0;
    let mut q_norm_sq = 0.0;
    let mut d_norm_sq = 0.0;
    let mut matched_d_sq = 0.0;
    let mut matched: Vec<(String, f64)> = Vec::new();

    for (t, &qw) in q_tf {
        let w = *idf.get(t).unwrap_or(&1.5);
        let qv = qw * w;
        q_norm_sq += qv * qv;
        if let Some(&dw) = d_tf.get(t) {
            let dv = dw * w;
            dot += qv * dv;
            matched_d_sq += dv * dv;
            matched.push((t.clone(), qv * dv));
        }
    }
    for (t, &dw) in d_tf {
        let w = *idf.get(t).unwrap_or(&1.5);
        let dv = dw * w;
        d_norm_sq += dv * dv;
    }
    if dot <= 0.0 || q_norm_sq <= 0.0 || d_norm_sq <= 0.0 {
        return (0.0, Vec::new(), 0.0);
    }
    matched.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let sim = dot / (q_norm_sq.sqrt() * d_norm_sq.sqrt());
    let matched_d_ratio = (matched_d_sq / d_norm_sq).clamp(0.0, 1.0);
    (sim, matched, matched_d_ratio)
}

#[derive(Clone, Debug)]
struct CollapsedMatch {
    term: String,
    score: f64,
    is_core: bool,
    is_title: bool,
    is_specific: bool,
}

fn cjk_overlap_len(a: &str, b: &str) -> usize {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let max_k = ac.len().min(bc.len());
    for k in (1..=max_k).rev() {
        if ac[ac.len() - k..] == bc[..k] {
            return k;
        }
    }
    0
}

fn has_non_merging_cjk_overlap(a: &str, b: &str) -> bool {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    // Exact overlap suffix/prefix >= 1 char (when already checked not mergeable)
    cjk_overlap_len(a, b) > 0
        || cjk_overlap_len(b, a) > 0
        || (ac.len() >= 2 && bc.len() >= 2 && ac[0] == bc[0] && ac[1] == bc[1])
}

/// Deduplicates substring-contained tokens (e.g. `kimi` inside `kimi-k3`), merges overlapping
/// CJK n-grams whose contiguous span appears in BOTH query and highlight text (e.g. `强化` +
/// `化学` + `学习` -> `强化学习`), and suppresses unmerged overlapping n-grams so they never
/// inflate distinct match counts.
fn collapse_overlapping_matches(
    raw_matched: &[(String, f64)],
    query_text_low: &str,
    doc_text_low: &str,
    core_terms: &HashSet<String>,
    title_terms: &HashSet<String>,
) -> Vec<CollapsedMatch> {
    if raw_matched.is_empty() {
        return Vec::new();
    }
    let mut items: Vec<CollapsedMatch> = raw_matched
        .iter()
        .map(|(t, sc)| CollapsedMatch {
            term: t.clone(),
            score: *sc,
            is_core: core_terms.contains(t),
            is_title: title_terms.contains(t),
            is_specific: is_specific_ambient_term(t),
        })
        .collect();

    // Sort longest first (ties by score desc) so container terms drop nested substrings cleanly.
    items.sort_by(|a, b| {
        b.term
            .chars()
            .count()
            .cmp(&a.term.chars().count())
            .then_with(|| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal))
    });

    // Step A: Drop terms strictly contained inside a longer already-kept term.
    let mut deduped: Vec<CollapsedMatch> = Vec::new();
    for item in items {
        let low = item.term.to_lowercase();
        let mut absorbed = false;
        for kept in &mut deduped {
            let kept_low = kept.term.to_lowercase();
            if kept_low != low && kept_low.contains(&low) {
                kept.is_core |= item.is_core;
                kept.is_title |= item.is_title;
                kept.is_specific |= item.is_specific;
                if item.score > kept.score {
                    kept.score = item.score;
                }
                absorbed = true;
                break;
            }
        }
        if !absorbed {
            deduped.push(item);
        }
    }

    // Step B: Iteratively merge overlapping CJK spans when the merged phrase exists in BOTH texts.
    let mut merged_any = true;
    while merged_any {
        merged_any = false;
        'outer: for i in 0..deduped.len() {
            if !is_all_cjk(&deduped[i].term) {
                continue;
            }
            for j in 0..deduped.len() {
                if i == j || !is_all_cjk(&deduped[j].term) {
                    continue;
                }
                let ov = cjk_overlap_len(&deduped[i].term, &deduped[j].term);
                if ov == 0 || ov >= deduped[j].term.chars().count() {
                    continue;
                }
                let tail: String = deduped[j].term.chars().skip(ov).collect();
                let candidate = format!("{}{}", deduped[i].term, tail);
                if candidate.chars().count() <= 10
                    && query_text_low.contains(&candidate)
                    && doc_text_low.contains(&candidate)
                {
                    let second = deduped.remove(j);
                    let target_idx = if j < i { i - 1 } else { i };
                    deduped[target_idx].term = candidate;
                    deduped[target_idx].score = deduped[target_idx].score.max(second.score)
                        + second.score * 0.25;
                    deduped[target_idx].is_core |= second.is_core;
                    deduped[target_idx].is_title |= second.is_title;
                    deduped[target_idx].is_specific = true;
                    merged_any = true;
                    break 'outer;
                }
            }
        }
    }

    // Step C: Drop any remaining substring-contained terms created after merging.
    deduped.sort_by(|a, b| {
        b.term
            .chars()
            .count()
            .cmp(&a.term.chars().count())
            .then_with(|| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal))
    });
    let mut sub_clean: Vec<CollapsedMatch> = Vec::new();
    for item in deduped {
        let low = item.term.to_lowercase();
        let mut absorbed = false;
        for kept in &mut sub_clean {
            let kept_low = kept.term.to_lowercase();
            if kept_low != low && kept_low.contains(&low) {
                kept.is_core |= item.is_core;
                kept.is_title |= item.is_title;
                kept.is_specific |= item.is_specific;
                absorbed = true;
                break;
            }
        }
        if !absorbed {
            sub_clean.push(item);
        }
    }

    // Step D: For remaining CJK spans that overlap without forming a shared contiguous phrase,
    // keep only the higher-scoring one so overlap never inflates distinct_matches.
    sub_clean.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.term.chars().count().cmp(&a.term.chars().count()))
    });
    let mut final_matches: Vec<CollapsedMatch> = Vec::new();
    for item in sub_clean {
        let overlaps_kept = is_all_cjk(&item.term)
            && final_matches.iter().any(|kept| {
                is_all_cjk(&kept.term) && has_non_merging_cjk_overlap(&item.term, &kept.term)
            });
        if !overlaps_kept {
            final_matches.push(item);
        }
    }
    final_matches
}

/// Surfaces semantically related past highlights from OTHER sources while reading an article/note.
/// Uses strict precision gating ("宁缺毋滥"): strips HTML/URLs, weights title > summary > body,
/// recalls Chinese and English terms without hijacking via book titles, collapses overlapping
/// n-grams, and requires genuine topical overlap before admitting a card.
pub fn find_ambient_connections(
    state: &SipState,
    article_id: Option<&str>,
    query_text: Option<&str>,
    limit: usize,
) -> Result<Value> {
    let mut title_text = String::new();
    let mut summary_text = String::new();
    let mut body_text = String::new();
    let mut exclude_source_id: Option<String> = None;
    let mut is_short_explicit_query = false;
    let mut raw_clean_query = String::new();

    if let Some(aid) = article_id.filter(|s| !s.is_empty()) {
        let art = state.resolve_article(aid)?;
        match art {
            Some(a) => {
                exclude_source_id = Some(a.id);
                let mut title_parts: Vec<String> = Vec::new();
                for cand in [
                    Some(a.title.as_str()),
                    a.title_zh.as_deref(),
                    a.rewrite_title.as_deref(),
                ]
                .into_iter()
                .flatten()
                {
                    let cleaned = strip_markup_and_urls(cand, 300);
                    if !cleaned.is_empty() && !title_parts.iter().any(|p| p == &cleaned) {
                        title_parts.push(cleaned);
                    }
                }
                if !a.labels.is_empty() {
                    let labels_clean = strip_markup_and_urls(&a.labels.join(" "), 200);
                    if !labels_clean.is_empty() {
                        title_parts.push(labels_clean);
                    }
                }
                title_text = title_parts.join(" ");
                summary_text = strip_markup_and_urls(&a.summary, 600);

                let mut body_parts: Vec<String> = Vec::new();
                if let Some(rb) = a.rewrite_body.as_deref() {
                    let cleaned = strip_markup_and_urls(rb, 3500);
                    if !cleaned.is_empty() {
                        body_parts.push(cleaned);
                    }
                }
                if let Some(tr) = a.translation_md.as_deref() {
                    let cleaned = strip_markup_and_urls(tr, 2500);
                    if !cleaned.is_empty() && !body_parts.iter().any(|p| p == &cleaned) {
                        body_parts.push(cleaned);
                    }
                }
                if let Some(ch) = a.content_html.as_deref() {
                    let cleaned = strip_markup_and_urls(ch, 3500);
                    if !cleaned.is_empty() && !body_parts.iter().any(|p| p == &cleaned) {
                        body_parts.push(cleaned);
                    }
                }
                body_text = body_parts.join(" ");
            }
            None => {
                exclude_source_id = Some(aid.to_string());
                let cleaned = strip_markup_and_urls(query_text.unwrap_or(""), 4000);
                body_text = cleaned;
            }
        }
    } else {
        let cleaned = strip_markup_and_urls(query_text.unwrap_or(""), 4000);
        raw_clean_query = cleaned.clone();
        is_short_explicit_query = cleaned.chars().count() <= 40;
        if is_short_explicit_query {
            title_text = cleaned;
        } else {
            body_text = cleaned;
        }
    }

    let query_full_low = format!("{title_text} {summary_text} {body_text}").to_lowercase();
    let title_terms_vec = extract_ambient_terms(&title_text);
    let summary_terms_vec = extract_ambient_terms(&summary_text);
    let body_terms_vec = extract_ambient_terms(&body_text);

    if title_terms_vec.is_empty() && summary_terms_vec.is_empty() && body_terms_vec.is_empty() {
        return Ok(json!({ "connections": [] }));
    }

    let mut weighted_counts: HashMap<String, f64> = HashMap::new();
    let mut title_terms: HashSet<String> = HashSet::new();
    let mut sb_raw_counts: HashMap<String, usize> = HashMap::new();

    for t in &title_terms_vec {
        *weighted_counts.entry(t.clone()).or_insert(0.0) += 4.0;
        title_terms.insert(t.clone());
    }
    for t in &summary_terms_vec {
        *weighted_counts.entry(t.clone()).or_insert(0.0) += 1.5;
        *sb_raw_counts.entry(t.clone()).or_insert(0) += 1;
    }
    for t in &body_terms_vec {
        *weighted_counts.entry(t.clone()).or_insert(0.0) += 1.0;
        *sb_raw_counts.entry(t.clone()).or_insert(0) += 1;
    }

    let q_tf: HashMap<String, f64> = weighted_counts
        .into_iter()
        .map(|(k, w)| (k, 1.0 + w.ln()))
        .collect();

    let mut core_terms: HashSet<String> = HashSet::new();
    if is_short_explicit_query {
        for k in q_tf.keys() {
            title_terms.insert(k.clone());
            core_terms.insert(k.clone());
        }
    } else if exclude_source_id.is_none() && title_terms.is_empty() {
        // Longer explicit draft paragraph without article_id
        let mut ranked_q: Vec<(&String, &f64)> = q_tf.iter().collect();
        ranked_q.sort_by(|a, b| {
            b.1.partial_cmp(a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.0.chars().count().cmp(&a.0.chars().count()))
        });
        for (idx, (t, _)) in ranked_q.into_iter().take(20).enumerate() {
            core_terms.insert(t.clone());
            if idx < 8 {
                title_terms.insert(t.clone());
            }
        }
    } else {
        for t in &title_terms {
            core_terms.insert(t.clone());
        }
        let mut body_candidates: Vec<(&String, &f64)> = q_tf
            .iter()
            .filter(|(t, _)| !title_terms.contains(*t) && *sb_raw_counts.get(*t).unwrap_or(&0) >= 2)
            .collect();
        body_candidates.sort_by(|a, b| {
            b.1.partial_cmp(a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.0.chars().count().cmp(&a.0.chars().count()))
        });
        for (t, _) in body_candidates.into_iter().take(15) {
            core_terms.insert(t.clone());
        }
    }

    let q_core_tf: HashMap<String, f64> = q_tf
        .iter()
        .filter(|(k, _)| core_terms.contains(*k))
        .map(|(k, &v)| (k.clone(), v))
        .collect();

    // Build prioritized recall seeds for large highlight libraries (> 600 items).
    let mut ranked_seed_terms: Vec<(&String, &f64)> = q_tf.iter().collect();
    ranked_seed_terms.sort_by(|a, b| {
        let a_prio = if title_terms.contains(a.0) {
            2u8
        } else if core_terms.contains(a.0) {
            1u8
        } else {
            0u8
        };
        let b_prio = if title_terms.contains(b.0) {
            2u8
        } else if core_terms.contains(b.0) {
            1u8
        } else {
            0u8
        };
        b_prio
            .cmp(&a_prio)
            .then_with(|| b.1.partial_cmp(a.1).unwrap_or(std::cmp::Ordering::Equal))
            .then_with(|| b.0.chars().count().cmp(&a.0.chars().count()))
    });

    let mut seed_fts_terms: Vec<String> = Vec::new();
    let mut seed_short_terms: Vec<String> = Vec::new();
    for (t, _) in ranked_seed_terms {
        let len = t.chars().count();
        if len >= 3 {
            if seed_fts_terms.len() < 14 {
                seed_fts_terms.push(t.clone());
            }
        } else if len == 2
            && (title_terms.contains(t) || core_terms.contains(t))
            && seed_short_terms.len() < 6
        {
            seed_short_terms.push(t.clone());
        }
        if seed_fts_terms.len() >= 14 && seed_short_terms.len() >= 6 {
            break;
        }
    }

    let (highlights, total_highlights) = {
        let db = state.rss_read();
        let total = db.count_highlights().unwrap_or(0);
        let mut recalled = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        if total <= 600 {
            for h in db.list_highlights_limit(600).unwrap_or_default() {
                if seen.insert(h.id.clone()) {
                    recalled.push(h);
                }
            }
        } else {
            if !seed_fts_terms.is_empty() {
                for h in db
                    .fts_recall_highlights_by_terms(&seed_fts_terms, 300)
                    .unwrap_or_default()
                {
                    if seen.insert(h.id.clone()) {
                        recalled.push(h);
                    }
                }
            }
            if !seed_short_terms.is_empty() {
                for h in db
                    .recall_highlights_by_short_terms(&seed_short_terms, 150)
                    .unwrap_or_default()
                {
                    if seen.insert(h.id.clone()) {
                        recalled.push(h);
                    }
                }
            }
        }
        for dn in db
            .list_article_doc_notes_as_highlights(None, None, 200)
            .unwrap_or_default()
        {
            if seen.insert(dn.id.clone()) {
                recalled.push(dn);
            }
        }
        (recalled, total)
    };
    if highlights.is_empty() {
        return Ok(json!({ "connections": [] }));
    }

    let clean_query_low = raw_clean_query.trim().to_lowercase();

    struct PreparedDoc {
        idx: usize,
        tf: HashMap<String, f64>,
        primary_low: String,
        exact_short_hit: bool,
    }

    let mut prepared_docs: Vec<PreparedDoc> = Vec::new();
    let mut df: HashMap<String, usize> = HashMap::new();

    for (idx, h) in highlights.iter().enumerate() {
        if exclude_source_id.as_deref() == Some(h.source_id.as_str()) {
            continue;
        }
        // Score STRICTLY against primary highlight content — exclude `h.source_title` so book
        // titles cannot hijack ambient recall onto unrelated quotes.
        let primary_raw = format!(
            "{} {} {} {}",
            h.quote_orig,
            h.quote_zh,
            h.note,
            h.tags.join(" ")
        );
        let primary_clean = strip_markup_and_urls(&primary_raw, 4000);
        let non_ws_len = primary_clean.chars().filter(|c| !c.is_whitespace()).count();
        let primary_low = primary_clean.to_lowercase();
        let exact_short_hit =
            is_short_explicit_query && !clean_query_low.is_empty() && primary_low.contains(&clean_query_low);

        if non_ws_len < 6 && !exact_short_hit {
            continue;
        }
        let terms = extract_ambient_terms(&primary_clean);
        if terms.is_empty() && !exact_short_hit {
            continue;
        }
        let tf = term_freq(&terms);
        for k in tf.keys() {
            *df.entry(k.clone()).or_insert(0) += 1;
        }
        prepared_docs.push(PreparedDoc {
            idx,
            tf,
            primary_low,
            exact_short_hit,
        });
    }

    if prepared_docs.is_empty() {
        return Ok(json!({ "connections": [] }));
    }

    let n_docs = (total_highlights.max(prepared_docs.len() as i64).max(1)) as f64;
    let idf: HashMap<String, f64> = df
        .into_iter()
        .map(|(k, c)| (k, ((n_docs + 1.0) / (c as f64 + 1.5)).ln() + 1.0))
        .collect();

    let mut scored: Vec<AmbientConnection> = Vec::new();
    for doc in prepared_docs {
        let (sim, raw_matched, matched_d_ratio) =
            score_tf_idf_cosine_with_details(&q_tf, &doc.tf, &idf);
        let (core_sim, _, _) = if q_core_tf.is_empty() {
            (0.0, Vec::new(), 0.0)
        } else {
            score_tf_idf_cosine_with_details(&q_core_tf, &doc.tf, &idf)
        };

        let collapsed = collapse_overlapping_matches(
            &raw_matched,
            &query_full_low,
            &doc.primary_low,
            &core_terms,
            &title_terms,
        );
        let distinct_matches = collapsed.len();
        let core_matches = collapsed.iter().filter(|m| m.is_core).count();
        let has_specific_title = collapsed.iter().any(|m| m.is_title && m.is_specific);
        let has_specific_core = collapsed.iter().any(|m| m.is_core && m.is_specific);

        let admitted = if is_short_explicit_query {
            doc.exact_short_hit
                || (distinct_matches >= 1
                    && (has_specific_core || distinct_matches >= 2)
                    && sim >= 0.14)
        } else if core_matches == 0 || distinct_matches == 0 {
            false
        } else {
            // Path 1: Multi-concept topical overlap
            (distinct_matches >= 2 && core_matches >= 1 && (sim >= 0.13 || core_sim >= 0.15))
                // Path 2: Specific entity / >=3-char concept in title
                || (has_specific_title
                    && (sim >= 0.16 || core_sim >= 0.18)
                    && matched_d_ratio >= 0.08)
                // Path 3: Specific entity / >=3-char concept in core + secondary match
                || (has_specific_core && distinct_matches >= 2 && sim >= 0.11)
        };

        if !admitted {
            continue;
        }

        let h = &highlights[doc.idx];
        let mut base_sim = sim * 0.65 + core_sim * 0.35;
        if doc.exact_short_hit {
            base_sim = base_sim.max(0.35);
        }

        // Only AFTER passing the primary content gate, reward matching book/source title slightly.
        let source_title_terms = extract_ambient_terms(&h.source_title);
        let title_boost = if source_title_terms.iter().any(|t| core_terms.contains(t)) {
            1.08
        } else {
            1.0
        };
        let cross_boost = match h.source_kind.as_str() {
            "weread" | "book" | "media" | "obsidian" => 1.08,
            _ => 1.0,
        };
        let final_score =
            ((base_sim * title_boost * cross_boost * 100.0).min(99.0) * 10.0).round() / 10.0;

        let mut display_terms = collapsed;
        display_terms.sort_by(|a, b| {
            b.is_core
                .cmp(&a.is_core)
                .then_with(|| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal))
                .then_with(|| b.term.chars().count().cmp(&a.term.chars().count()))
        });
        let mut matched_terms: Vec<String> = display_terms
            .into_iter()
            .map(|m| m.term)
            .take(3)
            .collect();
        if matched_terms.is_empty() && doc.exact_short_hit && !raw_clean_query.trim().is_empty() {
            matched_terms.push(raw_clean_query.trim().to_string());
        }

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

    #[test]
    fn extract_terms_filters_short_english_stopwords_and_keeps_tech_tokens() {
        let terms = extract_terms("I think it is a real weakness to want to be liked of in Kimi-K3 AI");
        for stop in ["to", "it", "of", "in", "is"] {
            assert!(
                !terms.iter().any(|t| t == stop),
                "did not expect stopword '{stop}' in {terms:?}"
            );
        }
        for keep in ["kimi", "k3", "ai", "weakness", "liked"] {
            assert!(
                terms.iter().any(|t| t == keep),
                "expected meaningful token '{keep}' in {terms:?}"
            );
        }
    }

    struct HighlightCleanup<'a> {
        state: &'a SipState,
        ids: Vec<String>,
    }

    impl Drop for HighlightCleanup<'_> {
        fn drop(&mut self) {
            let db = self.state.rss_db.lock();
            for id in &self.ids {
                let _ = db.delete_highlight_raw(id);
            }
        }
    }

    fn make_test_highlight(
        id: &str,
        source_kind: &str,
        source_id: &str,
        source_title: &str,
        quote_orig: &str,
        created_at: i64,
    ) -> crate::rss_db::HighlightItem {
        crate::rss_db::HighlightItem {
            id: id.to_string(),
            source_kind: source_kind.to_string(),
            source_id: source_id.to_string(),
            source_title: source_title.to_string(),
            source_author: String::new(),
            source_url: String::new(),
            quote_orig: quote_orig.to_string(),
            quote_zh: String::new(),
            note: String::new(),
            time_label: String::new(),
            timestamp_sec: None,
            created_at,
            color: "amber".to_string(),
            tags: Vec::new(),
            anchor_json: "{}".to_string(),
            position_order: 0.0,
            external_id: String::new(),
        }
    }

    fn make_test_article(
        id: &str,
        title: &str,
        summary: &str,
        rewrite_body: Option<&str>,
        content_html: Option<&str>,
    ) -> crate::rss_db::RssArticle {
        crate::rss_db::RssArticle {
            id: id.to_string(),
            source_id: "src-ambient-test".to_string(),
            source_name: "X News".to_string(),
            origin: "qiaomu".to_string(),
            title: title.to_string(),
            title_zh: None,
            summary: summary.to_string(),
            link: "https://example.com/article".to_string(),
            image: None,
            audio_url: None,
            video_url: None,
            published: None,
            published_ts: 1_797_647_000,
            content_html: content_html.map(str::to_string),
            rewrite_title: None,
            rewrite_body: rewrite_body.map(str::to_string),
            translation_md: None,
            is_read: false,
            is_bookmarked: false,
            has_rewrite: rewrite_body.is_some(),
            has_translation: false,
            local_path: None,
            labels: Vec::new(),
            doc_note: None,
            triage_status: String::new(),
            reading_minutes: 5,
            highlight_count: 0,
            social_meta_json: None,
        }
    }

    #[test]
    fn strip_markup_and_urls_removes_html_and_urls() {
        let raw = r#"<style>.media{color:red}</style><script>alert(1)</script>
        <!-- comment -->
        <div class="media-card"><img src="https://cdn.example.com/media/1.png" alt="pic"/>
        OpenAI&nbsp;芯片 &amp; [算子优化](https://example.com/kernel) 详见 www.example.com/docs
        ![cover](https://cdn.example.com/cover.jpg)</div>"#;
        let cleaned = strip_markup_and_urls(raw, 500);
        assert!(!cleaned.contains('<'), "should strip tags: {cleaned}");
        assert!(!cleaned.contains("https://"), "should strip https URLs: {cleaned}");
        assert!(!cleaned.contains("www."), "should strip www URLs: {cleaned}");
        assert!(!cleaned.contains("color:red"), "should strip style block: {cleaned}");
        assert!(!cleaned.contains("alert(1)"), "should strip script block: {cleaned}");
        assert!(!cleaned.contains("media-card"), "should strip HTML class attrs: {cleaned}");
        assert!(!cleaned.contains("&nbsp;"), "should decode entities: {cleaned}");
        assert!(cleaned.contains("OpenAI 芯片 & 算子优化"), "should keep readable text: {cleaned}");
    }

    #[test]
    fn extract_ambient_terms_emits_cjk_trigrams_and_filters_particles() {
        let terms = extract_ambient_terms("这是Kimi-K3的强化学习推理算子优化，据媒体报道世界巨头");
        assert!(terms.iter().any(|t| t == "kimi-k3"), "expected compound token: {terms:?}");
        assert!(terms.iter().any(|t| t == "kimi"), "expected sub-token kimi: {terms:?}");
        assert!(terms.iter().any(|t| t == "k3"), "expected sub-token k3: {terms:?}");
        assert!(terms.iter().any(|t| t == "强化学"), "expected CJK trigram: {terms:?}");
        assert!(terms.iter().any(|t| t == "算子优"), "expected CJK trigram: {terms:?}");
        for blocked in ["媒体", "世界", "巨头", "的是", "这是", "报道", "学习的"] {
            assert!(
                !terms.iter().any(|t| t == blocked),
                "did not expect filtered term '{blocked}' in {terms:?}"
            );
        }
    }

    #[test]
    fn screenshot_regression_rejects_unrelated_weread_pornhub_and_html_noise() -> Result<()> {
        let state = SipState::global()?;
        let test_ids = vec![
            "hl-amb-reg-pornhub".to_string(),
            "hl-amb-reg-novel".to_string(),
            "hl-amb-reg-title-trap".to_string(),
            "hl-amb-reg-cuda".to_string(),
            "hl-amb-reg-openai-kernel".to_string(),
        ];
        let _cleanup = HighlightCleanup {
            state: &state,
            ids: test_ids.clone(),
        };

        let samples = [
            make_test_highlight(
                "hl-amb-reg-pornhub",
                "weread",
                "book-wangxing-fanfou",
                "88万字，王兴饭否动态合集，2007年-2020年12月",
                "Pornhub隶属于世界流媒体巨头MindGeek",
                1_755_820_800,
            ),
            make_test_highlight(
                "hl-amb-reg-novel",
                "book",
                "book-mystery-writing",
                "推理小说创作指南",
                "一部精彩的推理小说需要严密伏笔",
                1_755_820_900,
            ),
            make_test_highlight(
                "hl-amb-reg-title-trap",
                "book",
                "book-openai-title-trap",
                "OpenAI芯片算子优化实战",
                "每天早起散步半小时能保持精力充沛",
                1_755_821_000,
            ),
            make_test_highlight(
                "hl-amb-reg-cuda",
                "weread",
                "book-gpu-architecture",
                "GPU系统与编译器",
                "CUDA 的护城河本质是底层算子优化与硬件编译器架构",
                1_755_821_100,
            ),
            make_test_highlight(
                "hl-amb-reg-openai-kernel",
                "media",
                "ep-chip-kernels",
                "定制芯片与大模型推理",
                "OpenAI 正在用模型自动生成自定义芯片的底层推理算子内核",
                1_755_821_200,
            ),
        ];
        {
            let db = state.rss_db.lock();
            for h in &samples {
                db.insert_highlight(h)?;
            }
        }

        let art_id = "art-amb-reg-etched-k3";
        let article = make_test_article(
            art_id,
            "训练集里根本没有这块芯片，OpenAI模型28小时把Kimi-K3算子优化到理论上限的97%",
            "据媒体报道，OpenAI 与 Etched 合作优化定制芯片上的大模型推理算子。",
            Some(
                "给一块全新的AI芯片写底层推理算子，过去是最耗人力的工作。2026年12月18日，OpenAI 公布了与定制芯片公司 Etched 的合作结果：在 Etched 的芯片架构和编程环境完全没有出现在训练数据里的前提下，OpenAI 模型在 28 小时内把 Kimi-K3 算子优化到理论上限的 97%。据媒体报道，这对底层硬件编译器与算子内核生态意义重大。",
            ),
            Some(
                r#"<div class="media-card"><img src="https://cdn.example.com/media/1.png"/><p>OpenAI chip kernel optimization for Etched hardware.</p></div>"#,
            ),
        );
        state.cache_preview_article(article);

        let res = find_ambient_connections(&state, Some(art_id), None, 5)?;
        let conns = res["connections"].as_array().expect("connections array");
        let ids: Vec<&str> = conns
            .iter()
            .filter_map(|c| c["highlightId"].as_str())
            .collect();

        assert!(
            !ids.contains(&"hl-amb-reg-pornhub"),
            "must reject unrelated Pornhub/WeRead highlight: {conns:?}"
        );
        assert!(
            !ids.contains(&"hl-amb-reg-novel"),
            "must reject single ambiguous bigram '推理': {conns:?}"
        );
        assert!(
            !ids.contains(&"hl-amb-reg-title-trap"),
            "must reject title-only hijack highlight: {conns:?}"
        );
        assert!(
            ids.contains(&"hl-amb-reg-cuda"),
            "must recall related CUDA/算子优化 highlight: {conns:?}"
        );
        assert!(
            ids.contains(&"hl-amb-reg-openai-kernel"),
            "must recall related OpenAI/芯片/算子 highlight: {conns:?}"
        );
        for c in conns {
            if let Some(terms) = c["matchedTerms"].as_array() {
                for t in terms {
                    let s = t.as_str().unwrap_or("");
                    assert_ne!(s, "媒体", "matchedTerms must not include generic '媒体': {conns:?}");
                    assert!(!s.contains('<') && !s.contains("http"), "no markup in matchedTerms: {conns:?}");
                }
            }
        }
        Ok(())
    }

    #[test]
    fn returns_empty_when_no_relevant_highlights_match() -> Result<()> {
        let state = SipState::global()?;
        let test_ids = vec!["hl-amb-empty-unrelated".to_string()];
        let _cleanup = HighlightCleanup {
            state: &state,
            ids: test_ids,
        };
        {
            let db = state.rss_db.lock();
            db.insert_highlight(&make_test_highlight(
                "hl-amb-empty-unrelated",
                "weread",
                "book-garden",
                "阳台种菜指南",
                "夏季给番茄浇水要避开正午阳光并保持土壤透气",
                1_755_821_300,
            ))?;
        }
        let art_id = "art-amb-empty-quantum-error-code";
        state.cache_preview_article(make_test_article(
            art_id,
            "量子计算超导比特纠错码表面格点阈值突破",
            "超导量子比特低温稀释制冷与拓扑表面码逻辑门纠错率最新实验。",
            Some("超导量子比特表面码纠错实验在极低温稀释制冷机中展示了逻辑量子比特寿命延长。"),
            None,
        ));

        let res = find_ambient_connections(&state, Some(art_id), None, 5)?;
        let conns = res["connections"].as_array().expect("connections array");
        assert!(
            conns.is_empty(),
            "expected empty ambient connections for unrelated quantum article, got: {conns:?}"
        );
        Ok(())
    }

    #[test]
    fn short_explicit_query_text_recalls_matching_highlight() -> Result<()> {
        let state = SipState::global()?;
        let test_ids = vec!["hl-amb-short-focus".to_string()];
        let _cleanup = HighlightCleanup {
            state: &state,
            ids: test_ids,
        };
        {
            let db = state.rss_db.lock();
            db.insert_highlight(&make_test_highlight(
                "hl-amb-short-focus",
                "weread",
                "book-deep-work",
                "深度工作",
                "保护深度专注力需要主动切断碎片化通知与无意义切换",
                1_755_821_400,
            ))?;
        }

        let res = find_ambient_connections(&state, None, Some("专注力"), 5)?;
        let conns = res["connections"].as_array().expect("connections array");
        assert!(
            conns.iter().any(|c| c["highlightId"].as_str() == Some("hl-amb-short-focus")),
            "expected short explicit query '专注力' to recall matching highlight, got: {conns:?}"
        );
        Ok(())
    }
}
