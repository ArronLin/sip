/**
 * [INPUT]: study 接入精听。transcript_history 保存上一版。cohere_worker 读取暂停标记。SubCast worker_main 解码音频并执行 Whisper。depends on nsh_core::prelude::*, router::dispatch
 * [OUTPUT]: 转写子进程在窗口创建前退出。exports SipEngine NSH native module (`request(route, body)`) to TSX
 * [POS]: Crate root of ext/sip-native registered via #[native_module("sip-native")]
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
mod ambient_brain;
mod book_ai;
mod book_db;
mod book_discovery;
mod book_meta;
mod book_read_along;
mod book_server;
mod book_tools;
mod book_webdav;
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod cohere_worker;
mod cohere;
mod transcript_history;
mod study;
mod transcription;
mod reading_cache;
mod card_art;
mod cards;
mod quote_poster;
mod discovery;
mod hackerbooks;
mod hn;
mod hn_discussion;
mod kindle_sync;
mod knowledge;
mod mcp_server;
mod media;
mod models_catalog;
mod obsidian_db;
mod obsidian_source;
mod query_dsl;
mod recommend_pool;
mod recommender;
mod router;
mod rss_api;
mod rss_db;
mod social;
mod stats;
mod weread_policy;
mod state;
mod walk_translation;
mod web_archive;
mod webdav_client;
mod weread_sync;
mod wk_cookies;
mod x_bookmarks;
mod x_client;
mod x_sync_sources;

use nsh_core::prelude::*;

/// Unified native Rust backend for Sip (细品): RSS, SubCast Video/Podcast, ASR Transcription, and AI Learning.
#[module]
pub struct SipEngine;

#[module]
impl SipEngine {
    /// Dispatches a JSON-RPC request off the UI thread and returns the JSON response string.
    pub async fn request(route: String, body: String) -> Result<String, String> {
        blocking(move || router::dispatch(&route, &body).map_err(|e| format!("{e:#}")))
            .await
            .map_err(|e| e.to_string())?
    }
}

#[native_module("sip-native")]
fn native(registry: &mut Registry) {
    // SubCast 用当前可执行文件隔离解码和 Whisper。子进程不启动 UI。
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() == Some(std::ffi::OsStr::new("--asr-worker")) {
        let params: Vec<_> = args.map(|v| v.to_string_lossy().into_owned()).collect();
        #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
        if let [audio, model, lang, marker] = params.as_slice() {
            if std::path::Path::new(model).file_name()==Some(std::ffi::OsStr::new(cohere::FILE)) {
                std::process::exit(cohere_worker::main(audio, model, lang, marker));
            }
        }
        std::process::exit(subcast_core::asr::worker_main(&params));
    }
    registry.module::<SipEngine>();
}
