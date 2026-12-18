/**
 * [INPUT]: depends on state::SipState, ambient_brain, diagnostics, knowledge, rss_api, book_webdav, serde_json
 * [OUTPUT]: exports CapabilityAccess, CapabilitySpec, all_capabilities, mcp_tools_schema, capabilities_catalog_json, execute_capability
 * [POS]: Single capability registry shared by sip-mcp, router diagnostics/catalog, and frontend self-test so tool metadata, permissions, and dispatch stay in sync
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::diagnostics::{self, SipErrorCode};
use crate::state::SipState;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CapabilityAccess {
    Read,
    Write,
}

impl CapabilityAccess {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Write => "write",
        }
    }
}

pub struct CapabilitySpec {
    pub name: &'static str,
    pub route: &'static str,
    pub access: CapabilityAccess,
    pub description: &'static str,
    pub input_schema: fn() -> Value,
}

fn schema_search_knowledge() -> Value {
    json!({
        "type": "object",
        "properties": {
            "query": { "type": "string", "description": "Search query in Chinese or English" },
            "source_types": { "type": "array", "items": { "type": "string" }, "description": "Optional filter: highlight, article, obsidian, weread, media, book" },
            "limit": { "type": "integer", "default": 12 }
        },
        "required": ["query"]
    })
}

fn schema_list_highlights() -> Value {
    json!({
        "type": "object",
        "properties": {
            "kind": { "type": "string", "description": "all | article | obsidian | weread | media | book" },
            "query": { "type": "string", "description": "Optional keyword or Omnivore Query DSL" },
            "limit": { "type": "integer", "default": 20 }
        }
    })
}

fn schema_get_document() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": { "type": "string", "description": "Article or Obsidian document ID" }
        },
        "required": ["id"]
    })
}

fn schema_ambient_connections() -> Value {
    json!({
        "type": "object",
        "properties": {
            "text": { "type": "string", "description": "Topic, draft excerpt, or question" },
            "article_id": { "type": "string", "description": "Optional Sip article ID" },
            "limit": { "type": "integer", "default": 8 }
        }
    })
}

fn schema_add_highlight() -> Value {
    json!({
        "type": "object",
        "properties": {
            "quote": { "type": "string", "description": "Highlight or insight text" },
            "note": { "type": "string", "description": "Optional personal commentary" },
            "source_title": { "type": "string", "description": "Source title" },
            "source_url": { "type": "string", "description": "Optional URL" },
            "tags": { "type": "array", "items": { "type": "string" } }
        },
        "required": ["quote"]
    })
}

fn schema_add_rss_subscription() -> Value {
    json!({
        "type": "object",
        "properties": {
            "url": { "type": "string", "description": "RSS/Atom feed URL or website URL" },
            "title": { "type": "string", "description": "Optional custom feed title" },
            "group": { "type": "string", "description": "Optional folder/group name" }
        },
        "required": ["url"]
    })
}

fn schema_add_vocab() -> Value {
    json!({
        "type": "object",
        "properties": {
            "word": { "type": "string", "description": "English word or phrase to save" },
            "meaning": { "type": "string", "description": "Optional Chinese/English definition" },
            "context": { "type": "string", "description": "Optional example sentence or source context" },
            "source_title": { "type": "string", "description": "Optional source title" }
        },
        "required": ["word"]
    })
}

fn schema_trigger_sync() -> Value {
    json!({
        "type": "object",
        "properties": {
            "force_scan": { "type": "boolean", "default": false, "description": "Force full scan instead of ETag fast-path" }
        }
    })
}

fn schema_run_diagnostics() -> Value {
    json!({
        "type": "object",
        "properties": {}
    })
}

static CAPABILITIES: &[CapabilitySpec] = &[
    CapabilitySpec {
        name: "sip_search_knowledge",
        route: "/knowledge/search",
        access: CapabilityAccess::Read,
        description: "Hybrid cross-modal search across all Sip knowledge: highlights (RSS, WeRead, Obsidian, Podcasts, Books), articles, Obsidian notes, and ebooks.",
        input_schema: schema_search_knowledge,
    },
    CapabilitySpec {
        name: "sip_list_highlights",
        route: "/highlights/list",
        access: CapabilityAccess::Read,
        description: "List saved highlights and margin notes across RSS articles, Obsidian notes, WeRead books, Podcasts/Videos, and local EPUB/PDF books.",
        input_schema: schema_list_highlights,
    },
    CapabilitySpec {
        name: "sip_get_document",
        route: "/rss/article",
        access: CapabilityAccess::Read,
        description: "Fetch the full content, labels, doc note, and associated highlights of a specific RSS article or Obsidian note by id.",
        input_schema: schema_get_document,
    },
    CapabilitySpec {
        name: "sip_get_ambient_connections",
        route: "/knowledge/ambient",
        access: CapabilityAccess::Read,
        description: "Find semantically related past highlights across all media sources for a given topic, draft paragraph, or article ID.",
        input_schema: schema_ambient_connections,
    },
    CapabilitySpec {
        name: "sip_add_highlight",
        route: "/highlights/add",
        access: CapabilityAccess::Write,
        description: "Save a new quote, insight, or note directly into Sip's unified knowledge studio.",
        input_schema: schema_add_highlight,
    },
    CapabilitySpec {
        name: "sip_add_rss_subscription",
        route: "/rss/subscribe",
        access: CapabilityAccess::Write,
        description: "Subscribe to a new RSS/Atom feed URL into Sip's personal subscriptions.",
        input_schema: schema_add_rss_subscription,
    },
    CapabilitySpec {
        name: "sip_add_vocab",
        route: "/vocab/add",
        access: CapabilityAccess::Write,
        description: "Add an English word or phrase with optional context into Sip's FSRS vocabulary notebook.",
        input_schema: schema_add_vocab,
    },
    CapabilitySpec {
        name: "sip_trigger_sync",
        route: "/books/webdav/sync",
        access: CapabilityAccess::Write,
        description: "Trigger an immediate multi-device sync across configured WebDAV or cloud folder scopes.",
        input_schema: schema_trigger_sync,
    },
    CapabilitySpec {
        name: "sip_run_diagnostics",
        route: "/diagnostics/run",
        access: CapabilityAccess::Read,
        description: "Run Sip Doctor local health checks (database, bundled asset integrity manifest, MCP server, sync, AI readiness, and proxy) with all secrets redacted.",
        input_schema: schema_run_diagnostics,
    },
];

pub fn all_capabilities() -> &'static [CapabilitySpec] {
    CAPABILITIES
}

pub fn find_capability(name: &str) -> Option<&'static CapabilitySpec> {
    CAPABILITIES.iter().find(|c| c.name == name)
}

pub fn mcp_tools_schema(include_write: bool) -> Value {
    let items: Vec<Value> = CAPABILITIES
        .iter()
        .filter(|c| include_write || c.access == CapabilityAccess::Read)
        .map(|c| {
            json!({
                "name": c.name,
                "description": c.description,
                "inputSchema": (c.input_schema)(),
                "annotations": {
                    "readOnlyHint": c.access == CapabilityAccess::Read,
                }
            })
        })
        .collect();
    Value::Array(items)
}

pub fn capabilities_catalog_json() -> Value {
    let items: Vec<Value> = CAPABILITIES
        .iter()
        .map(|c| {
            json!({
                "name": c.name,
                "route": c.route,
                "access": c.access.as_str(),
                "description": c.description,
            })
        })
        .collect();
    json!({
        "count": items.len(),
        "capabilities": items,
    })
}

pub fn execute_capability(
    state: &SipState,
    name: &str,
    args: &Value,
    allow_write: bool,
) -> Result<Value> {
    let Some(spec) = find_capability(name) else {
        return Err(anyhow!("[{}] Unknown capability: {name}", SipErrorCode::InvalidParams.as_str()));
    };
    if spec.access == CapabilityAccess::Write && !allow_write {
        return Err(anyhow!(
            "[{}] Capability '{name}' requires a write-enabled MCP token",
            SipErrorCode::McpWriteForbidden.as_str()
        ));
    }

    match name {
        "sip_search_knowledge" => {
            let query = args.get("query").and_then(Value::as_str).unwrap_or("");
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(12) as usize;
            let types: Option<Vec<String>> = args.get("source_types").and_then(Value::as_array).map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            });
            crate::ambient_brain::hybrid_search_knowledge(state, query, types.as_deref(), limit)
        }
        "sip_list_highlights" => {
            let kind = args.get("kind").and_then(Value::as_str);
            let query = args.get("query").and_then(Value::as_str);
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20) as usize;
            let mut items = state.rss_db.lock().list_highlights(kind, query)?;
            items.truncate(limit.clamp(1, 100));
            Ok(json!({ "highlights": items, "count": items.len() }))
        }
        "sip_get_document" => {
            let id = args.get("id").and_then(Value::as_str).unwrap_or("");
            let art = state.rss_db.lock().get_article(id)?;
            let hls = state.rss_db.lock().list_highlights_for_source(id)?;
            Ok(json!({ "document": art, "highlights": hls }))
        }
        "sip_get_ambient_connections" => {
            let text = args.get("text").and_then(Value::as_str);
            let aid = args.get("article_id").and_then(Value::as_str);
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(8) as usize;
            crate::ambient_brain::find_ambient_connections(state, aid, text, limit)
        }
        "sip_add_highlight" => {
            let quote = args.get("quote").and_then(Value::as_str).unwrap_or("");
            let note = args.get("note").and_then(Value::as_str).unwrap_or("");
            let title = args
                .get("source_title")
                .and_then(Value::as_str)
                .unwrap_or("AI Agent 摘录");
            let url = args.get("source_url").and_then(Value::as_str).unwrap_or("");
            let tags = args.get("tags").cloned().unwrap_or_else(|| json!(["MCP"]));
            let payload = json!({
                "sourceKind": "article",
                "sourceId": "",
                "sourceTitle": title,
                "sourceAuthor": "MCP Agent",
                "sourceUrl": url,
                "quoteOrig": quote,
                "note": note,
                "tags": tags,
            });
            crate::knowledge::add_highlight(state, &payload)
        }
        "sip_add_rss_subscription" => {
            let url = args
                .get("url")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow!("[{}] 缺少订阅链接 url", SipErrorCode::InvalidParams.as_str()))?;
            let title = args.get("title").and_then(Value::as_str);
            let group = args.get("group").and_then(Value::as_str);
            let feed = state
                .rt
                .block_on(crate::rss_api::subscribe_personal_feed(state, url, title, group))?;
            Ok(json!({ "ok": true, "feed": feed }))
        }
        "sip_add_vocab" => {
            let word = args
                .get("word")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow!("[{}] 缺少单词 word", SipErrorCode::InvalidParams.as_str()))?;
            let payload = json!({
                "word": word,
                "meaning": args.get("meaning").and_then(Value::as_str).unwrap_or(""),
                "context": args.get("context").and_then(Value::as_str).unwrap_or(""),
                "sourceTitle": args.get("source_title").and_then(Value::as_str).unwrap_or("MCP Agent"),
            });
            crate::knowledge::add_vocab_word(state, &payload)
        }
        "sip_trigger_sync" => {
            let force_scan = args
                .get("force_scan")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            state
                .rt
                .block_on(crate::book_webdav::webdav_sync_now(state, force_scan))
        }
        "sip_run_diagnostics" => Ok(serde_json::to_value(diagnostics::run_diagnostics(state))?),
        _ => Err(anyhow!("[{}] Unimplemented capability: {name}", SipErrorCode::InternalError.as_str())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_only_schema_excludes_write_capabilities() {
        let all = mcp_tools_schema(true);
        let ro = mcp_tools_schema(false);
        let all_arr = all.as_array().unwrap();
        let ro_arr = ro.as_array().unwrap();
        assert_eq!(all_arr.len(), 9);
        assert_eq!(ro_arr.len(), 5);
        assert!(ro_arr.iter().all(|t| t["annotations"]["readOnlyHint"] == true));
        assert!(!ro_arr.iter().any(|t| t["name"] == "sip_add_highlight"));
        assert!(!ro_arr.iter().any(|t| t["name"] == "sip_trigger_sync"));
    }
}
