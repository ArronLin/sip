/**
 * [INPUT]: depends on crate::state::SipState, subcast_core::shadow, parking_lot::Mutex, std::sync::atomic::AtomicU32
 * [OUTPUT]: exports start(), stop(), clear(), level(), status(), hear(), and open_mic_settings() for media shadowing RPC
 * [POS]: Native RPC bridge connecting TSX ShadowingBar to subcast_core::shadow microphone capture & local/cloud ASR scoring
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::state::SipState;
use anyhow::Result;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

static SHADOW_LEVEL: once_cell::sync::Lazy<Arc<AtomicU32>> =
    once_cell::sync::Lazy::new(|| Arc::new(AtomicU32::new(0)));

pub fn status(state: &SipState, payload: &Value) -> Value {
    let model = payload["model"].as_str().unwrap_or("");
    let st = subcast_core::shadow::status(&state.subcast, model);
    serde_json::to_value(st).unwrap_or_else(|_| json!({ "kind": "none" }))
}

pub fn start() -> Result<Value> {
    SHADOW_LEVEL.store(0, Ordering::Relaxed);
    let lv = Arc::clone(&SHADOW_LEVEL);
    subcast_core::shadow::start(move |peak| {
        loop {
            let cur_bits = lv.load(Ordering::Relaxed);
            let cur = f32::from_bits(cur_bits);
            if peak <= cur {
                break;
            }
            if lv
                .compare_exchange_weak(
                    cur_bits,
                    peak.to_bits(),
                    Ordering::Relaxed,
                    Ordering::Relaxed,
                )
                .is_ok()
            {
                break;
            }
        }
    })?;
    Ok(json!({ "ok": true }))
}

pub fn level() -> Value {
    let bits = SHADOW_LEVEL.swap(0, Ordering::Relaxed);
    let val = f32::from_bits(bits);
    json!({ "level": if val.is_finite() { val } else { 0.0 } })
}

pub fn clear() -> Value {
    SHADOW_LEVEL.store(0, Ordering::Relaxed);
    subcast_core::shadow::clear();
    json!({ "ok": true })
}

pub async fn hear(state: &SipState, payload: &Value) -> Result<Value> {
    let model = payload["model"].as_str().unwrap_or("");
    let language = payload["language"].as_str().unwrap_or("en");
    let text = subcast_core::shadow::hear(&state.subcast, model, language).await?;
    Ok(json!({ "text": text }))
}

pub fn stop() -> Value {
    subcast_core::shadow::stop();
    SHADOW_LEVEL.store(0, Ordering::Relaxed);
    json!({ "ok": true })
}

pub fn open_mic_settings() -> Value {
    subcast_core::shadow::open_mic_settings();
    json!({ "ok": true })
}
