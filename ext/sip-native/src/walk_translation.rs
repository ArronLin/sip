/**
 * [INPUT]: SubCast 的 SQLite 译文缓存、Google 短文本翻译和指定的翻译模型。
 * [OUTPUT]: translate 按需返回漫步标题和摘要的中文译文。允许单项成功。
 * [POS]: 只接收当前条目的预览。与信息流共用标题缓存，不启动字幕或全文任务。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::state::SipState;
use serde_json::{Value, json};
use std::time::Duration;
use subcast_core::{
    ai,
    ctx::NoopSink,
    db,
    model::{Segment, short_hash},
    ops, settings,
};
use tokio::time::timeout;

fn usable(text: &str, original: &str) -> bool {
    text.trim() != original.trim() && text.chars().any(|c| ('一'..='鿿').contains(&c))
}

fn cache_key(text: &str) -> String {
    // 与 ops::translate_texts 及共享字幕缓存保持相同的键。
    short_hash(&format!("zh-CN|{text}"), 24)
}

#[derive(Debug, PartialEq, Clone, Copy)]
enum Engine {
    Google,
    Model,
}
use Engine::{Google, Model};

fn engines(cfg: &Value) -> &'static [Engine] {
    match cfg["translateMode"].as_str() {
        Some("google") => &[Google],
        Some("llm" | "ai") => &[Model, Google],
        _ if cfg["translateProvider"]
            .as_str()
            .is_some_and(|p| !p.is_empty()) =>
        {
            &[Model, Google]
        }
        _ => &[Google, Model],
    }
}

async fn model_lines(state: &SipState, lines: &[String]) -> Option<Vec<String>> {
    let ctx = &state.subcast;
    let provider =
        settings::resolve_translate_provider(ctx, None, None).filter(settings::provider_ready)?;
    let segments: Vec<_> = lines
        .iter()
        .map(|text| Segment {
            text: text.clone(),
            start: 0.,
            end: 0.,
            words: None,
            speaker: None,
        })
        .collect();
    let batch = ai::Batch {
        ids: (0..lines.len()).collect(),
    };
    let mut translated = ai::translate_batch(
        ctx, &provider, &segments, &batch, "", "", None, "zh-CN", false, &NoopSink,
    )
    .await
    .ok()?;
    Some(
        batch
            .ids
            .iter()
            .map(|id| translated.remove(id).unwrap_or_default())
            .collect(),
    )
}

pub async fn translate(state: &SipState, payload: &Value) -> Value {
    let ctx = &state.subcast;
    let id = payload["id"].as_str().unwrap_or("");
    let fields = ["title", "summary"];
    let mut out = json!({});
    let mut pending = Vec::new();
    {
        let conn = ctx.db.lock();
        for key in fields {
            let text = payload[key].as_str().unwrap_or("").trim();
            if text.is_empty() || text.chars().count() > 1000 {
                continue;
            }
            let cached = db::tr_get(&conn, &cache_key(text))
                .ok()
                .flatten()
                .or_else(|| {
                    if key == "title" && !id.is_empty() {
                        db::get_blob(&conn, id, "title-zh").ok().flatten()
                    } else {
                        None
                    }
                });
            if let Some(zh) = cached.filter(|s| usable(s, text)) {
                out[key] = Value::String(zh);
            } else {
                pending.push((key, text));
            }
        }
    }
    if pending.is_empty() {
        return out;
    }
    let cfg = settings::load_effective(ctx).unwrap_or_default();
    for &engine in engines(&cfg) {
        let lines: Vec<_> = pending.iter().map(|(_, s)| s.to_string()).collect();
        let limit = if engine == Google { 17 } else { 12 };
        let result = timeout(Duration::from_secs(limit), async {
            if engine == Model {
                model_lines(state, &lines).await
            } else {
                ops::translate_texts(ctx, &lines, Some("zh-CN")).await.ok()
            }
        })
        .await;
        let Ok(Some(translated)) = result else {
            continue;
        };
        let conn = ctx.db.lock();
        for (&(key, original), zh) in pending.iter().zip(translated) {
            let zh = zh.trim();
            if !usable(zh, original) {
                continue;
            }
            if engine == Model {
                let _ = db::tr_put(&conn, &cache_key(original), zh);
            }
            if key == "title" && !id.is_empty() {
                let _ = db::set_blob(&conn, id, "title-zh", zh);
            }
            out[key] = Value::String(zh.into());
        }
        pending.retain(|(key, _)| out[*key].is_null());
        if pending.is_empty() {
            break;
        }
    }
    out
}

#[allow(dead_code)]
pub fn has_cjk_chars(s: &str) -> bool {
    s.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
}

/// Batch paragraph translation endpoint for automatic immersive bilingual reading.
/// Translates up to 48 non-Chinese paragraphs, hitting SQLite cache first and falling back cleanly between AI & Google Translate.
pub async fn translate_paragraphs(state: &SipState, payload: &Value) -> Value {
    let ctx = &state.subcast;
    let force = payload.get("force").and_then(Value::as_bool).unwrap_or(false);
    let raw_list: Vec<String> = payload
        .get("paragraphs")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                .take(48)
                .collect()
        })
        .unwrap_or_default();

    let mut results: Vec<Option<String>> = vec![None; raw_list.len()];
    let mut pending: Vec<(usize, String)> = Vec::new();
    let mut used_engine = "cache".to_string();

    {
        let conn = ctx.db.lock();
        for (idx, text) in raw_list.iter().enumerate() {
            if text.is_empty() || text.chars().count() > 2400 {
                continue;
            }
            if !force {
                if let Some(cached) = db::tr_get(&conn, &cache_key(text))
                    .ok()
                    .flatten()
                    .filter(|s| usable(s, text))
                {
                    results[idx] = Some(cached);
                    continue;
                }
            }
            pending.push((idx, text.clone()));
        }
    }

    if !pending.is_empty() {
        let cfg = settings::load_effective(ctx).unwrap_or_default();
        for &engine in engines(&cfg) {
            if pending.is_empty() {
                break;
            }
            for chunk in pending.clone().chunks(14) {
                let lines: Vec<String> = chunk.iter().map(|(_, s)| s.clone()).collect();
                let limit = if engine == Google { 20 } else { 24 };
                let result = timeout(Duration::from_secs(limit), async {
                    if engine == Model {
                        model_lines(state, &lines).await
                    } else {
                        ops::translate_texts(ctx, &lines, Some("zh-CN")).await.ok()
                    }
                })
                .await;
                let Ok(Some(translated)) = result else {
                    continue;
                };
                used_engine = if engine == Model { "model" } else { "google" }.to_string();
                let conn = ctx.db.lock();
                for ((idx, original), zh) in chunk.iter().zip(translated) {
                    let clean_zh = zh.trim();
                    if usable(clean_zh, original) {
                        let _ = db::tr_put(&conn, &cache_key(original), clean_zh);
                        results[*idx] = Some(clean_zh.to_string());
                    }
                }
            }
            pending.retain(|(idx, _)| results[*idx].is_none());
        }
    }

    json!({
        "translations": results,
        "engine": used_engine,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn respects_engine_preference_and_rejects_echoes() {
        assert_eq!(
            engines(&json!({"translateMode":"google","translateProvider":"model"})),
            &[Google]
        );
        assert_eq!(
            engines(&json!({"translateMode":"auto","translateProvider":"model"})),
            &[Model, Google]
        );
        assert_eq!(engines(&json!({})), &[Google, Model]);
        assert!(usable("走进 Canva", "Inside Canva"));
        assert!(!usable("Inside Canva", "Inside Canva"));
        assert!(!usable("other English", "Inside Canva"));
        assert_ne!(cache_key("First summary"), cache_key("Revised summary"));
    }
}
