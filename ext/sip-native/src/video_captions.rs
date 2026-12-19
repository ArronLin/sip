/**
 * [INPUT]: video_prompt 提供分镜时序和停顿长度。
 * [OUTPUT]: caption_phrases 切分旁白。stage_cues 生成自由舞台字幕时间窗。
 * [POS]: 原生与自由模式共用断句规则。句内进度按字数估算。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::video_prompt::{VideoDirectorPlan, resolve_scene_pause_sec};
use serde_json::{Value, json};

pub(crate) fn caption_phrases(text: &str) -> Vec<Value> {
    let chars: Vec<_> = text.chars().collect();
    let mut parts = vec![];
    let mut start = 0;
    while start < chars.len() {
        let rest = &chars[start..];
        let mut width = 0;
        let mut best = None;
        let mut end = rest.len();
        for (idx, &ch) in rest.iter().enumerate() {
            width += if ch.is_ascii() { 1 } else { 2 };
            let sentence = "。！？!?；;".contains(ch)
                || (ch == '.' && rest.get(idx + 1).is_none_or(|c| c.is_whitespace()));
            let phrase = "、，,：:—".contains(ch);
            if (sentence || phrase || ch.is_whitespace()) && width >= 8 {
                let score = (width as i32 - 27).abs()
                    + if sentence {
                        -22
                    } else if phrase {
                        -15
                    } else {
                        0
                    };
                if best.is_none_or(|(old, _)| score < old) {
                    best = Some((score, idx + 1));
                }
                if sentence && width >= 12 && rest.len() >= idx + 5 {
                    end = idx + 1;
                    break;
                }
            }
            // 允许完整地名、日期跨过理想行长。双行由 CoreText 在词边界重排。
            if width >= 41 && rest.len() > idx + 4 {
                end = best.map(|(_, pos)| pos).unwrap_or_else(|| {
                    let boundary = &rest[..idx + 1];
                    boundary
                        .iter()
                        .rposition(|ch| "的了与和而にがはを".contains(*ch))
                        .filter(|&k| k > idx / 2)
                        .map(|k| k + 1)
                        .unwrap_or(idx + 1)
                });
                while end < rest.len()
                    && rest[end - 1].is_ascii_alphanumeric()
                    && rest[end].is_ascii_alphanumeric()
                {
                    end += 1;
                }
                break;
            }
        }
        while end < rest.len() && "。！？，；、,.!?…’”」".contains(rest[end]) {
            end += 1;
        }
        let phrase: String = rest[..end].iter().collect();
        let clean = phrase
            .trim()
            .trim_end_matches(['，', '。', ',', '；', '、', '：', '—']);
        if !clean.is_empty() {
            parts.push(json!({"at":start as f64/chars.len() as f64,"text":clean}));
        }
        start += end;
    }
    parts
}

pub(crate) fn stage_cues(plan: &VideoDirectorPlan, voiced: bool, bilingual: bool) -> String {
    let cues: Vec<_> = plan
        .scenes
        .iter()
        .enumerate()
        .map(|(i, scene)| {
            let text = [&scene.narration, &scene.subtitle_primary, &scene.headline]
                .into_iter()
                .find(|t| !t.trim().is_empty())
                .map_or("", |t| t.as_str());
            let tail = if i + 1 == plan.scenes.len() { 0.6 } else { 0. };
            let pause = if voiced {
                resolve_scene_pause_sec(&scene.pause_after) + tail
            } else {
                0.
            };
            let parts = caption_phrases(text);
            let translation = if bilingual {
                caption_phrases(&scene.subtitle_secondary)
            } else {
                vec![]
            };
            json!({"startSec":scene.start_sec,"endSec":scene.end_sec,
          "speech":(scene.end_sec-scene.start_sec-pause).max(0.1),
          "parts":parts,"translation":translation})
        })
        .collect();
    Value::Array(cues).to_string().replace('<', r"\u003c")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn timeline_excludes_pause_and_tail_only_with_audio() {
        let mut plan = VideoDirectorPlan::default();
        plan.scenes.push(crate::video_prompt::VideoScene {
            narration: "原话</script>".into(),
            subtitle_primary: "摘要".into(),
            subtitle_secondary: "Translation".into(),
            end_sec: 5.,
            ..Default::default()
        });
        let raw = stage_cues(&plan, true, false);
        assert!(
            !raw.contains("</script>") && !raw.contains("摘要") && !raw.contains("Translation")
        );
        let cues: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(cues[0]["parts"][0]["text"], "原话</script>");
        assert!((cues[0]["speech"].as_f64().unwrap() - 4.16).abs() < 1e-6);
        plan.scenes[0].narration.clear();
        let silent: Value = serde_json::from_str(&stage_cues(&plan, false, true)).unwrap();
        assert_eq!(silent[0]["speech"], 5.);
        assert_eq!(silent[0]["parts"][0]["text"], "摘要");
        assert_eq!(silent[0]["translation"][0]["text"], "Translation");
    }
    #[test]
    fn caption_segments_preserve_speech_order() {
        let original = "一个问题，能不能把读完一本书的时间，缩短到十分钟？这个结论有前提。";
        let parts = caption_phrases(original);
        assert!(parts.len() > 1);
        assert!(
            parts
                .windows(2)
                .all(|pair| pair[0]["at"].as_f64() < pair[1]["at"].as_f64())
        );
        assert_eq!(parts[0]["at"], 0.0);
        assert!(
            parts
                .iter()
                .all(|p| p["text"].as_str().unwrap().chars().count() <= 22)
        );
    }
    #[test]
    fn captions_keep_latin_words_and_japanese_punctuation() {
        let zh = caption_phrases(
            "别混：勇气号2005年在古谢夫陨石坑也拍过日落，那是另一台车、另一个地点。",
        );
        assert!(
            zh.iter()
                .any(|p| p["text"].as_str().unwrap().contains("古谢夫陨石坑"))
        );
        let text = "A supermassive black hole distorts the incoming light.";
        let rebuilt = caption_phrases(text)
            .iter()
            .map(|p| p["text"].as_str().unwrap())
            .collect::<Vec<_>>()
            .join(" ");
        assert_eq!(rebuilt, text);
        assert!(
            caption_phrases("ブラックホールの周りを光が進むとき、いったい何が起こるのでしょうか。")
                .iter()
                .all(|p| !p["text"].as_str().unwrap().starts_with(['、', '。']))
        );
    }
}
