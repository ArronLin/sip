/**
 * [INPUT]: depends on state::SipState, subcast_core::{llm, settings}, reqwest, serde_json
 * [OUTPUT]: exports fetch_provider_models for pulling remote model catalogs (OpenRouter, OpenAI-compatible, Anthropic, Ollama)
 * [POS]: Remote LLM catalog discovery module inside ext/sip-native invoked by /settings/fetch-models
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
use crate::state::SipState;
use anyhow::{anyhow, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use subcast_core::{llm, settings};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteModelInfo {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
    pub is_free: bool,
}

fn is_zero_price(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x == 0.0),
        Some(Value::String(s)) => s.trim().parse::<f64>().is_ok_and(|x| x == 0.0),
        _ => false,
    }
}

fn parse_models_payload(body: &Value) -> Vec<RemoteModelInfo> {
    let arr = body
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| body.get("models").and_then(Value::as_array))
        .or_else(|| body.as_array());
    let Some(items) = arr else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(items.len());

    for item in items {
        let raw_id = item
            .get("id")
            .and_then(Value::as_str)
            .or_else(|| item.get("model").and_then(Value::as_str))
            .or_else(|| item.get("name").and_then(Value::as_str))
            .unwrap_or("")
            .trim();
        if raw_id.is_empty() || !seen.insert(raw_id.to_string()) {
            continue;
        }
        let display_name = item
            .get("name")
            .and_then(Value::as_str)
            .or_else(|| item.get("display_name").and_then(Value::as_str))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(raw_id)
            .to_string();
        let context_length = item
            .get("context_length")
            .and_then(Value::as_u64)
            .or_else(|| item.get("top_provider").and_then(|t| t.get("context_length")).and_then(Value::as_u64))
            .or_else(|| item.get("context_window").and_then(Value::as_u64));
        let pricing = item.get("pricing");
        let free_by_price = pricing.is_some_and(|p| {
            is_zero_price(p.get("prompt")) && is_zero_price(p.get("completion"))
        });
        let is_free = raw_id.ends_with(":free") || free_by_price;

        out.push(RemoteModelInfo {
            id: raw_id.to_string(),
            name: display_name,
            context_length,
            is_free,
        });
    }
    out
}

fn build_models_url(base_url: &str, protocol: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/models") {
        return trimmed.to_string();
    }
    if protocol == "anthropic" {
        if trimmed.ends_with("/v1") {
            return format!("{trimmed}/models");
        }
        return format!("{trimmed}/v1/models");
    }
    format!("{trimmed}/models")
}

async fn request_json(
    http: &reqwest::Client,
    url: &str,
    protocol: &str,
    provider_id: &str,
    api_key: Option<&str>,
) -> Result<Value> {
    let mut req = http
        .get(url)
        .header("Accept", "application/json")
        .timeout(std::time::Duration::from_secs(20));

    if let Some(key) = api_key.map(str::trim).filter(|s| !s.is_empty()) {
        if protocol == "anthropic" {
            req = req
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01");
        } else {
            req = req.header("Authorization", format!("Bearer {key}"));
        }
    } else if protocol == "anthropic" {
        req = req.header("anthropic-version", "2023-06-01");
    }

    if provider_id == "openrouter" || url.contains("openrouter.ai") {
        req = req
            .header("HTTP-Referer", "https://sip.qiaomu.ai")
            .header("X-Title", "Sip");
    }

    let resp = req
        .send()
        .await
        .with_context(|| format!("无法连接模型列表接口：{url}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let preview: String = text.trim().chars().take(180).collect();
        return Err(anyhow!(
            "拉取模型列表失败（HTTP {}）{}",
            status.as_u16(),
            if preview.is_empty() {
                String::new()
            } else {
                format!("：{preview}")
            }
        ));
    }
    serde_json::from_str::<Value>(&text).with_context(|| format!("模型列表返回的不是有效 JSON：{url}"))
}

pub async fn fetch_provider_models(
    state: &SipState,
    provider_id: &str,
    base_url_override: Option<&str>,
    api_key_override: Option<&str>,
) -> Result<Value> {
    let preset = settings::PROVIDER_PRESETS.iter().find(|p| p.id == provider_id);
    let subcast = settings::load_effective(&state.subcast).unwrap_or_else(|_| settings::defaults_json());
    let saved = &subcast["providers"][provider_id];

    let base_url = base_url_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| saved["baseUrl"].as_str().map(str::trim).filter(|s| !s.is_empty()))
        .or_else(|| preset.map(|p| p.base_url).filter(|s| !s.is_empty()))
        .ok_or_else(|| anyhow!("请先填写接口地址 (Base URL)"))?;

    let protocol = saved["protocol"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| preset.map(|p| p.protocol))
        .unwrap_or("openai");

    let saved_key = llm::get_key(provider_id);
    let effective_key = api_key_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(saved_key.as_deref());

    let primary_url = build_models_url(base_url, protocol);
    let mut models = match request_json(&state.http, &primary_url, protocol, provider_id, effective_key).await {
        Ok(val) => parse_models_payload(&val),
        Err(primary_err) => {
            // Ollama fallback: /api/tags
            if provider_id == "ollama" {
                let root = base_url.trim_end_matches('/').trim_end_matches("/v1");
                let tags_url = format!("{root}/api/tags");
                let val = request_json(&state.http, &tags_url, "openai", provider_id, effective_key)
                    .await
                    .map_err(|_| primary_err)?;
                parse_models_payload(&val)
            } else {
                return Err(primary_err);
            }
        }
    };

    // For non-OpenRouter OpenAI endpoints, sort alphabetically for clean browsing.
    // OpenRouter already orders newest/featured models first.
    if provider_id != "openrouter" && !primary_url.contains("openrouter.ai") {
        models.sort_by(|a, b| a.id.to_lowercase().cmp(&b.id.to_lowercase()));
    }

    Ok(json!({
        "models": models,
        "count": models.len(),
        "sourceUrl": primary_url,
    }))
}
