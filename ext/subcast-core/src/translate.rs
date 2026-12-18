//! Fast multi-engine free translation (Bilibili Index-Translate-35B-A3B, Microsoft Edge, Google2, Google,
//! Yandex Free, DeepL Free, plus elon.qiaomu.ai relay fallback) with per-endpoint cooldowns and native batching.
use crate::net;
use anyhow::{anyhow, Result};
use futures_util::stream::{self, StreamExt};
use parking_lot::{Mutex, RwLock};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const GOOGLE_DIRECT: &str = "https://translate.googleapis.com/translate_a/single";
const GOOGLE2_URL: &str = "https://translate-pa.googleapis.com/v1/translateHtml";
const GOOGLE2_KEY_MASK: &[u8] = b"sip-wt-lib-v1";
const GOOGLE2_KEY_ENC: [u8; 39] = [
    0x32, 0x20, 0x0a, 0x4c, 0x24, 0x0d, 0x6c, 0x38, 0x2b, 0x3a, 0x4c, 0x1c, 0x47, 0x09, 0x38, 0x3c,
    0x79, 0x33, 0x3c, 0x68, 0x3d, 0x0b, 0x01, 0x5d, 0x07, 0x01, 0x3a, 0x01, 0x15, 0x1d, 0x01, 0x23,
    0x69, 0x24, 0x04, 0x2d, 0x18, 0x44, 0x01,
];

fn google2_key() -> String {
    let bytes: Vec<u8> = GOOGLE2_KEY_ENC
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ GOOGLE2_KEY_MASK[i % GOOGLE2_KEY_MASK.len()])
        .collect();
    String::from_utf8(bytes).unwrap_or_default()
}
const BILIBILI_TRANSLATE_URL: &str = "https://index-translate.bilibili.com/v1/chat/completions";
const BILIBILI_TRANSLATE_MODEL: &str = "Index-Translate-35B-A3B";
const BILIBILI_TIMEOUT: Duration = Duration::from_secs(12);
const BILIBILI_BATCH_MAX_ITEMS: usize = 20;
const BILIBILI_BATCH_MAX_CHARS: usize = 2500;
const MICROSOFT_URL: &str = "https://edge.microsoft.com/translate/translatetext";
const YANDEX_FREE_URL: &str = "https://translate.yandex.net/api/v1/tr.json/translate";
const DEEPL_FREE_URL: &str = "https://www2.deepl.com/jsonrpc";
const RELAY: &str = "https://elon.qiaomu.ai/api/tr";

/// The relay rejects query strings of 1200+ characters, so its chunks stay small.
const RELAY_CHUNK: usize = 300;
const DIRECT_CHUNK: usize = 3500;
const BATCH_ARRAY_MAX_ITEMS: usize = 25;
const BATCH_ARRAY_MAX_CHARS: usize = 3500;
const FAST_TIMEOUT: Duration = Duration::from_secs(5);
const COOLDOWN_TTL: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FreeEngine {
    Auto,
    Bilibili,
    Microsoft,
    Google,
    Google2,
    Yandex,
    Deepl,
}

impl FreeEngine {
    pub fn parse(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "bilibili" | "bili" | "index-translate" => Self::Bilibili,
            "microsoft" | "bing" | "edge" => Self::Microsoft,
            "google" => Self::Google,
            "google2" => Self::Google2,
            "yandex" | "yandexfree" => Self::Yandex,
            "deepl" | "deeplfree" => Self::Deepl,
            _ => Self::Auto,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Bilibili => "bilibili",
            Self::Microsoft => "microsoft",
            Self::Google => "google",
            Self::Google2 => "google2",
            Self::Yandex => "yandex",
            Self::Deepl => "deepl",
        }
    }
}

static DEFAULT_ENGINE: OnceLock<RwLock<FreeEngine>> = OnceLock::new();

fn default_engine_lock() -> &'static RwLock<FreeEngine> {
    DEFAULT_ENGINE.get_or_init(|| RwLock::new(FreeEngine::Auto))
}

pub fn default_engine() -> FreeEngine {
    *default_engine_lock().read()
}

pub fn set_default_engine_str(raw: &str) {
    *default_engine_lock().write() = FreeEngine::parse(raw);
}

static COOLDOWNS: OnceLock<Mutex<HashMap<&'static str, Instant>>> = OnceLock::new();

fn cooldowns() -> &'static Mutex<HashMap<&'static str, Instant>> {
    COOLDOWNS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn is_endpoint_cooled_down(key: &'static str) -> bool {
    let mut map = cooldowns().lock();
    if let Some(&until) = map.get(key) {
        if Instant::now() < until {
            return true;
        }
        map.remove(key);
    }
    false
}

pub fn mark_endpoint_failed(key: &'static str) {
    cooldowns()
        .lock()
        .insert(key, Instant::now() + COOLDOWN_TTL);
}

pub fn clear_endpoint_cooldown(key: &'static str) {
    cooldowns().lock().remove(key);
}

fn parse_google_gtx(v: &Value) -> Option<(String, String)> {
    let parts = v.get(0)?.as_array()?;
    let text: String = parts
        .iter()
        .filter_map(|p| p.get(0).and_then(Value::as_str))
        .collect();
    if text.is_empty() {
        return None;
    }
    let detected = v.get(2).and_then(Value::as_str).unwrap_or("").to_string();
    Some((text, detected))
}

async fn google_direct(text: &str, tl: &str) -> Result<(String, String)> {
    let res = net::client()
        .post(GOOGLE_DIRECT)
        .query(&[("client", "gtx"), ("sl", "auto"), ("dt", "t"), ("tl", tl)])
        .form(&[("q", text)])
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("google_direct");
            e
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("google_direct");
        return Err(anyhow!("谷歌翻译返回 {}", res.status().as_u16()));
    }
    let json: Value = res.json().await?;
    clear_endpoint_cooldown("google_direct");
    parse_google_gtx(&json).ok_or_else(|| anyhow!("谷歌翻译没有返回内容"))
}

async fn google_relay(text: &str, tl: &str) -> Result<(String, String)> {
    let res = net::client()
        .get(RELAY)
        .query(&[("tl", tl), ("q", text)])
        .timeout(Duration::from_secs(8))
        .send()
        .await?;
    if !res.status().is_success() {
        return Err(anyhow!("翻译服务返回 {}", res.status().as_u16()));
    }
    let json: Value = res.json().await?;
    parse_google_gtx(&json).ok_or_else(|| anyhow!("翻译服务没有返回内容"))
}

fn map_microsoft_lang(tl: &str) -> &str {
    match tl.trim() {
        "zh-CN" | "zh" | "zh-Hans" => "zh-Hans",
        "zh-TW" | "zh-Hant" => "zh-Hant",
        other => other,
    }
}

async fn microsoft_batch(lines: &[String], tl: &str) -> Result<Vec<(String, String)>> {
    let target = map_microsoft_lang(tl);
    let res = net::client()
        .post(MICROSOFT_URL)
        .query(&[("from", ""), ("to", target), ("isEnterpriseClient", "false")])
        .header("Content-Type", "application/json")
        .json(&lines)
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("microsoft");
            e
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("microsoft");
        return Err(anyhow!("微软翻译返回 {}", res.status().as_u16()));
    }
    let arr: Vec<Value> = res.json().await?;
    if arr.len() != lines.len() {
        return Err(anyhow!("微软翻译返回数量不匹配"));
    }
    clear_endpoint_cooldown("microsoft");
    let mut out = Vec::with_capacity(lines.len());
    for item in arr {
        let text = item["translations"]
            .as_array()
            .map(|ts| {
                ts.iter()
                    .filter_map(|t| t["text"].as_str())
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .unwrap_or_default();
        let detected = item["detectedLanguage"]["language"]
            .as_str()
            .unwrap_or("")
            .to_string();
        out.push((text.trim().to_string(), detected));
    }
    Ok(out)
}

async fn google2_batch(lines: &[String], tl: &str) -> Result<Vec<(String, String)>> {
    let body = json!([[lines, "auto", tl], "wt_lib"]);
    let res = net::client()
        .post(GOOGLE2_URL)
        .header("Content-Type", "application/json+protobuf")
        .header("X-Goog-API-Key", google2_key())
        .json(&body)
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("google2");
            e
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("google2");
        return Err(anyhow!("Google2 翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res.json().await?;
    let translated = data
        .get(0)
        .and_then(Value::as_array)
        .ok_or_else(|| anyhow!("Google2 翻译返回格式异常"))?;
    if translated.len() != lines.len() {
        return Err(anyhow!("Google2 翻译返回数量不匹配"));
    }
    clear_endpoint_cooldown("google2");
    let langs = data.get(1).and_then(Value::as_array);
    let mut out = Vec::with_capacity(lines.len());
    for (i, item) in translated.iter().enumerate() {
        let t = item.as_str().unwrap_or("").trim().to_string();
        let det = langs
            .and_then(|a| a.get(i))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        out.push((t, det));
    }
    Ok(out)
}

fn map_yandex_lang(tl: &str) -> &str {
    let lower = tl.trim().to_ascii_lowercase();
    if lower.starts_with("zh") {
        "zh"
    } else if lower.starts_with("en") {
        "en"
    } else if lower.starts_with("ja") {
        "ja"
    } else {
        tl.trim()
    }
}

async fn yandex_single(text: &str, tl: &str) -> Result<(String, String)> {
    let id = format!("{}-0-0", uuid::Uuid::new_v4().simple());
    let target = map_yandex_lang(tl);
    let res = net::client()
        .post(YANDEX_FREE_URL)
        .query(&[
            ("id", id.as_str()),
            ("srv", "android"),
            ("source_lang", "auto"),
            ("target_lang", target),
            ("text", text),
        ])
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("yandex");
            e
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("yandex");
        return Err(anyhow!("Yandex 翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res.json().await?;
    let translated = data["text"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if translated.is_empty() {
        return Err(anyhow!("Yandex 翻译没有返回内容"));
    }
    clear_endpoint_cooldown("yandex");
    let detected = data["lang"]
        .as_str()
        .and_then(|s| s.split('-').next())
        .unwrap_or("")
        .to_string();
    Ok((translated, detected))
}

static DEEPL_ID: AtomicU64 = AtomicU64::new(4200000);

async fn deepl_single(text: &str, tl: &str) -> Result<(String, String)> {
    let lower = tl.trim().to_ascii_lowercase();
    let target_lang = if lower.starts_with("zh") {
        "ZH"
    } else if lower.starts_with("ja") {
        "JA"
    } else {
        "EN"
    };
    let i_count = text.bytes().filter(|&b| b == b'i').count() as u64 + 1;
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let timestamp = now_ms + (i_count - (now_ms % i_count));
    let id = DEEPL_ID.fetch_add(1, Ordering::Relaxed);
    let mut common = json!({
        "wasSpoken": false,
        "transcribe_as": "",
    });
    if lower == "zh-cn" || lower == "zh" {
        common["regionalVariant"] = json!("zh-Hans");
    } else if lower == "zh-tw" {
        common["regionalVariant"] = json!("zh-Hant");
    }
    let body = json!({
        "jsonrpc": "2.0",
        "method": "LMT_handle_texts",
        "params": {
            "splitting": "newlines",
            "lang": {
                "target_lang": target_lang,
                "source_lang_user_selected": "auto"
            },
            "commonJobParams": common,
            "id": id,
            "timestamp": timestamp,
            "texts": [{ "text": text, "requestAlternatives": 1 }]
        }
    });
    let res = net::client()
        .post(DEEPL_FREE_URL)
        .header("Content-Type", "application/json")
        .header("Accept", "*/*")
        .header("x-app-os-name", "iOS")
        .header("x-app-os-version", "16.3.0")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("x-app-device", "iPhone13,2")
        .header("User-Agent", "DeepL-iOS/2.9.1 iOS 16.3.0 (iPhone13,2)")
        .header("x-app-build", "510265")
        .header("x-app-version", "2.9.1")
        .json(&body)
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("deepl");
            e
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("deepl");
        return Err(anyhow!("DeepL 免费翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res.json().await?;
    let translated = data["result"]["texts"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x["text"].as_str())
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
        .trim()
        .to_string();
    if translated.is_empty() {
        return Err(anyhow!("DeepL 免费翻译没有返回内容"));
    }
    clear_endpoint_cooldown("deepl");
    let detected = data["result"]["lang"].as_str().unwrap_or("").to_string();
    Ok((translated, detected))
}

fn bilibili_target_label(tl: &str) -> &'static str {
    match tl.trim().to_ascii_lowercase().as_str() {
        "zh" | "zh-cn" | "zh-hans" => "简体中文",
        "zh-tw" | "zh-hk" | "zh-hant" => "繁体中文",
        "en" | "en-us" | "en-gb" => "英文",
        "ja" | "jp" => "日文",
        "ko" | "kr" => "韩文",
        "fr" => "法文",
        "de" => "德文",
        "es" => "西班牙文",
        _ => "简体中文",
    }
}

fn parse_bilibili_translations_json(raw: &str, expected: usize) -> Option<Vec<String>> {
    let trimmed = raw.trim();
    let unfenced = if trimmed.starts_with("```") {
        let body = trimmed.trim_start_matches("```");
        let body = body.strip_prefix("json").or_else(|| body.strip_prefix("JSON")).unwrap_or(body);
        body.trim().trim_end_matches("```").trim()
    } else {
        trimmed
    };
    let slice = match (unfenced.find('{'), unfenced.rfind('}')) {
        (Some(s), Some(e)) if e > s => &unfenced[s..=e],
        _ => unfenced,
    };
    let v: Value = serde_json::from_str(slice).ok()?;
    let arr = v.get("translations")?.as_array()?;
    if arr.len() != expected {
        return None;
    }
    let out: Vec<String> = arr
        .iter()
        .map(|item| item.as_str().unwrap_or("").trim().to_string())
        .collect();
    if out.iter().any(|s| s.is_empty()) {
        return None;
    }
    Some(out)
}

async fn bilibili_chat(messages: Value, max_tokens: u32) -> Result<String> {
    let body = json!({
        "model": BILIBILI_TRANSLATE_MODEL,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": 0.1
    });
    let res = net::client()
        .post(BILIBILI_TRANSLATE_URL)
        .header("Content-Type", "application/json")
        .json(&body)
        .timeout(BILIBILI_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("bilibili");
            e
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("bilibili");
        return Err(anyhow!("B 站免费翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res.json().await.map_err(|e| {
        mark_endpoint_failed("bilibili");
        e
    })?;
    let content = data["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_string();
    if content.is_empty() {
        mark_endpoint_failed("bilibili");
        return Err(anyhow!("B 站免费翻译没有返回内容"));
    }
    clear_endpoint_cooldown("bilibili");
    Ok(content)
}

async fn bilibili_single(text: &str, tl: &str) -> Result<(String, String)> {
    let target = bilibili_target_label(tl);
    let system_prompt = format!(
        "你是专业科技与人文双语翻译，请将用户输入准确自然地翻译为{target}。\
        保留行业公认的公司名、产品名、专有名词和常见缩写（如 LLMs、AI、a16z 等），不要把 LLMs 误译为法学硕士；\
        只输出译文正文，不要加引号、前缀或解释。"
    );
    let out = bilibili_chat(
        json!([
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": text }
        ]),
        512,
    )
    .await?;
    Ok((out, String::new()))
}

async fn bilibili_batch(lines: &[String], tl: &str) -> Result<Vec<String>> {
    if lines.is_empty() {
        return Ok(vec![]);
    }
    if lines.len() == 1 {
        let (t, _) = bilibili_single(&lines[0], tl).await?;
        return Ok(vec![t]);
    }
    let target = bilibili_target_label(tl);
    let system_prompt = format!(
        "你是资深科技与人文双语编辑，请将输入数组中的每一条文本翻译为自然、准确、简洁的{target}：\n\
        1. 保留行业公认或无通译的公司名、产品名、专有名词及缩写（如 LLMs、AI、a16z 等），严禁将 LLMs 误译为法学硕士；\n\
        2. 不要加多余引号或解释，严格保持输入数组逐项 1:1 对应，不得合并或遗漏；\n\
        3. 仅返回合法 JSON 对象：{{\"translations\": [\"译文1\", \"译文2\", ...]}}，长度与输入完全一致。"
    );
    let payload: Vec<Value> = lines
        .iter()
        .enumerate()
        .map(|(i, s)| json!({ "i": i, "text": s }))
        .collect();
    let user_prompt = serde_json::to_string(&payload).unwrap_or_default();
    let raw = bilibili_chat(
        json!([
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]),
        2048,
    )
    .await?;
    parse_bilibili_translations_json(&raw, lines.len()).ok_or_else(|| {
        mark_endpoint_failed("bilibili");
        anyhow!("B 站免费翻译批量 JSON 格式不匹配")
    })
}

async fn run_bilibili_lines(lines: &[String], tl: &str) -> Result<Vec<String>> {
    let mut batches: Vec<Vec<String>> = Vec::new();
    let mut cur = Vec::new();
    let mut chars = 0usize;
    for l in lines {
        let len = l.chars().count();
        if !cur.is_empty()
            && (cur.len() >= BILIBILI_BATCH_MAX_ITEMS || chars + len > BILIBILI_BATCH_MAX_CHARS)
        {
            batches.push(std::mem::take(&mut cur));
            chars = 0;
        }
        chars += len;
        cur.push(l.clone());
    }
    if !cur.is_empty() {
        batches.push(cur);
    }
    let tl_owned = tl.to_string();
    let res: Vec<Result<Vec<String>>> = stream::iter(batches)
        .map(|b| {
            let t = tl_owned.clone();
            async move { bilibili_batch(&b, &t).await }
        })
        .buffered(4)
        .collect()
        .await;
    let mut out = Vec::with_capacity(lines.len());
    for r in res {
        out.extend(r?);
    }
    Ok(out)
}

fn chunk_array(lines: &[String]) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut cur = Vec::new();
    let mut chars = 0usize;
    for l in lines {
        let len = l.chars().count();
        if !cur.is_empty() && (cur.len() >= BATCH_ARRAY_MAX_ITEMS || chars + len > BATCH_ARRAY_MAX_CHARS) {
            out.push(std::mem::take(&mut cur));
            chars = 0;
        }
        chars += len;
        cur.push(l.clone());
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Groups lines into requests of at most `max` characters (a single longer line goes alone, cut if needed).
fn chunks(lines: &[String], max: usize) -> Vec<Vec<String>> {
    let mut out: Vec<Vec<String>> = Vec::new();
    let mut cur: Vec<String> = Vec::new();
    let mut size = 0;
    for l in lines {
        let l: String = l.replace('\n', " ").chars().take(max).collect();
        let n = l.chars().count() + 1;
        if !cur.is_empty() && size + n > max {
            out.push(std::mem::take(&mut cur));
            size = 0;
        }
        size += n;
        cur.push(l);
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn parse_marker_at(bytes: &[u8], i: usize) -> Option<(usize, usize)> {
    let (after_open, full_width) = if bytes[i] == b'[' {
        (i + 1, false)
    } else if bytes[i..].starts_with("【".as_bytes()) {
        (i + "【".len(), true)
    } else {
        return None;
    };
    let mut j = after_open;
    while j < bytes.len() && bytes[j] == b' ' {
        j += 1;
    }
    let d_start = j;
    while j < bytes.len() && bytes[j].is_ascii_digit() {
        j += 1;
    }
    if j == d_start {
        return None;
    }
    let idx: usize = std::str::from_utf8(&bytes[d_start..j]).ok()?.parse().ok()?;
    while j < bytes.len() && bytes[j] == b' ' {
        j += 1;
    }
    let end = if !full_width && bytes.get(j) == Some(&b']') {
        j + 1
    } else if full_width && bytes[j..].starts_with("】".as_bytes()) {
        j + "】".len()
    } else {
        return None;
    };
    Some((idx, end))
}

/// Parses `[0] ... [1] ...` anchored output even if the translator merged lines onto one line or wrapped them.
fn parse_anchored(text: &str, count: usize) -> Option<Vec<String>> {
    if count <= 1 {
        return None;
    }
    let bytes = text.as_bytes();
    let mut hits: Vec<(usize, usize, usize)> = Vec::new();
    let mut expected = 0usize;
    let mut i = 0usize;
    while i < bytes.len() && expected < count {
        if let Some((idx, end)) = parse_marker_at(bytes, i) {
            if idx == expected {
                hits.push((idx, i, end));
                expected += 1;
                i = end;
                continue;
            }
        }
        let ch_len = text[i..].chars().next().map_or(1, char::len_utf8);
        i += ch_len;
    }
    if hits.len() != count {
        return None;
    }
    let mut out = Vec::with_capacity(count);
    for k in 0..hits.len() {
        let content_start = hits[k].2;
        let content_end = if k + 1 < hits.len() {
            hits[k + 1].1
        } else {
            text.len()
        };
        let piece = text[content_start..content_end]
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        out.push(piece);
    }
    Some(out)
}

async fn translate_group_google(lines: &[String], tl: &str, use_relay: bool) -> Result<Vec<String>> {
    if lines.len() == 1 {
        let (text, _) = if use_relay {
            google_relay(&lines[0], tl).await?
        } else {
            google_direct(&lines[0], tl).await?
        };
        return Ok(vec![text.trim().to_string()]);
    }
    let joined = lines
        .iter()
        .enumerate()
        .map(|(i, l)| format!("[{i}] {l}"))
        .collect::<Vec<_>>()
        .join("\n");
    let (text, _) = if use_relay {
        google_relay(&joined, tl).await?
    } else {
        google_direct(&joined, tl).await?
    };
    if let Some(parsed) = parse_anchored(&text, lines.len()) {
        return Ok(parsed);
    }
    let parts: Vec<String> = text
        .split('\n')
        .map(|s| {
            let trimmed = s.trim();
            if let Some((_, end)) = (!trimmed.is_empty())
                .then(|| parse_marker_at(trimmed.as_bytes(), 0))
                .flatten()
            {
                trimmed[end..].trim().to_string()
            } else {
                trimmed.to_string()
            }
        })
        .collect();
    if parts.len() == lines.len() {
        return Ok(parts);
    }
    let single_tl = tl.to_string();
    let results: Vec<Result<String>> = stream::iter(lines.iter().cloned())
        .map(|l| {
            let tl = single_tl.clone();
            async move {
                let (t, _) = if use_relay {
                    google_relay(&l, &tl).await?
                } else {
                    google_direct(&l, &tl).await?
                };
                Ok(t.trim().to_string())
            }
        })
        .buffered(8)
        .collect()
        .await;
    results.into_iter().collect()
}

async fn run_microsoft_lines(lines: &[String], tl: &str) -> Result<Vec<String>> {
    let batches = chunk_array(lines);
    let tl_owned = tl.to_string();
    let res: Vec<Result<Vec<String>>> = stream::iter(batches)
        .map(|b| {
            let t = tl_owned.clone();
            async move {
                let pairs = microsoft_batch(&b, &t).await?;
                Ok(pairs.into_iter().map(|(s, _)| s).collect())
            }
        })
        .buffered(8)
        .collect()
        .await;
    let mut out = Vec::with_capacity(lines.len());
    for r in res {
        out.extend(r?);
    }
    Ok(out)
}

async fn run_google2_lines(lines: &[String], tl: &str) -> Result<Vec<String>> {
    let batches = chunk_array(lines);
    let tl_owned = tl.to_string();
    let res: Vec<Result<Vec<String>>> = stream::iter(batches)
        .map(|b| {
            let t = tl_owned.clone();
            async move {
                let pairs = google2_batch(&b, &t).await?;
                Ok(pairs.into_iter().map(|(s, _)| s).collect())
            }
        })
        .buffered(8)
        .collect()
        .await;
    let mut out = Vec::with_capacity(lines.len());
    for r in res {
        out.extend(r?);
    }
    Ok(out)
}

async fn run_google_lines(lines: &[String], tl: &str, allow_cooldown_skip: bool) -> Result<Vec<String>> {
    let groups = chunks(lines, DIRECT_CHUNK);
    if groups.is_empty() {
        return Ok(vec![]);
    }
    let mut out = Vec::with_capacity(lines.len());
    let mut use_relay = allow_cooldown_skip && is_endpoint_cooled_down("google_direct");

    if !use_relay {
        let first = &groups[0];
        match translate_group_google(first, tl, false).await {
            Ok(t) => out.extend(t),
            Err(_) => {
                use_relay = true;
                let relay_groups = chunks(first, RELAY_CHUNK);
                let relay_res: Vec<Result<Vec<String>>> = stream::iter(relay_groups)
                    .map(|small| async move { translate_group_google(&small, tl, true).await })
                    .buffered(6)
                    .collect()
                    .await;
                for r in relay_res {
                    out.extend(r?);
                }
            }
        }
        if groups.len() == 1 {
            return Ok(out);
        }
    }

    if !use_relay {
        let rest_results: Vec<Result<Vec<String>>> = stream::iter(groups.into_iter().skip(1))
            .map(|group| async move {
                match translate_group_google(&group, tl, false).await {
                    Ok(t) => Ok(t),
                    Err(_) => {
                        let mut fallback = Vec::with_capacity(group.len());
                        for small in chunks(&group, RELAY_CHUNK) {
                            fallback.extend(translate_group_google(&small, tl, true).await?);
                        }
                        Ok(fallback)
                    }
                }
            })
            .buffered(8)
            .collect()
            .await;
        for r in rest_results {
            out.extend(r?);
        }
    } else {
        let remaining: Vec<String> = if out.is_empty() {
            lines.to_vec()
        } else {
            groups.into_iter().skip(1).flatten().collect()
        };
        let relay_groups = chunks(&remaining, RELAY_CHUNK);
        let relay_res: Vec<Result<Vec<String>>> = stream::iter(relay_groups)
            .map(|small| async move { translate_group_google(&small, tl, true).await })
            .buffered(6)
            .collect()
            .await;
        for r in relay_res {
            out.extend(r?);
        }
    }
    Ok(out)
}

async fn run_yandex_lines(lines: &[String], tl: &str) -> Result<Vec<String>> {
    let tl_owned = tl.to_string();
    let res: Vec<Result<String>> = stream::iter(lines.iter().cloned())
        .map(|l| {
            let t = tl_owned.clone();
            async move { Ok(yandex_single(&l, &t).await?.0) }
        })
        .buffered(8)
        .collect()
        .await;
    res.into_iter().collect()
}

async fn run_deepl_lines(lines: &[String], tl: &str) -> Result<Vec<String>> {
    let tl_owned = tl.to_string();
    let res: Vec<Result<String>> = stream::iter(lines.iter().cloned())
        .map(|l| {
            let t = tl_owned.clone();
            async move { Ok(deepl_single(&l, &t).await?.0) }
        })
        .buffered(6)
        .collect()
        .await;
    res.into_iter().collect()
}

fn engine_order(engine: FreeEngine) -> &'static [FreeEngine] {
    match engine {
        FreeEngine::Auto => &[
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google2,
            FreeEngine::Google,
            FreeEngine::Yandex,
            FreeEngine::Deepl,
        ],
        FreeEngine::Bilibili => &[
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google2,
            FreeEngine::Google,
            FreeEngine::Yandex,
        ],
        FreeEngine::Microsoft => &[
            FreeEngine::Microsoft,
            FreeEngine::Bilibili,
            FreeEngine::Google2,
            FreeEngine::Google,
            FreeEngine::Yandex,
        ],
        FreeEngine::Google => &[
            FreeEngine::Google,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google2,
            FreeEngine::Yandex,
        ],
        FreeEngine::Google2 => &[
            FreeEngine::Google2,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google,
            FreeEngine::Yandex,
        ],
        FreeEngine::Yandex => &[
            FreeEngine::Yandex,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google,
        ],
        FreeEngine::Deepl => &[
            FreeEngine::Deepl,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google,
        ],
    }
}

fn cooldown_key(engine: FreeEngine) -> Option<&'static str> {
    match engine {
        FreeEngine::Bilibili => Some("bilibili"),
        FreeEngine::Microsoft => Some("microsoft"),
        FreeEngine::Google2 => Some("google2"),
        FreeEngine::Yandex => Some("yandex"),
        FreeEngine::Deepl => Some("deepl"),
        FreeEngine::Google | FreeEngine::Auto => None,
    }
}

/// Translates each line into `tl` ("zh-CN" or "en") using the configured default free engine.
pub async fn translate_lines(lines: &[String], tl: &str) -> Result<Vec<String>> {
    translate_lines_with_engine(lines, tl, default_engine()).await
}

/// Translates each line into `tl` using the requested free engine with fast fallback.
pub async fn translate_lines_with_engine(
    lines: &[String],
    tl: &str,
    engine: FreeEngine,
) -> Result<Vec<String>> {
    if lines.is_empty() {
        return Ok(vec![]);
    }
    let mut last_err = None;
    for (idx, &candidate) in engine_order(engine).iter().enumerate() {
        let explicit = idx == 0 && engine != FreeEngine::Auto;
        if !explicit {
            if let Some(key) = cooldown_key(candidate) {
                if is_endpoint_cooled_down(key) {
                    continue;
                }
            }
        }
        let res = match candidate {
            FreeEngine::Bilibili => run_bilibili_lines(lines, tl).await,
            FreeEngine::Microsoft => run_microsoft_lines(lines, tl).await,
            FreeEngine::Google2 => run_google2_lines(lines, tl).await,
            FreeEngine::Google | FreeEngine::Auto => run_google_lines(lines, tl, !explicit).await,
            FreeEngine::Yandex => run_yandex_lines(lines, tl).await,
            FreeEngine::Deepl => run_deepl_lines(lines, tl).await,
        };
        match res {
            Ok(v) if v.len() == lines.len() => return Ok(v),
            Ok(_) => last_err = Some(anyhow!("翻译结果数量不匹配")),
            Err(e) => last_err = Some(e),
        }
    }
    Err(last_err.unwrap_or_else(|| anyhow!("翻译失败，请检查网络或代理设置")))
}

/// Translates a single text with the requested free engine, returning `(translation, detected_lang)`.
pub async fn translate_single_with_engine(
    text: &str,
    tl: &str,
    engine: FreeEngine,
) -> Result<(String, String)> {
    let mut last_err = None;
    for (idx, &candidate) in engine_order(engine).iter().enumerate() {
        let explicit = idx == 0 && engine != FreeEngine::Auto;
        if !explicit {
            if let Some(key) = cooldown_key(candidate) {
                if is_endpoint_cooled_down(key) {
                    continue;
                }
            }
        }
        let res = match candidate {
            FreeEngine::Bilibili => bilibili_single(text, tl).await,
            FreeEngine::Microsoft => microsoft_batch(&[text.to_string()], tl)
                .await
                .and_then(|mut v| v.pop().ok_or_else(|| anyhow!("微软翻译空返回"))),
            FreeEngine::Google2 => google2_batch(&[text.to_string()], tl)
                .await
                .and_then(|mut v| v.pop().ok_or_else(|| anyhow!("Google2 空返回"))),
            FreeEngine::Google | FreeEngine::Auto => {
                if !explicit && is_endpoint_cooled_down("google_direct") {
                    google_relay(text, tl).await
                } else {
                    match google_direct(text, tl).await {
                        Ok(ok) => Ok(ok),
                        Err(_) => google_relay(text, tl).await,
                    }
                }
            }
            FreeEngine::Yandex => yandex_single(text, tl).await,
            FreeEngine::Deepl => deepl_single(text, tl).await,
        };
        match res {
            Ok((t, det)) if !t.trim().is_empty() => return Ok((t.trim().to_string(), det)),
            Ok(_) => last_err = Some(anyhow!("翻译返回为空")),
            Err(e) => last_err = Some(e),
        }
    }
    Err(last_err.unwrap_or_else(|| anyhow!("翻译失败，请检查网络或代理设置")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chunking() {
        let lines: Vec<String> = (0..10).map(|i| format!("line number {i}")).collect();
        let c = chunks(&lines, 40);
        assert!(c.len() > 1);
        assert_eq!(c.iter().map(Vec::len).sum::<usize>(), 10);
    }
    #[test]
    fn anchored_parsing_recovers_merged_and_cjk_brackets() {
        let merged = "[0] 第一句\n而且换行了 【 1 】 第二句 [2] 第三句";
        let got = parse_anchored(merged, 3).expect("should parse all 3 anchors");
        assert_eq!(got, vec!["第一句 而且换行了", "第二句", "第三句"]);
        assert!(parse_anchored("[0] only one", 2).is_none());
    }
    #[test]
    fn engine_parsing_supports_all_free_engines() {
        assert_eq!(FreeEngine::parse("bilibili"), FreeEngine::Bilibili);
        assert_eq!(FreeEngine::parse("bili"), FreeEngine::Bilibili);
        assert_eq!(FreeEngine::parse("microsoft"), FreeEngine::Microsoft);
        assert_eq!(FreeEngine::parse("google2"), FreeEngine::Google2);
        assert_eq!(FreeEngine::parse("google"), FreeEngine::Google);
        assert_eq!(FreeEngine::parse("yandex"), FreeEngine::Yandex);
        assert_eq!(FreeEngine::parse("deepl"), FreeEngine::Deepl);
        assert_eq!(FreeEngine::parse("auto"), FreeEngine::Auto);
        assert_eq!(engine_order(FreeEngine::Auto)[0], FreeEngine::Bilibili);
        let parsed = parse_bilibili_translations_json(
            "```json\n{\"translations\": [\"松鼠会做而大语言模型不会的事\"]}\n```",
            1,
        )
        .expect("should parse fenced json");
        assert_eq!(parsed, vec!["松鼠会做而大语言模型不会的事"]);
        let k = google2_key();
        assert_eq!(k.len(), 39);
        assert!(k.as_bytes().starts_with(&[0x41, 0x49, 0x7a, 0x61]));
    }
}
