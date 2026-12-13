/**
 * [INPUT]: depends on state::SipState, book_db, kindle_sync::expand_tilde, serde, serde_json
 * [OUTPUT]: exports attach_book_audio, detach_book_audio, get_book_audio_state, and SRT/VTT/LRC cue parser
 * [POS]: Read-Along local audiobook attachment and subtitle/transcript timestamp alignment backend for Sip BookReaderWorkspace
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
use crate::kindle_sync::expand_tilde;
use crate::state::SipState;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadAlongCue {
    pub start_sec: f64,
    pub end_sec: f64,
    pub text: String,
}

pub fn supported_audio_ext(ext: &str) -> Option<&'static str> {
    match ext.trim().trim_start_matches('.').to_ascii_lowercase().as_str() {
        "mp3" => Some("audio/mpeg"),
        "m4a" | "m4b" | "mp4" => Some("audio/mp4"),
        "wav" => Some("audio/wav"),
        "ogg" | "opus" => Some("audio/ogg"),
        "flac" => Some("audio/flac"),
        "aac" => Some("audio/aac"),
        _ => None,
    }
}

fn parse_hms_timestamp(raw: &str) -> Option<f64> {
    let clean = raw.trim().replace(',', ".");
    let parts: Vec<&str> = clean.split(':').collect();
    match parts.len() {
        3 => {
            let h = parts[0].parse::<f64>().ok()?;
            let m = parts[1].parse::<f64>().ok()?;
            let s = parts[2].parse::<f64>().ok()?;
            Some(h * 3600.0 + m * 60.0 + s)
        }
        2 => {
            let m = parts[0].parse::<f64>().ok()?;
            let s = parts[1].parse::<f64>().ok()?;
            Some(m * 60.0 + s)
        }
        _ => None,
    }
}

/// Parses `.srt` or `.vtt` subtitle cues into timestamped ReadAlongCue entries.
pub fn parse_srt_vtt_cues(raw: &str) -> Vec<ReadAlongCue> {
    let cleaned = raw.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut cues = Vec::new();
    for block in cleaned.split("\n\n") {
        let lines: Vec<&str> = block.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        let Some(time_idx) = lines.iter().position(|l| l.contains("-->")) else {
            continue;
        };
        let time_line = lines[time_idx];
        let Some((s_raw, e_raw)) = time_line.split_once("-->") else {
            continue;
        };
        let Some(start_sec) = parse_hms_timestamp(s_raw.split_whitespace().next().unwrap_or("")) else {
            continue;
        };
        let Some(end_sec) = parse_hms_timestamp(e_raw.split_whitespace().next().unwrap_or("")) else {
            continue;
        };
        let text = lines[time_idx + 1..].join(" ").trim().to_string();
        if !text.is_empty() {
            cues.push(ReadAlongCue {
                start_sec,
                end_sec: end_sec.max(start_sec + 0.5),
                text,
            });
        }
    }
    cues
}

/// Parses `.lrc` lyrics/transcript timestamps into ReadAlongCue entries.
pub fn parse_lrc_cues(raw: &str) -> Vec<ReadAlongCue> {
    let mut pairs: Vec<(f64, String)> = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('[') {
            continue;
        }
        let Some(close) = trimmed.find(']') else {
            continue;
        };
        let ts = &trimmed[1..close];
        let text = trimmed[close + 1..].trim();
        if text.is_empty() {
            continue;
        }
        if let Some(sec) = parse_hms_timestamp(ts) {
            pairs.push((sec, text.to_string()));
        }
    }
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = Vec::with_capacity(pairs.len());
    for i in 0..pairs.len() {
        let start = pairs[i].0;
        let end = pairs
            .get(i + 1)
            .map(|p| p.0)
            .unwrap_or(start + 4.0)
            .max(start + 0.5);
        out.push(ReadAlongCue {
            start_sec: start,
            end_sec: end,
            text: pairs[i].1.clone(),
        });
    }
    out
}

fn find_companion_cues(audio_path: &Path) -> (Vec<ReadAlongCue>, Option<String>) {
    for ext in ["srt", "vtt", "lrc"] {
        let cand = audio_path.with_extension(ext);
        if cand.is_file() {
            if let Ok(raw) = std::fs::read_to_string(&cand) {
                let cues = if ext == "lrc" {
                    parse_lrc_cues(&raw)
                } else {
                    parse_srt_vtt_cues(&raw)
                };
                if !cues.is_empty() {
                    return (
                        cues,
                        cand.file_name().and_then(|s| s.to_str()).map(String::from),
                    );
                }
            }
        }
    }
    (Vec::new(), None)
}

pub fn attach_book_audio(state: &SipState, book_id: &str, audio_path_raw: &str) -> Result<Value> {
    let clean = audio_path_raw
        .trim()
        .trim_matches('"')
        .trim_matches('\'');
    if clean.is_empty() {
        return Err(anyhow!("请选择或输入本地有声书音频文件路径"));
    }
    let path = expand_tilde(clean);
    if !path.is_file() {
        return Err(anyhow!("找不到音频文件：{}", path.to_string_lossy()));
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    if supported_audio_ext(ext).is_none() {
        return Err(anyhow!(
            "暂不支持该音频格式（.{ext}），支持 mp3 / m4b / m4a / wav / ogg / opus / flac"
        ));
    }
    let canonical = path.canonicalize().unwrap_or(path);
    state
        .book_db
        .lock()
        .update_book_audio_path(book_id, &canonical.to_string_lossy())?;
    get_book_audio_state(state, book_id)
}

pub fn detach_book_audio(state: &SipState, book_id: &str) -> Result<Value> {
    state.book_db.lock().update_book_audio_path(book_id, "")?;
    Ok(json!({
        "ok": true,
        "attached": false,
        "audioPath": "",
        "audioUrl": "",
        "fileName": "",
        "cues": [],
    }))
}

pub fn get_book_audio_state(state: &SipState, book_id: &str) -> Result<Value> {
    let book = state
        .book_db
        .lock()
        .get_book(book_id)?
        .ok_or_else(|| anyhow!("书籍不存在"))?;
    let raw = book.audio_path.trim();
    if raw.is_empty() {
        return Ok(json!({
            "ok": true,
            "attached": false,
            "audioPath": "",
            "audioUrl": "",
            "fileName": "",
            "cueFile": null,
            "cues": [],
        }));
    }
    let p = PathBuf::from(raw);
    if !p.is_file() {
        return Ok(json!({
            "ok": true,
            "attached": false,
            "missing": true,
            "audioPath": raw,
            "audioUrl": "",
            "fileName": p.file_name().and_then(|s| s.to_str()).unwrap_or(""),
            "cueFile": null,
            "cues": [],
        }));
    }
    let (cues, cue_file) = find_companion_cues(&p);
    let file_name = p
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("audiobook")
        .to_string();
    Ok(json!({
        "ok": true,
        "attached": true,
        "audioPath": raw,
        "audioUrl": state.book_server.audio_url(book_id),
        "fileName": file_name,
        "cueFile": cue_file,
        "cues": cues,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_srt_and_lrc_cues() {
        let srt = "1\n00:00:01,500 --> 00:00:04,200\n第一章 绪论\n\n2\n00:00:04,500 --> 00:00:08,000\n欢迎来到细品视听同步。\n";
        let cues = parse_srt_vtt_cues(srt);
        assert_eq!(cues.len(), 2);
        assert!((cues[0].start_sec - 1.5).abs() < 1e-6);
        assert_eq!(cues[1].text, "欢迎来到细品视听同步。");

        let lrc = "[00:02.50]First line\n[00:06.00]Second line\n";
        let lc = parse_lrc_cues(lrc);
        assert_eq!(lc.len(), 2);
        assert!((lc[0].start_sec - 2.5).abs() < 1e-6);
        assert!((lc[0].end_sec - 6.0).abs() < 1e-6);
    }
}
