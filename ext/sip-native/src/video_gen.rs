/**
 * [INPUT]: depends on state::SipState, video_prompt, video_audio, font_assets, http_client, media::resolve_scenario_provider, macos_video_render.m FFI (sip_render_html_video_frames), subcast_core::{llm, ops, settings, speech, videoclip}, regex, serde_json, tokio
 * [OUTPUT]: exports start_video_job, get_video_job_status, cancel_video_job, export_video_to_downloads, reveal_video_in_finder, map_video_dimensions
 * [POS]: Pure-client AI explainer video generation engine in ext/sip-native orchestrating creative director LLM (Astra 6.3 / Agent CLI / API), source-image localization, style diversity memory, parallel TTS voiceover + procedural SFX/ambient ducking mix, Hero Frame poster capture, bilingual subtitles, offscreen WKWebView frame capture, and FFmpeg hardware MP4 encoding
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::font_assets;
use crate::state::SipState;
use crate::video_prompt::{
    build_director_prompts, build_fallback_stage_html, build_stage_prompts,
    build_stage_refine_prompts, build_stage_repair_prompts, build_stage_restyle_prompts,
    build_vlm_critique_prompt, compute_hero_poster_time_sec, compute_scene_sub_beats,
    extract_html_document, extract_json_object, resolve_scene_pause_sec,
    wrap_stage_html_with_runtime, VideoAssetMeta, VideoDirectorPlan, VideoScene, VideoStyleRecord,
};
use anyhow::{anyhow, Context, Result};
use base64::Engine;
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};
use subcast_core::{llm, ops, settings, speech, videoclip};
use tokio::sync::Mutex as AsyncMutex;

static RENDER_LOCK: Lazy<AsyncMutex<()>> = Lazy::new(|| AsyncMutex::new(()));
static VIDEO_JOBS: Lazy<StdMutex<HashMap<String, VideoJobState>>> =
    Lazy::new(|| StdMutex::new(HashMap::new()));

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoJobResult {
    pub id: String,
    pub title: String,
    pub archetype: String,
    pub color_mood: String,
    pub layout_metaphor: String,
    pub mp4_path: String,
    pub mp4_url: String,
    pub poster_path: String,
    pub poster_url: String,
    pub stage_html_path: String,
    pub aspect_ratio: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub duration_sec: f64,
    pub has_audio: bool,
    pub bilingual: bool,
    pub provider: String,
    pub model: String,
    pub elapsed_ms: u64,
    pub warning: Option<String>,
}

#[derive(Clone, Debug)]
struct VideoJobState {
    pub job_id: String,
    pub status: String, // "running" | "done" | "error" | "cancelled"
    pub stage: String,
    pub message: String,
    pub progress: f64, // 0.0 .. 1.0
    pub cancel: Arc<AtomicBool>,
    pub result: Option<VideoJobResult>,
    pub error: Option<String>,
    pub updated_at: i64,
}

impl VideoJobState {
    fn to_json(&self) -> Value {
        json!({
            "jobId": self.job_id,
            "status": self.status,
            "stage": self.stage,
            "message": self.message,
            "progress": self.progress,
            "result": self.result,
            "error": self.error,
        })
    }
}

#[cfg(target_os = "macos")]
type SipVideoFrameCallback = extern "C" fn(
    frame_index: std::ffi::c_int,
    total_frames: std::ffi::c_int,
    rgba_bytes: *const u8,
    byte_len: usize,
    user_data: *mut std::ffi::c_void,
) -> std::ffi::c_int;

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn sip_render_html_video_frames(
        html_path_utf8: *const std::ffi::c_char,
        base_dir_utf8: *const std::ffi::c_char,
        width: std::ffi::c_int,
        height: std::ffi::c_int,
        fps: std::ffi::c_int,
        duration_sec: f64,
        poster_time_sec: f64,
        poster_path_utf8: *const std::ffi::c_char,
        frame_cb: SipVideoFrameCallback,
        user_data: *mut std::ffi::c_void,
    ) -> *mut std::ffi::c_char;
    fn sip_audit_html_video_stage(
        html_path_utf8: *const std::ffi::c_char,
        base_dir_utf8: *const std::ffi::c_char,
        width: std::ffi::c_int,
        height: std::ffi::c_int,
        sample_times: *const f64,
        sample_count: std::ffi::c_int,
        bottom_safe_px: std::ffi::c_int,
        contact_sheet_path_utf8: *const std::ffi::c_char,
    ) -> *mut std::ffi::c_char;
    fn sip_free_cstr(ptr: *mut std::ffi::c_char);
}

#[cfg(target_os = "macos")]
async fn audit_stage_html(
    html_path: PathBuf,
    base_dir: PathBuf,
    width: u32,
    height: u32,
    sample_times: Vec<f64>,
    bottom_safe_px: u32,
    contact_sheet_path: Option<PathBuf>,
) -> Vec<String> {
    use std::ffi::{CStr, CString};
    tokio::task::spawn_blocking(move || {
        if sample_times.is_empty() {
            return Vec::new();
        }
        let Ok(html_c) = CString::new(html_path.to_string_lossy().as_ref()) else {
            return Vec::new();
        };
        let Ok(base_c) = CString::new(base_dir.to_string_lossy().as_ref()) else {
            return Vec::new();
        };
        let sheet_c = contact_sheet_path
            .as_ref()
            .and_then(|p| CString::new(p.to_string_lossy().as_ref()).ok());
        let raw_json = unsafe {
            let ptr = sip_audit_html_video_stage(
                html_c.as_ptr(),
                base_c.as_ptr(),
                width as std::ffi::c_int,
                height as std::ffi::c_int,
                sample_times.as_ptr(),
                sample_times.len() as std::ffi::c_int,
                bottom_safe_px as std::ffi::c_int,
                sheet_c.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null()),
            );
            if ptr.is_null() {
                return Vec::new();
            }
            let s = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            sip_free_cstr(ptr);
            s
        };
        serde_json::from_str::<Value>(&raw_json)
            .ok()
            .and_then(|v| {
                v["issues"].as_array().map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
            })
            .unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
async fn audit_stage_html(
    _html_path: PathBuf,
    _base_dir: PathBuf,
    _width: u32,
    _height: u32,
    _sample_times: Vec<f64>,
    _bottom_safe_px: u32,
    _contact_sheet_path: Option<PathBuf>,
) -> Vec<String> {
    Vec::new()
}

/// Optional VLM visual critique pass on the rendered 3x3 contact sheet.
/// Silently returns empty Vec if provider is CLI-only, non-vision, or times out.
async fn critique_contact_sheet_with_vlm(
    resolved: &settings::ResolvedProvider,
    sheet_path: &Path,
    plan: &VideoDirectorPlan,
    width: u32,
    height: u32,
    bottom_safe_px: u32,
) -> Vec<String> {
    let proto = resolved.provider.protocol.trim().to_ascii_lowercase();
    if proto == "cli" || resolved.provider.base_url.trim().is_empty() {
        return Vec::new();
    }
    let Ok(bytes) = std::fs::read(sheet_path) else {
        return Vec::new();
    };
    if bytes.is_empty() || bytes.len() > 6 * 1024 * 1024 {
        return Vec::new();
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let rubric = build_vlm_critique_prompt(plan, width, height, bottom_safe_px);
    let base = resolved.provider.base_url.trim_end_matches('/');
    let api_key_owned = llm::get_key(&resolved.provider.id).unwrap_or_default();
    let api_key = api_key_owned.trim();
    let model = resolved.provider.model.trim();
    if model.is_empty() {
        return Vec::new();
    }

    let client = crate::http_client::client();
    let req = if proto == "anthropic" {
        let url = if base.ends_with("/v1") {
            format!("{base}/messages")
        } else {
            format!("{base}/v1/messages")
        };
        let body = json!({
            "model": model,
            "max_tokens": 700,
            "temperature": 0.1,
            "messages": [{
                "role": "user",
                "content": [
                    {
                        "type": "image",
                        "source": { "type": "base64", "media_type": "image/jpeg", "data": b64 }
                    },
                    { "type": "text", "text": rubric }
                ]
            }]
        });
        let mut r = client
            .post(url)
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .timeout(Duration::from_secs(28))
            .json(&body);
        if !api_key.is_empty() {
            r = r.header("x-api-key", api_key);
        }
        r
    } else {
        let url = if base.ends_with("/chat/completions") {
            base.to_string()
        } else if base.ends_with("/v1") {
            format!("{base}/chat/completions")
        } else {
            format!("{base}/v1/chat/completions")
        };
        let data_uri = format!("data:image/jpeg;base64,{b64}");
        let body = json!({
            "model": model,
            "max_tokens": 700,
            "temperature": 0.1,
            "messages": [{
                "role": "user",
                "content": [
                    { "type": "text", "text": rubric },
                    { "type": "image_url", "image_url": { "url": data_uri, "detail": "low" } }
                ]
            }]
        });
        let mut r = client
            .post(url)
            .header("content-type", "application/json")
            .timeout(Duration::from_secs(28))
            .json(&body);
        if !api_key.is_empty() {
            r = r.header("authorization", format!("Bearer {api_key}"));
        }
        r
    };

    let Ok(resp) = req.send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(v) = resp.json::<Value>().await else {
        return Vec::new();
    };

    let raw_text = if proto == "anthropic" {
        v["content"]
            .as_array()
            .and_then(|arr| arr.iter().find_map(|c| c["text"].as_str()))
            .unwrap_or("")
    } else {
        v["choices"][0]["message"]["content"].as_str().unwrap_or("")
    };
    let Some(parsed) = extract_json_object(raw_text) else {
        return Vec::new();
    };
    if parsed["ok"].as_bool() == Some(true) {
        return Vec::new();
    }
    parsed["issues"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(str::trim).filter(|s| !s.is_empty()))
                .take(4)
                .map(|s| format!("[视觉审稿] {s}"))
                .collect()
        })
        .unwrap_or_default()
}

/// Generates up to 2 bespoke AI key-art illustrations (prioritizing heroSceneId) when director requests
/// `visualPrompt` and an image model is configured. Silently skips if image generation is unavailable.
async fn generate_key_art_assets(
    state: &SipState,
    plan: &mut VideoDirectorPlan,
    assets: &mut Vec<VideoAssetMeta>,
    assets_dir: &Path,
    aspect_ratio: &str,
    job_id: &str,
    cancel: &Arc<AtomicBool>,
) {
    let mut candidate_indices: Vec<usize> = Vec::new();
    let hero_id = plan.hero_scene_id.trim().to_string();
    if let Some(hero_idx) = plan
        .scenes
        .iter()
        .position(|s| s.id.trim().eq_ignore_ascii_case(&hero_id) && !s.visual_prompt.trim().is_empty())
    {
        candidate_indices.push(hero_idx);
    }
    for (i, s) in plan.scenes.iter().enumerate() {
        if candidate_indices.len() >= 2 {
            break;
        }
        if !candidate_indices.contains(&i) && !s.visual_prompt.trim().is_empty() {
            candidate_indices.push(i);
        }
    }
    if candidate_indices.is_empty() {
        return;
    }
    let _ = std::fs::create_dir_all(assets_dir);
    let art_ratio = match aspect_ratio {
        "9:16" => "9:16",
        "3:4" => "3:4",
        "16:9" => "16:9",
        _ => "1:1",
    };

    for (k, scene_idx) in candidate_indices.into_iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let raw_prompt = plan.scenes[scene_idx].visual_prompt.trim().to_string();
        if raw_prompt.is_empty() {
            continue;
        }
        let full_prompt = format!(
            "{raw_prompt}. Editorial art direction, color mood: {}, clean negative space, NO text, NO letters, NO watermark, high contrast focal subject.",
            plan.color_mood.trim()
        );
        let req_id = format!("video-keyart:{job_id}:{k}");
        let res = crate::image_gen::generate_chat_image(
            state,
            &json!({
                "prompt": full_prompt,
                "aspectRatio": art_ratio,
                "requestId": req_id,
            }),
        )
        .await;
        let Ok(val) = res else {
            // Image model not configured or failed -> silently stop trying further key art
            break;
        };
        let Some(src_path_str) = val["path"].as_str() else {
            continue;
        };
        let src_path = Path::new(src_path_str);
        if !src_path.is_file() {
            continue;
        }
        let ext = src_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png");
        let asset_id = format!("ai_art_{}", k + 1);
        let file_name = format!("{asset_id}.{ext}");
        let dest = assets_dir.join(&file_name);
        if std::fs::copy(src_path, &dest).is_err() {
            continue;
        }
        let (w, h) = std::fs::read(&dest)
            .ok()
            .and_then(|b| probe_image_dimensions(&b))
            .unwrap_or((1024, 1024));
        let orientation = if w > h + 40 {
            "landscape"
        } else if h > w + 40 {
            "portrait"
        } else {
            "square"
        };
        assets.push(VideoAssetMeta {
            id: asset_id.clone(),
            rel_path: format!("./assets/{file_name}"),
            width: w,
            height: h,
            orientation: orientation.to_string(),
            caption: format!("AI 原创主视觉插画（{}）", plan.scenes[scene_idx].headline),
        });
        if !plan.scenes[scene_idx].image_refs.contains(&asset_id) {
            plan.scenes[scene_idx].image_refs.insert(0, asset_id);
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedVideoSpec {
    aspect_ratio: String,
    width: u32,
    height: u32,
    fps: u32,
    total_duration: f64,
    has_audio: bool,
    audio_file_name: Option<String>,
    show_subtitles: bool,
    bilingual: bool,
    has_wenkai: bool,
}

fn copy_dir_files(src: &Path, dst: &Path) {
    if !src.is_dir() {
        return;
    }
    let _ = std::fs::create_dir_all(dst);
    if let Ok(entries) = std::fs::read_dir(src) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(name) = p.file_name() {
                    let _ = std::fs::copy(&p, dst.join(name));
                }
            }
        }
    }
}

pub fn map_video_dimensions(ratio: &str, quality: &str) -> (u32, u32, &'static str) {
    let high = quality.trim().eq_ignore_ascii_case("1080p")
        || quality.trim().eq_ignore_ascii_case("high");
    match ratio.trim() {
        "3:4" => {
            if high {
                (1080, 1440, "3:4")
            } else {
                (720, 960, "3:4")
            }
        }
        "16:9" => {
            if high {
                (1920, 1080, "16:9")
            } else {
                (1280, 720, "16:9")
            }
        }
        "1:1" => {
            if high {
                (1080, 1080, "1:1")
            } else {
                (960, 960, "1:1")
            }
        }
        _ => {
            if high {
                (1080, 1920, "9:16")
            } else {
                (720, 1280, "9:16")
            }
        }
    }
}

fn update_job(job_id: &str, stage: &str, message: &str, progress: f64) {
    if let Ok(mut map) = VIDEO_JOBS.lock() {
        if let Some(j) = map.get_mut(job_id) {
            if j.status == "running" {
                j.stage = stage.to_string();
                j.message = message.to_string();
                j.progress = progress.clamp(0.0, 1.0);
                j.updated_at = chrono::Utc::now().timestamp();
            }
        }
    }
}

fn finish_job_ok(job_id: &str, result: VideoJobResult) {
    if let Ok(mut map) = VIDEO_JOBS.lock() {
        if let Some(j) = map.get_mut(job_id) {
            j.status = "done".to_string();
            j.stage = "done".to_string();
            j.message = "视频已生成".to_string();
            j.progress = 1.0;
            j.result = Some(result);
            j.updated_at = chrono::Utc::now().timestamp();
        }
    }
}

fn finish_job_err(job_id: &str, err: String, cancelled: bool) {
    if let Ok(mut map) = VIDEO_JOBS.lock() {
        if let Some(j) = map.get_mut(job_id) {
            j.status = if cancelled { "cancelled" } else { "error" }.to_string();
            j.stage = j.status.clone();
            j.message = err.clone();
            j.error = Some(err);
            j.updated_at = chrono::Utc::now().timestamp();
        }
    }
}

fn generated_videos_root(state: &SipState) -> Result<PathBuf> {
    let dir = state.data_dir.join("generated-videos");
    std::fs::create_dir_all(&dir).context("无法创建视频缓存目录")?;
    Ok(dir)
}

fn load_style_history(root: &Path) -> Vec<VideoStyleRecord> {
    let path = root.join("style-history.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<VideoStyleRecord>>(&raw).unwrap_or_default()
}

fn append_style_history(root: &Path, rec: VideoStyleRecord) {
    let mut list = load_style_history(root);
    list.insert(0, rec);
    list.truncate(8);
    if let Ok(bytes) = serde_json::to_vec_pretty(&list) {
        let _ = std::fs::write(root.join("style-history.json"), bytes);
    }
}

fn probe_image_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    // PNG
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    // JPEG SOF0/SOF2
    if bytes.len() > 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut i = 2usize;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            if matches!(marker, 0xC0 | 0xC1 | 0xC2) {
                let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
                break;
            }
            let seg_len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            if seg_len < 2 {
                break;
            }
            i += 2 + seg_len;
        }
    }
    // WebP VP8X / VP8 / VP8L
    if bytes.len() >= 30 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        if &bytes[12..16] == b"VP8X" {
            let w = 1 + u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]);
            let h = 1 + u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]);
            return Some((w, h));
        }
    }
    None
}

fn ext_from_content_type_or_url(ct: &str, url: &str) -> &'static str {
    let lower_ct = ct.to_ascii_lowercase();
    if lower_ct.contains("png") {
        return "png";
    }
    if lower_ct.contains("webp") {
        return "webp";
    }
    if lower_ct.contains("jpeg") || lower_ct.contains("jpg") {
        return "jpg";
    }
    let lower_url = url.to_ascii_lowercase();
    if lower_url.contains(".png") {
        "png"
    } else if lower_url.contains(".webp") {
        "webp"
    } else {
        "jpg"
    }
}

fn extract_img_urls_from_html(html: &str) -> Vec<(String, String)> {
    static IMG_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)<img\b[^>]*>"#).unwrap());
    static SRC_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)\b(?:src|data-src)\s*=\s*["']([^"']+)["']"#).unwrap());
    static ALT_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?is)\balt\s*=\s*["']([^"']*)["']"#).unwrap());

    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for m in IMG_RE.find_iter(html) {
        let tag = m.as_str();
        let Some(src_cap) = SRC_RE.captures(tag) else {
            continue;
        };
        let url = src_cap[1].trim().replace("&amp;", "&");
        if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("file://"))
        {
            continue;
        }
        let lower = url.to_ascii_lowercase();
        if lower.ends_with(".svg") || lower.contains("favicon") || lower.contains("avatar") {
            continue;
        }
        if !seen.insert(url.clone()) {
            continue;
        }
        let alt = ALT_RE
            .captures(tag)
            .map(|c| c[1].trim().chars().take(80).collect::<String>())
            .unwrap_or_default();
        out.push((url, alt));
        if out.len() >= 10 {
            break;
        }
    }
    out
}

async fn localize_source_images(
    assets_dir: &Path,
    explicit_images: &[(String, String)],
    source_html: &str,
) -> Vec<VideoAssetMeta> {
    let _ = std::fs::create_dir_all(assets_dir);
    let mut candidates: Vec<(String, String)> = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for (u, cap) in explicit_images {
        let clean = u.trim().to_string();
        if !clean.is_empty() && seen.insert(clean.clone()) {
            candidates.push((clean, cap.clone()));
        }
    }
    if !source_html.trim().is_empty() {
        for (u, cap) in extract_img_urls_from_html(source_html) {
            if seen.insert(u.clone()) {
                candidates.push((u, cap));
            }
        }
    }
    candidates.truncate(8);

    let client = crate::http_client::client();
    let mut results = Vec::new();

    for (url, caption) in candidates {
        if results.len() >= 6 {
            break;
        }
        let (bytes, ct) = if let Some(local_p) = url.strip_prefix("file://") {
            let decoded = urlencoding::decode(local_p)
                .map(|s| s.into_owned())
                .unwrap_or_else(|_| local_p.to_string());
            match std::fs::read(&decoded) {
                Ok(b) => (b, String::new()),
                Err(_) => continue,
            }
        } else {
            let req = client
                .get(&url)
                .timeout(Duration::from_secs(10))
                .header(
                    "User-Agent",
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
                );
            let Ok(resp) = req.send().await else {
                continue;
            };
            if !resp.status().is_success() {
                continue;
            }
            let ct = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let Ok(b) = resp.bytes().await else {
                continue;
            };
            (b.to_vec(), ct)
        };

        if bytes.len() < 4096 || bytes.len() > 14 * 1024 * 1024 {
            continue;
        }
        let (w, h) = probe_image_dimensions(&bytes).unwrap_or((1200, 800));
        if w < 160 || h < 120 {
            continue;
        }
        let idx = results.len() + 1;
        let ext = ext_from_content_type_or_url(&ct, &url);
        let file_name = format!("img_{idx}.{ext}");
        let dest = assets_dir.join(&file_name);
        if std::fs::write(&dest, &bytes).is_err() {
            continue;
        }
        let orientation = if w as f64 > h as f64 * 1.15 {
            "landscape"
        } else if h as f64 > w as f64 * 1.15 {
            "portrait"
        } else {
            "square"
        };
        results.push(VideoAssetMeta {
            id: format!("img_{idx}"),
            rel_path: format!("./assets/{file_name}"),
            width: w,
            height: h,
            orientation: orientation.to_string(),
            caption,
        });
    }
    results
}

fn prepare_local_font(work_dir: &Path) -> bool {
    let fonts_dir = work_dir.join("fonts");
    if std::fs::create_dir_all(&fonts_dir).is_err() {
        return false;
    }
    let dest = fonts_dir.join("wenkai.ttf");
    let bytes = font_assets::wenkai_ttf_bytes();
    if bytes.is_empty() {
        return false;
    }
    std::fs::write(&dest, bytes).is_ok()
}

async fn run_video_llm(
    state: &SipState,
    resolved: &settings::ResolvedProvider,
    job_id: &str,
    stage_name: &str,
    stage_label: &str,
    progress_range: (f64, f64),
    req_id: &str,
    system: &str,
    user: &str,
    max_tokens: u32,
    json_mode: bool,
    cancel: &Arc<AtomicBool>,
) -> Result<String> {
    if cancel.load(Ordering::Relaxed) {
        return Err(anyhow!("已取消视频生成"));
    }
    let is_cli = resolved.provider.protocol == "cli";
    // Streaming idle timeout: never kill a model that is actively streaming tokens.
    let first_token_timeout_secs: u64 = if is_cli { 180 } else { 150 };
    let idle_timeout_secs: u64 = if is_cli { 120 } else { 90 };
    let max_total_secs: u64 = 600;

    // Cap extreme reasoning efforts (xhigh/max/persistent) to medium for high-throughput script/HTML synthesis
    let mut effective_provider = resolved.provider.clone();
    if let Some(ref eff) = effective_provider.effort {
        if matches!(
            eff.trim().to_ascii_lowercase().as_str(),
            "xhigh" | "max" | "persistent"
        ) {
            effective_provider.effort = Some("medium".to_string());
        }
    }

    let msgs = [llm::Message {
        role: "user".to_string(),
        content: user.to_string(),
    }];
    let sink = state.stream_sink(Some(req_id));
    let subcast_ctx = Arc::clone(&state.subcast);
    let streams_ref = Arc::clone(&state.streams);
    let rid = req_id.to_string();
    let jid = job_id.to_string();
    let stg = stage_name.to_string();
    let lbl = stage_label.to_string();
    let cancel_watch = Arc::clone(cancel);
    let timed_out = Arc::new(AtomicBool::new(false));
    let timed_out_watch = Arc::clone(&timed_out);
    let expected_chars = ((max_tokens as f64) * 2.2).max(1200.0);

    let watchdog = tokio::spawn(async move {
        let started = Instant::now();
        let mut last_activity = Instant::now();
        let mut last_bytes: usize = 0;
        let mut last_reported_chars: usize = 0;
        while started.elapsed() < Duration::from_secs(max_total_secs) {
            if cancel_watch.load(Ordering::Relaxed) {
                subcast_ctx.cancel(&rid);
                return;
            }
            let (cur_bytes, cur_chars) = {
                let guard = streams_ref.lock();
                guard
                    .get(&rid)
                    .map(|s| (s.len(), s.chars().count()))
                    .unwrap_or((0, 0))
            };
            if cur_bytes > last_bytes {
                last_bytes = cur_bytes;
                last_activity = Instant::now();
                if cur_chars >= last_reported_chars + 120 || (last_reported_chars == 0 && cur_chars > 0) {
                    last_reported_chars = cur_chars;
                    let ratio = (cur_chars as f64 / expected_chars).clamp(0.0, 0.94);
                    let prog = progress_range.0 + (progress_range.1 - progress_range.0) * ratio;
                    let count_str = if cur_chars >= 1000 {
                        format!("{:.1}k 字", cur_chars as f64 / 1000.0)
                    } else {
                        format!("{cur_chars} 字")
                    };
                    update_job(&jid, &stg, &format!("{lbl}（已生成 {count_str}）…"), prog);
                }
            }
            let limit = if last_bytes == 0 {
                first_token_timeout_secs
            } else {
                idle_timeout_secs
            };
            if last_activity.elapsed() >= Duration::from_secs(limit) {
                timed_out_watch.store(true, Ordering::Relaxed);
                subcast_ctx.cancel(&rid);
                return;
            }
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
        timed_out_watch.store(true, Ordering::Relaxed);
        subcast_ctx.cancel(&rid);
    });

    let res = tokio::time::timeout(
        Duration::from_secs(max_total_secs + 10),
        ops::llm_chat(
            &state.subcast,
            req_id,
            &effective_provider,
            system,
            &msgs,
            Some(max_tokens),
            Some(json_mode),
            Some(false),
            &sink,
        ),
    )
    .await;
    watchdog.abort();
    state.streams.lock().remove(req_id);

    if cancel.load(Ordering::Relaxed) {
        return Err(anyhow!("已取消视频生成"));
    }
    if timed_out.load(Ordering::Relaxed) {
        return Err(anyhow!(
            "模型长时间无新输出（空闲超时），建议稍后重试或切换响应更快的模型"
        ));
    }
    match res {
        Ok(Ok(text)) => Ok(text),
        Ok(Err(e)) => Err(anyhow!("模型调用失败：{e}")),
        Err(_) => Err(anyhow!(
            "模型生成耗时超过上限（>{max_total_secs}s），建议切换更快的模型后重试"
        )),
    }
}

async fn synthesize_scene_audio(
    state: &SipState,
    work_dir: &Path,
    ffmpeg_bin: &Path,
    scenes: &mut [VideoScene],
    tts_engine_override: Option<&str>,
    tts_voice_override: Option<&str>,
    tts_rate_override: Option<f64>,
    cancel: &Arc<AtomicBool>,
) -> Result<(Option<PathBuf>, f64, Option<String>)> {
    let pause_sec = 0.22_f64;

    // Resolve all per-scene TTS requests up front, then synthesize up to 4 scenes in parallel.
    let mut pending: Vec<(usize, String, speech::TtsRequest)> = Vec::new();
    for (idx, scene) in scenes.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err(anyhow!("已取消视频生成"));
        }
        let spoken = if !scene.narration.trim().is_empty() {
            scene.narration.trim()
        } else if !scene.subtitle_primary.trim().is_empty() {
            scene.subtitle_primary.trim()
        } else {
            scene.headline.trim()
        };
        if spoken.is_empty() {
            continue;
        }
        let req = match settings::resolve_tts_request(
            &state.subcast,
            spoken,
            tts_engine_override,
            tts_voice_override,
            tts_rate_override,
            None,
        ) {
            Ok(r) => r,
            Err(e) => {
                return Ok((
                    None,
                    assign_silent_timings(scenes),
                    Some(format!("TTS 未就绪，已自动切为无声高密度排版模式：{e}")),
                ));
            }
        };
        pending.push((idx, spoken.to_string(), req));
    }

    if pending.is_empty() {
        return Ok((None, assign_silent_timings(scenes), None));
    }

    let sem = Arc::new(tokio::sync::Semaphore::new(4));
    let mut join_set = tokio::task::JoinSet::new();
    for (idx, spoken, req) in pending {
        let sem_c = Arc::clone(&sem);
        let cancel_c = Arc::clone(cancel);
        let data_dir = state.subcast.data.clone();
        join_set.spawn(async move {
            let _permit = sem_c
                .acquire_owned()
                .await
                .map_err(|_| (idx, anyhow!("TTS 并发信号量异常")))?;
            if cancel_c.load(Ordering::Relaxed) {
                return Err((idx, anyhow!("已取消视频生成")));
            }
            match speech::synthesize(&data_dir, req).await {
                Ok(tts_res) => {
                    let dur = if tts_res.seconds > 0.4 {
                        tts_res.seconds
                    } else {
                        (spoken.chars().count() as f64 / 4.2).max(2.2)
                    };
                    Ok((idx, PathBuf::from(tts_res.path), dur))
                }
                Err(e) => Err((idx, anyhow!("{e}"))),
            }
        });
    }

    let mut ordered: Vec<(usize, PathBuf, f64)> = Vec::new();
    while let Some(res) = join_set.join_next().await {
        if cancel.load(Ordering::Relaxed) {
            join_set.abort_all();
            return Err(anyhow!("已取消视频生成"));
        }
        match res {
            Ok(Ok((idx, path, dur))) => ordered.push((idx, path, dur)),
            Ok(Err((idx, e))) => {
                join_set.abort_all();
                let msg = if idx == 0 {
                    format!("配音合成失败，已降级为无声模式：{e}")
                } else {
                    format!("第 {} 镜配音失败，已切为无声模式：{e}", idx + 1)
                };
                return Ok((None, assign_silent_timings(scenes), Some(msg)));
            }
            Err(e) => {
                join_set.abort_all();
                return Ok((
                    None,
                    assign_silent_timings(scenes),
                    Some(format!("配音并发任务异常，已切为无声模式：{e}")),
                ));
            }
        }
    }
    ordered.sort_by_key(|x| x.0);
    let seg_files: Vec<(PathBuf, f64)> = ordered.into_iter().map(|(_, p, d)| (p, d)).collect();

    // Build filter_complex to normalize each segment to 44.1kHz stereo + dynamic breath gap and concat
    let audio_out = work_dir.join("narration.m4a");
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error"]);
    for (p, _) in &seg_files {
        cmd.arg("-i").arg(p);
    }
    let mut filter_parts = Vec::new();
    let mut concat_inputs = Vec::new();
    for (i, _) in seg_files.iter().enumerate() {
        let p_sec = scenes
            .get(i)
            .map(|s| resolve_scene_pause_sec(&s.pause_after))
            .unwrap_or(pause_sec);
        filter_parts.push(format!(
            "[{i}:a]aresample=44100,aformat=channel_layouts=stereo,apad=pad_dur={p_sec:.2}[a{i}]"
        ));
        concat_inputs.push(format!("[a{i}]"));
    }
    let filter_graph = format!(
        "{};{}concat=n={}:v=0:a=1[aout]",
        filter_parts.join(";"),
        concat_inputs.join(""),
        seg_files.len()
    );
    cmd.args([
        "-filter_complex",
        &filter_graph,
        "-map",
        "[aout]",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
    ])
    .arg(&audio_out);

    let out = cmd.output().context("FFmpeg 拼接配音轨失败")?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Ok((
            None,
            assign_silent_timings(scenes),
            Some(format!("配音轨拼接失败，已切为无声模式：{}", stderr.trim())),
        ));
    }

    let mut cursor = 0.0_f64;
    for (scene, (_, dur)) in scenes.iter_mut().zip(seg_files.iter()) {
        let p_sec = resolve_scene_pause_sec(&scene.pause_after);
        let seg_total = (*dur + p_sec).max(2.0);
        scene.start_sec = cursor;
        scene.end_sec = cursor + seg_total;
        cursor += seg_total;
    }
    // Tail hold so final frame settles cleanly
    let total = (cursor + 0.6).max(4.0);
    if let Some(last) = scenes.last_mut() {
        last.end_sec = total;
    }
    Ok((Some(audio_out), total, None))
}

fn assign_silent_timings(scenes: &mut [VideoScene]) -> f64 {
    let mut cursor = 0.0_f64;
    for scene in scenes.iter_mut() {
        let chars = scene.narration.chars().count().max(scene.subtitle_primary.chars().count());
        let computed = (chars as f64 / 4.4).clamp(3.2, 12.0);
        let dur = if scene.est_sec >= 2.5 && scene.est_sec <= 16.0 {
            (scene.est_sec * 0.6 + computed * 0.4).clamp(3.0, 14.0)
        } else {
            computed
        };
        scene.start_sec = cursor;
        scene.end_sec = cursor + dur;
        cursor += dur;
    }
    cursor.max(5.0)
}

#[cfg(target_os = "macos")]
struct PipeCallbackCtx {
    stdin: Option<ChildStdin>,
    cancel: Arc<AtomicBool>,
    job_id: String,
    write_failed: bool,
}

#[cfg(target_os = "macos")]
extern "C" fn video_frame_pipe_cb(
    frame_index: std::ffi::c_int,
    total_frames: std::ffi::c_int,
    rgba_bytes: *const u8,
    byte_len: usize,
    user_data: *mut std::ffi::c_void,
) -> std::ffi::c_int {
    if user_data.is_null() || rgba_bytes.is_null() {
        return 1;
    }
    let ctx = unsafe { &mut *(user_data as *mut PipeCallbackCtx) };
    if ctx.cancel.load(Ordering::Relaxed) {
        return 2;
    }
    let slice = unsafe { std::slice::from_raw_parts(rgba_bytes, byte_len) };
    if let Some(ref mut stdin) = ctx.stdin {
        if stdin.write_all(slice).is_err() {
            ctx.write_failed = true;
            return 1;
        }
    }
    if frame_index == 0 || frame_index % 6 == 0 || frame_index + 1 == total_frames {
        let ratio = (frame_index + 1) as f64 / (total_frames.max(1) as f64);
        let pct = (ratio * 100.0).round() as u32;
        update_job(
            &ctx.job_id,
            "rendering",
            &format!("离屏渲染与硬件编码中… {pct}%"),
            0.52 + ratio * 0.45,
        );
    }
    0
}

#[cfg(target_os = "macos")]
fn spawn_ffmpeg_encoder(
    ffmpeg_bin: &Path,
    width: u32,
    height: u32,
    fps: u32,
    audio_path: Option<&Path>,
    output_mp4: &Path,
    use_videotoolbox: bool,
) -> Result<Child> {
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.args([
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        &format!("{width}x{height}"),
        "-r",
        &fps.to_string(),
        "-i",
        "pipe:0",
    ]);
    if let Some(audio) = audio_path {
        cmd.arg("-i").arg(audio);
    }
    if use_videotoolbox {
        cmd.args([
            "-c:v",
            "h264_videotoolbox",
            "-b:v",
            "8000k",
            "-maxrate",
            "12000k",
            "-bufsize",
            "16000k",
            "-profile:v",
            "high",
            "-allow_sw",
            "1",
        ]);
    } else {
        cmd.args([
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "19",
            "-profile:v",
            "high",
        ]);
    }
    cmd.args([
        "-pix_fmt",
        "yuv420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-movflags",
        "+faststart",
    ]);
    if audio_path.is_some() {
        cmd.args(["-c:a", "aac", "-b:a", "160k", "-shortest"]);
    } else {
        cmd.arg("-an");
    }
    cmd.arg(output_mp4)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    cmd.spawn().context("启动 FFmpeg 编码器失败")
}

#[cfg(target_os = "macos")]
async fn render_stage_to_mp4(
    ffmpeg_bin: PathBuf,
    html_path: PathBuf,
    base_dir: PathBuf,
    poster_path: PathBuf,
    audio_path: Option<PathBuf>,
    output_mp4: PathBuf,
    width: u32,
    height: u32,
    fps: u32,
    duration_sec: f64,
    poster_time_sec: f64,
    job_id: String,
    cancel: Arc<AtomicBool>,
) -> Result<()> {
    use std::ffi::{CStr, CString};

    let _guard = RENDER_LOCK.lock().await;

    let try_encode = move |use_vt: bool| -> Result<()> {
        let mut child = spawn_ffmpeg_encoder(
            &ffmpeg_bin,
            width,
            height,
            fps,
            audio_path.as_deref(),
            &output_mp4,
            use_vt,
        )?;
        let stdin = child.stdin.take();
        let mut cb_ctx = PipeCallbackCtx {
            stdin,
            cancel: Arc::clone(&cancel),
            job_id: job_id.clone(),
            write_failed: false,
        };

        let html_c = CString::new(html_path.to_string_lossy().as_ref())?;
        let base_c = CString::new(base_dir.to_string_lossy().as_ref())?;
        let poster_c = CString::new(poster_path.to_string_lossy().as_ref())?;

        let render_err: Option<String> = unsafe {
            let ptr = sip_render_html_video_frames(
                html_c.as_ptr(),
                base_c.as_ptr(),
                width as std::ffi::c_int,
                height as std::ffi::c_int,
                fps as std::ffi::c_int,
                duration_sec,
                poster_time_sec,
                poster_c.as_ptr(),
                video_frame_pipe_cb,
                (&mut cb_ctx as *mut PipeCallbackCtx) as *mut std::ffi::c_void,
            );
            if ptr.is_null() {
                None
            } else {
                let msg = CStr::from_ptr(ptr).to_string_lossy().into_owned();
                sip_free_cstr(ptr);
                Some(msg)
            }
        };

        // Close stdin so FFmpeg flushes and finalizes the MP4 moov atom.
        drop(cb_ctx.stdin.take());
        let output = child.wait_with_output().context("等待 FFmpeg 结束失败")?;

        if let Some(msg) = render_err {
            return Err(anyhow!(msg));
        }
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(anyhow!("FFmpeg 封装失败：{}", stderr.trim()));
        }
        let meta = std::fs::metadata(&output_mp4)?;
        if meta.len() < 1024 {
            return Err(anyhow!("生成的 MP4 文件异常为空"));
        }
        Ok(())
    };

    tokio::task::spawn_blocking(move || match try_encode(true) {
        Ok(()) => Ok(()),
        Err(e) => {
            let msg = e.to_string();
            if msg.contains("取消") {
                return Err(e);
            }
            // If failure was a transient WebKit/snapshot glitch rather than FFmpeg VideoToolbox,
            // retry once with hardware encoding before falling back to software libx264.
            let is_render_glitch = msg.contains("帧渲染失败")
                || msg.contains("渲染超时")
                || msg.contains("内核进程");
            if is_render_glitch {
                std::thread::sleep(std::time::Duration::from_millis(450));
                if let Ok(()) = try_encode(true) {
                    return Ok(());
                }
            }
            try_encode(false)
        }
    })
    .await
    .map_err(|e| anyhow!("视频渲染线程中断：{e}"))?
}

#[cfg(not(target_os = "macos"))]
async fn render_stage_to_mp4(
    _ffmpeg_bin: PathBuf,
    _html_path: PathBuf,
    _base_dir: PathBuf,
    _poster_path: PathBuf,
    _audio_path: Option<PathBuf>,
    _output_mp4: PathBuf,
    _width: u32,
    _height: u32,
    _fps: u32,
    _duration_sec: f64,
    _poster_time_sec: f64,
    _job_id: String,
    _cancel: Arc<AtomicBool>,
) -> Result<()> {
    Err(anyhow!("当前平台暂不支持原生离屏视频渲染"))
}

pub fn start_video_job(state: &Arc<SipState>, payload: Value) -> Result<Value> {
    let ts = chrono::Utc::now().format("%Y%m%d-%H%M%S");
    let suffix = format!(
        "{:06x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.subsec_nanos() & 0xFFFFFF)
            .unwrap_or(1)
    );
    let job_id = format!("vid-{ts}-{suffix}");
    let cancel = Arc::new(AtomicBool::new(false));

    {
        let mut map = VIDEO_JOBS.lock().map_err(|_| anyhow!("任务状态锁异常"))?;
        // Prune old finished jobs (> 20)
        if map.len() > 24 {
            let mut old_keys: Vec<(String, i64)> = map
                .iter()
                .filter(|(_, v)| v.status != "running")
                .map(|(k, v)| (k.clone(), v.updated_at))
                .collect();
            old_keys.sort_by_key(|x| x.1);
            for (k, _) in old_keys.into_iter().take(12) {
                map.remove(&k);
            }
        }
        map.insert(
            job_id.clone(),
            VideoJobState {
                job_id: job_id.clone(),
                status: "running".to_string(),
                stage: "prepare".to_string(),
                message: "正在准备原文素材与原图…".to_string(),
                progress: 0.04,
                cancel: Arc::clone(&cancel),
                result: None,
                error: None,
                updated_at: chrono::Utc::now().timestamp(),
            },
        );
    }

    let state_bg = Arc::clone(state);
    let job_id_bg = job_id.clone();
    let cancel_bg = Arc::clone(&cancel);

    state.rt.spawn(async move {
        match run_video_pipeline(&state_bg, &job_id_bg, payload, Arc::clone(&cancel_bg)).await {
            Ok(res) => finish_job_ok(&job_id_bg, res),
            Err(e) => {
                let cancelled = cancel_bg.load(Ordering::Relaxed) || e.to_string().contains("取消");
                finish_job_err(&job_id_bg, format!("{e:#}"), cancelled);
            }
        }
    });

    Ok(json!({ "jobId": job_id }))
}

pub fn get_video_job_status(job_id: &str) -> Result<Value> {
    let map = VIDEO_JOBS.lock().map_err(|_| anyhow!("任务状态锁异常"))?;
    let job = map
        .get(job_id)
        .ok_or_else(|| anyhow!("未找到视频任务：{job_id}"))?;
    Ok(job.to_json())
}

pub fn cancel_video_job(state: &SipState, job_id: &str) -> Result<Value> {
    if let Ok(map) = VIDEO_JOBS.lock() {
        if let Some(j) = map.get(job_id) {
            j.cancel.store(true, Ordering::Relaxed);
        }
    }
    state.subcast.cancel(&format!("video-director:{job_id}"));
    state.subcast.cancel(&format!("video-stage:{job_id}"));
    Ok(json!({ "ok": true, "jobId": job_id }))
}

async fn run_video_pipeline(
    state: &SipState,
    job_id: &str,
    payload: Value,
    cancel: Arc<AtomicBool>,
) -> Result<VideoJobResult> {
    let started = Instant::now();
    let sub = settings::load_effective(&state.subcast).unwrap_or_else(|_| settings::defaults_json());

    let prompt = payload["prompt"].as_str().unwrap_or("").trim().to_string();
    let title = payload["title"].as_str().unwrap_or("").trim().to_string();
    let source_text = payload["sourceText"].as_str().unwrap_or("").trim().to_string();
    let source_html = payload["sourceHtml"].as_str().unwrap_or("").to_string();
    let content_kind = payload["contentKind"].as_str().unwrap_or("article");
    let aspect_ratio_raw = payload["aspectRatio"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| sub["videoAspectRatio"].as_str().filter(|s| !s.trim().is_empty()))
        .unwrap_or("9:16");
    let quality = payload["quality"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| sub["videoQuality"].as_str().filter(|s| !s.trim().is_empty()))
        .unwrap_or("720p");
    let (width, height, aspect_ratio) = map_video_dimensions(aspect_ratio_raw, quality);

    let fps = payload["fps"]
        .as_u64()
        .or_else(|| sub["videoFps"].as_u64())
        .unwrap_or(24)
        .clamp(15, 30) as u32;
    let raw_target_secs = payload["durationSec"]
        .as_u64()
        .or_else(|| sub["videoDurationSec"].as_u64())
        .unwrap_or(0);
    let target_secs = if raw_target_secs == 0 {
        0
    } else {
        raw_target_secs.clamp(20, 120) as u32
    };
    let enable_tts = payload["enableTts"]
        .as_bool()
        .or_else(|| sub["videoEnableTts"].as_bool())
        .unwrap_or(true);
    let show_subtitles = payload["showSubtitles"]
        .as_bool()
        .or_else(|| sub["videoShowSubtitles"].as_bool())
        .unwrap_or(true);
    let bilingual = payload["bilingualSubtitles"]
        .as_bool()
        .or_else(|| sub["videoBilingualSubtitles"].as_bool())
        .unwrap_or(true);
    let secondary_lang = payload["secondaryLang"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| sub["videoSecondaryLang"].as_str().filter(|s| !s.trim().is_empty()))
        .unwrap_or("English");
    let creative_hint = payload["creativeHint"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| sub["videoCreativeStyle"].as_str().filter(|s| !s.trim().is_empty()))
        .unwrap_or("auto");
    let enable_key_art = payload["enableKeyArt"]
        .as_bool()
        .or_else(|| sub["videoEnableKeyArt"].as_bool())
        .unwrap_or(true);
    let enable_vlm_critique = payload["enableVlmCritique"]
        .as_bool()
        .or_else(|| sub["videoEnableVlmCritique"].as_bool())
        .unwrap_or(true);
    let mode = payload["mode"].as_str().unwrap_or("create").trim().to_ascii_lowercase();
    let source_job_id = payload["sourceJobId"].as_str().unwrap_or("").trim().to_string();
    let refine_instruction = payload["refineInstruction"].as_str().unwrap_or("").trim().to_string();
    let provider_override = payload["providerId"].as_str().filter(|s| !s.trim().is_empty());
    let model_override = payload["model"].as_str().filter(|s| !s.trim().is_empty());
    let tts_voice_override = payload["ttsVoice"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| sub["videoTtsVoice"].as_str().filter(|s| !s.trim().is_empty()));

    let resolved = crate::media::resolve_scenario_provider(
        &state.subcast,
        "videoProvider",
        "videoModel",
        provider_override,
        model_override,
    )
    .map_err(|e| anyhow!("未找到可用的视频生成大模型，请先在「设置 → AI 模型」配置：{e}"))?;
    if !settings::provider_ready(&resolved) {
        return Err(anyhow!("当前视频生成模型尚未就绪，请检查 API Key 或本机 Agent CLI 配置"));
    }

    let root = generated_videos_root(state)?;
    let work_dir = root.join(job_id);
    std::fs::create_dir_all(&work_dir).context("创建视频工作目录失败")?;

    let has_wenkai = prepare_local_font(&work_dir);

    let mut warning: Option<String> = None;
    let is_reuse_mode = (mode == "restyle" || mode == "refine") && !source_job_id.is_empty();

    let (
        mut plan,
        assets,
        audio_path,
        total_duration,
        width,
        height,
        aspect_ratio,
        fps,
        show_subtitles,
        bilingual,
        ffmpeg_bin,
        prior_raw_html,
    ) = if is_reuse_mode {
        update_job(
            job_id,
            "ffmpeg",
            if mode == "refine" {
                "正在载入原视频舞台与音轨，准备精修…"
            } else {
                "正在复用原脚本与配音轨，准备换风格重绘…"
            },
            0.10,
        );
        let src_dir = root.join(&source_job_id);
        let plan_bytes = std::fs::read(src_dir.join("director_plan.json"))
            .context("未找到原视频导演脚本（旧版生成的视频暂不支持二次精修，请重新生成一次）")?;
        let loaded_plan: VideoDirectorPlan =
            serde_json::from_slice(&plan_bytes).context("解析原视频导演脚本失败")?;
        let loaded_assets: Vec<VideoAssetMeta> = std::fs::read(src_dir.join("assets.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let spec: PersistedVideoSpec = std::fs::read(src_dir.join("job_spec.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or(PersistedVideoSpec {
                aspect_ratio: aspect_ratio.to_string(),
                width,
                height,
                fps,
                total_duration: loaded_plan
                    .scenes
                    .last()
                    .map(|s| s.end_sec)
                    .unwrap_or(30.0),
                has_audio: false,
                audio_file_name: None,
                show_subtitles,
                bilingual,
                has_wenkai,
            });
        copy_dir_files(&src_dir.join("assets"), &work_dir.join("assets"));
        let reused_audio = spec.audio_file_name.as_deref().and_then(|fname| {
            let src_audio = src_dir.join(fname);
            if src_audio.is_file() {
                let dst_audio = work_dir.join(fname);
                if std::fs::copy(&src_audio, &dst_audio).is_ok() {
                    return Some(dst_audio);
                }
            }
            None
        });
        let prior_html = if mode == "refine" {
            std::fs::read_to_string(src_dir.join("raw_stage.html"))
                .or_else(|_| std::fs::read_to_string(src_dir.join("stage.html")))
                .ok()
        } else {
            None
        };
        let ffmpeg_bin = videoclip::ensure_ffmpeg(&state.subcast.data, &cancel, |got, total| {
            if let Some(t) = total.filter(|&t| t > 0) {
                let p = got as f64 / t as f64;
                update_job(job_id, "ffmpeg", "正在准备 FFmpeg…", 0.10 + p * 0.06);
            }
        })
        .await
        .context("无法准备 FFmpeg")?;
        let ratio_static: &'static str = match spec.aspect_ratio.as_str() {
            "3:4" => "3:4",
            "16:9" => "16:9",
            "1:1" => "1:1",
            _ => "9:16",
        };
        (
            loaded_plan,
            loaded_assets,
            reused_audio,
            spec.total_duration.max(4.0),
            spec.width,
            spec.height,
            ratio_static,
            spec.fps,
            spec.show_subtitles,
            spec.bilingual,
            ffmpeg_bin,
            prior_html,
        )
    } else {
        // 1. Localize source images
        let mut explicit_images: Vec<(String, String)> = Vec::new();
        if let Some(arr) = payload["images"].as_array() {
            for item in arr {
                if let Some(u) = item.as_str() {
                    explicit_images.push((u.to_string(), String::new()));
                } else if let Some(u) = item["url"].as_str() {
                    explicit_images.push((
                        u.to_string(),
                        item["caption"].as_str().unwrap_or("").to_string(),
                    ));
                }
            }
        }
        // 1 & 2. Run source image localization and FFmpeg readiness check in parallel
        update_job(job_id, "ffmpeg", "正在并行准备原文原图与渲染引擎…", 0.08);
        let assets_dir = work_dir.join("assets");
        let (mut assets, ffmpeg_res) = tokio::join!(
            localize_source_images(&assets_dir, &explicit_images, &source_html),
            videoclip::ensure_ffmpeg(&state.subcast.data, &cancel, |got, total| {
                if let Some(t) = total.filter(|&t| t > 0) {
                    let p = got as f64 / t as f64;
                    update_job(job_id, "ffmpeg", "首次使用，正在下载 FFmpeg…", 0.08 + p * 0.06);
                }
            })
        );
        if cancel.load(Ordering::Relaxed) {
            return Err(anyhow!("已取消视频生成"));
        }
        let ffmpeg_bin = ffmpeg_res.context("无法准备 FFmpeg")?;

        // 3. Pass 1: Creative Director Plan
        update_job(job_id, "director", "正在构思专属创意结构与分镜脚本…", 0.14);
        let recent_styles = load_style_history(&root);
        let (dir_system, dir_guidance) = build_director_prompts(
            content_kind,
            aspect_ratio,
            target_secs,
            bilingual,
            secondary_lang,
            creative_hint,
            &recent_styles,
            enable_key_art,
        );

        let clipped_source: String = source_text.chars().take(12_000).collect();
        let assets_summary = if assets.is_empty() {
            "无原图素材（请用丰富的 SVG 矢量图解、数据动效与高级杂志排版构建视觉；若启用主视觉插画可为封面镜写 visualPrompt）".to_string()
        } else {
            serde_json::to_string_pretty(&assets).unwrap_or_default()
        };

        let dir_user = format!(
            "{dir_guidance}\n\n【用户指令/学习焦点】\n{}\n\n【原文标题】\n{}\n\n【原文核心素材】\n{}\n\n【已本地化的原文图片清单】\n{}\n\n请直接输出纯 JSON 导演方案。",
            if prompt.is_empty() { "请将这份内容提炼为一条极具感染力与洞见的知识讲解短视频" } else { &prompt },
            if title.is_empty() { "知识精讲" } else { &title },
            if clipped_source.is_empty() { &prompt } else { &clipped_source },
            assets_summary
        );

        let dir_raw = run_video_llm(
            state,
            &resolved,
            job_id,
            "director",
            "正在构思视频分镜与解说脚本",
            (0.10, 0.27),
            &format!("video-director:{job_id}"),
            &dir_system,
            &dir_user,
            4096,
            true,
            &cancel,
        )
        .await?;

        let dir_val = extract_json_object(&dir_raw)
            .ok_or_else(|| anyhow!("导演分镜 JSON 解析失败，请重试"))?;
        let mut plan: VideoDirectorPlan =
            serde_json::from_value(dir_val).context("导演方案缺少必要字段")?;
        if plan.scenes.is_empty() {
            return Err(anyhow!("导演方案未生成有效分镜"));
        }
        if plan.title.trim().is_empty() {
            plan.title = if !title.is_empty() { title.clone() } else { "AI 知识讲解".to_string() };
        }

        // 4. Optional AI Key-Art generation + TTS voiceover + broadcast audio mastering
        if enable_key_art && !cancel.load(Ordering::Relaxed) {
            let has_visual_prompt = plan.scenes.iter().any(|s| !s.visual_prompt.trim().is_empty());
            if has_visual_prompt {
                update_job(job_id, "keyart", "正在生成核心镜原创主视觉插画…", 0.27);
                generate_key_art_assets(
                    state,
                    &mut plan,
                    &mut assets,
                    &assets_dir,
                    aspect_ratio,
                    job_id,
                    &cancel,
                )
                .await;
            }
        }

        let (audio_path, total_duration) = if enable_tts {
            update_job(job_id, "tts", "正在合成配音并校准时间轴与呼吸停顿…", 0.29);
            let (ap, dur, warn) = synthesize_scene_audio(
                state,
                &work_dir,
                &ffmpeg_bin,
                &mut plan.scenes,
                None,
                tts_voice_override,
                None,
                &cancel,
            )
            .await?;
            warning = warn;
            compute_scene_sub_beats(&mut plan.scenes);
            let mastered = if let Some(ref narration_file) = ap {
                update_job(job_id, "audio", "正在混音氛围配乐并执行 -14 LUFS 响度母带…", 0.34);
                match crate::video_audio::mix_narration_with_soundbed(
                    &ffmpeg_bin,
                    narration_file,
                    &plan,
                    dur,
                    &work_dir,
                    Some(&state.subcast.data),
                ) {
                    Ok(mixed) => Some(mixed),
                    Err(_) => ap,
                }
            } else {
                ap
            };
            (mastered, dur)
        } else {
            let dur = assign_silent_timings(&mut plan.scenes);
            compute_scene_sub_beats(&mut plan.scenes);
            (None, dur)
        };

        (
            plan,
            assets,
            audio_path,
            total_duration,
            width,
            height,
            aspect_ratio,
            fps,
            show_subtitles,
            bilingual,
            ffmpeg_bin,
            None,
        )
    };

    // 5. Pass 2: Generate / Restyle / Refine bespoke HTML/SVG interactive motion stage
    let is_portrait = height > width;
    let bottom_safe_px = if is_portrait {
        (height as f64 * (if bilingual { 0.21 } else { 0.16 })) as u32
    } else {
        (height as f64 * (if bilingual { 0.19 } else { 0.14 })) as u32
    };

    let (stage_system, stage_user, stage_label) = if mode == "refine" {
        if let Some(ref existing) = prior_raw_html {
            let instr = if refine_instruction.is_empty() {
                if prompt.is_empty() { "优化排版层次、放大核心字号并增强动效节奏".to_string() } else { prompt.clone() }
            } else {
                refine_instruction.clone()
            };
            update_job(job_id, "stage", "正在按你的精修指令微调视觉舞台…", 0.36);
            let (s, u) = build_stage_refine_prompts(
                existing,
                &instr,
                &plan,
                width,
                height,
                total_duration,
                bottom_safe_px,
            );
            (s, u, "正在按精修指令微调动态舞台代码".to_string())
        } else {
            update_job(
                job_id,
                "stage",
                &format!("正在设计「{}」专属动态视觉舞台…", plan.archetype),
                0.38,
            );
            let (s, u) = build_stage_prompts(
                &plan,
                &assets,
                width,
                height,
                total_duration,
                aspect_ratio,
                audio_path.is_some(),
                bilingual,
                has_wenkai,
            );
            (s, u, format!("正在编写「{}」动态舞台代码", plan.archetype))
        }
    } else if mode == "restyle" {
        if !creative_hint.is_empty() && creative_hint != "auto" {
            plan.archetype = format!("{} · 重绘", creative_hint);
        }
        update_job(job_id, "stage", "正在复用配音轨，换一套全新视觉风格重绘舞台…", 0.36);
        let (s, u) = build_stage_restyle_prompts(
            &plan,
            &assets,
            width,
            height,
            total_duration,
            aspect_ratio,
            audio_path.is_some(),
            bilingual,
            has_wenkai,
            creative_hint,
        );
        (s, u, "正在用全新视觉风格重绘舞台代码".to_string())
    } else {
        update_job(
            job_id,
            "stage",
            &format!("正在设计「{}」专属动态视觉舞台…", plan.archetype),
            0.38,
        );
        let (s, u) = build_stage_prompts(
            &plan,
            &assets,
            width,
            height,
            total_duration,
            aspect_ratio,
            audio_path.is_some(),
            bilingual,
            has_wenkai,
        );
        (s, u, format!("正在编写「{}」动态舞台代码", plan.archetype))
    };

    let stage_raw = match run_video_llm(
        state,
        &resolved,
        job_id,
        "stage",
        &stage_label,
        (0.38, 0.58),
        &format!("video-stage:{job_id}"),
        &stage_system,
        &stage_user,
        12000,
        false,
        &cancel,
    )
    .await
    {
        Ok(raw) => raw,
        Err(e) if !cancel.load(Ordering::Relaxed) => {
            let note = format!("定制舞台超时/中断，已自动切用内置高清动态模板完成渲染（{e}）");
            warning = Some(match warning {
                Some(prev) => format!("{prev}；{note}"),
                None => note,
            });
            String::new()
        }
        Err(e) => return Err(e),
    };

    let mut raw_html = extract_html_document(&stage_raw)
        .or(prior_raw_html)
        .unwrap_or_else(|| build_fallback_stage_html(&plan, &assets, width, height));
    let mut final_html = wrap_stage_html_with_runtime(
        &raw_html,
        &plan,
        width,
        height,
        total_duration,
        show_subtitles,
        bilingual,
        has_wenkai,
    );
    let stage_html_path = work_dir.join("stage.html");
    std::fs::write(&stage_html_path, final_html.as_bytes()).context("写入视频舞台 HTML 失败")?;

    // 5.5. Preflight WebKit DOM audit + 3x3 Contact Sheet VLM visual critique + self-healing pass
    if !stage_raw.is_empty() && !cancel.load(Ordering::Relaxed) {
        let sample_times: Vec<f64> = plan
            .scenes
            .iter()
            .map(|s| {
                if s.end_sec > s.start_sec + 0.3 {
                    s.start_sec + (s.end_sec - s.start_sec) * 0.52
                } else {
                    s.start_sec
                }
            })
            .collect();
        let contact_sheet_path = if enable_vlm_critique {
            Some(work_dir.join("contact_sheet.jpg"))
        } else {
            None
        };
        let mut issues = audit_stage_html(
            stage_html_path.clone(),
            work_dir.clone(),
            width,
            height,
            sample_times,
            bottom_safe_px,
            contact_sheet_path.clone(),
        )
        .await;

        if enable_vlm_critique && !cancel.load(Ordering::Relaxed) {
            if let Some(ref sheet) = contact_sheet_path {
                if sheet.is_file() {
                    update_job(job_id, "stage", "正在对分镜接触表进行 AI 视觉审美审稿…", 0.45);
                    let vlm_issues = critique_contact_sheet_with_vlm(
                        &resolved,
                        sheet,
                        &plan,
                        width,
                        height,
                        bottom_safe_px,
                    )
                    .await;
                    issues.extend(vlm_issues);
                }
            }
        }

        if !issues.is_empty() && !cancel.load(Ordering::Relaxed) {
            update_job(
                job_id,
                "stage",
                &format!("画面体检发现 {} 处瑕疵，正在自动热修补…", issues.len()),
                0.47,
            );
            let (rep_sys, rep_user) =
                build_stage_repair_prompts(&raw_html, &issues, width, height, bottom_safe_px);
            if let Ok(repaired_raw) = run_video_llm(
                state,
                &resolved,
                job_id,
                "stage",
                "正在自动热修补画面布局与视觉瑕疵",
                (0.47, 0.50),
                &format!("video-stage:{job_id}"),
                &rep_sys,
                &rep_user,
                12000,
                false,
                &cancel,
            )
            .await
            {
                if let Some(repaired_doc) = extract_html_document(&repaired_raw) {
                    raw_html = repaired_doc;
                    final_html = wrap_stage_html_with_runtime(
                        &raw_html,
                        &plan,
                        width,
                        height,
                        total_duration,
                        show_subtitles,
                        bilingual,
                        has_wenkai,
                    );
                    let _ = std::fs::write(&stage_html_path, final_html.as_bytes());
                }
            }
        }
    }

    // Persist artifacts so user can later invoke instant restyle or one-line refine
    let _ = std::fs::write(work_dir.join("raw_stage.html"), raw_html.as_bytes());
    if let Ok(plan_bytes) = serde_json::to_vec_pretty(&plan) {
        let _ = std::fs::write(work_dir.join("director_plan.json"), plan_bytes);
    }
    if let Ok(assets_bytes) = serde_json::to_vec_pretty(&assets) {
        let _ = std::fs::write(work_dir.join("assets.json"), assets_bytes);
    }
    let spec_out = PersistedVideoSpec {
        aspect_ratio: aspect_ratio.to_string(),
        width,
        height,
        fps,
        total_duration,
        has_audio: audio_path.is_some(),
        audio_file_name: audio_path
            .as_ref()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .map(String::from),
        show_subtitles,
        bilingual,
        has_wenkai,
    };
    if let Ok(spec_bytes) = serde_json::to_vec_pretty(&spec_out) {
        let _ = std::fs::write(work_dir.join("job_spec.json"), spec_bytes);
    }

    // 6. Offscreen WKWebView frame capture -> FFmpeg VideoToolbox hardware MP4
    update_job(job_id, "rendering", "正在启动原生离屏渲染与硬件编码…", 0.50);
    let mp4_path = work_dir.join("video.mp4");
    let poster_path = work_dir.join("poster.jpg");
    let poster_time_sec = compute_hero_poster_time_sec(&plan, total_duration);
    render_stage_to_mp4(
        ffmpeg_bin,
        stage_html_path.clone(),
        work_dir.clone(),
        poster_path.clone(),
        audio_path.clone(),
        mp4_path.clone(),
        width,
        height,
        fps,
        total_duration,
        poster_time_sec,
        job_id.to_string(),
        Arc::clone(&cancel),
    )
    .await?;

    // Record style diversity history so next video picks a fresh structure
    append_style_history(
        &root,
        VideoStyleRecord {
            id: job_id.to_string(),
            title: plan.title.clone(),
            archetype: plan.archetype.clone(),
            color_mood: plan.color_mood.clone(),
            layout_metaphor: plan.layout_metaphor.clone(),
            created_at: chrono::Utc::now().timestamp(),
        },
    );

    let mp4_str = mp4_path.to_string_lossy().into_owned();
    let poster_str = poster_path.to_string_lossy().into_owned();
    let result = VideoJobResult {
        id: job_id.to_string(),
        title: plan.title.clone(),
        archetype: plan.archetype.clone(),
        color_mood: plan.color_mood.clone(),
        layout_metaphor: plan.layout_metaphor.clone(),
        mp4_path: mp4_str.clone(),
        mp4_url: format!("file://{mp4_str}"),
        poster_path: poster_str.clone(),
        poster_url: format!("file://{poster_str}"),
        stage_html_path: stage_html_path.to_string_lossy().into_owned(),
        aspect_ratio: aspect_ratio.to_string(),
        width,
        height,
        fps,
        duration_sec: (total_duration * 10.0).round() / 10.0,
        has_audio: audio_path.is_some(),
        bilingual,
        provider: resolved.provider.id.clone(),
        model: resolved.provider.model.clone(),
        elapsed_ms: started.elapsed().as_millis() as u64,
        warning,
    };

    if let Ok(meta_bytes) = serde_json::to_vec_pretty(&result) {
        let _ = std::fs::write(work_dir.join("meta.json"), meta_bytes);
    }

    Ok(result)
}

pub fn export_video_to_downloads(payload: &Value) -> Result<Value> {
    let raw_path = payload["path"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("缺少视频文件路径"))?;
    let clean_src = raw_path.strip_prefix("file://").unwrap_or(raw_path);
    let src = Path::new(clean_src);
    if !src.is_file() {
        return Err(anyhow!("视频文件不存在：{clean_src}"));
    }
    let title = payload["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Sip-AI-Video");
    let safe_base: String = title
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => ' ',
            _ if c.is_control() => ' ',
            _ => c,
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(64)
        .collect();
    let base = if safe_base.is_empty() {
        "Sip-AI-Video".to_string()
    } else {
        safe_base
    };
    let downloads = dirs::download_dir()
        .or_else(|| dirs::home_dir().map(|h| h.join("Downloads")))
        .ok_or_else(|| anyhow!("找不到下载文件夹"))?;
    let mut dest = downloads.join(format!("{base}.mp4"));
    if dest.exists() {
        for n in 2..1000 {
            let cand = downloads.join(format!("{base} ({n}).mp4"));
            if !cand.exists() {
                dest = cand;
                break;
            }
        }
    }
    std::fs::copy(src, &dest).context("导出 MP4 到下载文件夹失败")?;
    Ok(json!({ "path": dest.to_string_lossy() }))
}

pub fn reveal_video_in_finder(payload: &Value) -> Result<Value> {
    let raw_path = payload["path"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("缺少视频文件路径"))?;
    let clean_src = raw_path.strip_prefix("file://").unwrap_or(raw_path);
    if !Path::new(clean_src).exists() {
        return Err(anyhow!("文件不存在：{clean_src}"));
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", clean_src])
            .spawn()
            .context("无法在 Finder 中打开文件")?;
    }
    Ok(json!({ "ok": true, "path": clean_src }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_video_dimensions_for_all_ratios() {
        assert_eq!(map_video_dimensions("9:16", "720p"), (720, 1280, "9:16"));
        assert_eq!(map_video_dimensions("9:16", "1080p"), (1080, 1920, "9:16"));
        assert_eq!(map_video_dimensions("3:4", "720p"), (720, 960, "3:4"));
        assert_eq!(map_video_dimensions("16:9", "720p"), (1280, 720, "16:9"));
        assert_eq!(map_video_dimensions("1:1", "720p"), (960, 960, "1:1"));
    }

    #[test]
    fn extracts_images_and_filters_trackers() {
        let html = r#"<p><img src="https://example.com/a.jpg" alt="chart"><img src="https://example.com/favicon.svg"><img data-src="https://example.com/b.png" alt="diagram"></p>"#;
        let imgs = extract_img_urls_from_html(html);
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0].0, "https://example.com/a.jpg");
        assert_eq!(imgs[0].1, "chart");
        assert_eq!(imgs[1].0, "https://example.com/b.png");
    }
}
