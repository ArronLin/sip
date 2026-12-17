/**
 * [INPUT]: depends on crate::video_stage_runtime, serde, serde_json
 * [OUTPUT]: exports VideoSubBeat, VideoScene, VideoDirectorPlan, VideoAssetMeta, VideoStyleRecord, compute_hero_poster_time_sec, resolve_scene_pause_sec, compute_scene_sub_beats, build_director_prompts, build_stage_prompts, build_stage_repair_prompts, build_stage_restyle_prompts, build_stage_refine_prompts, build_vlm_critique_prompt, extract_json_object, extract_html_document, and re-exports wrap_stage_html_with_runtime & build_fallback_stage_html
 * [POS]: Astra 6.3 + HyperFrames creative director prompt engineering, 6 curated editorial palettes, narrative archetype diversity, and self-healing repair prompts for ext/sip-native/src/video_gen.rs
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
pub use crate::video_stage_runtime::{
    build_fallback_stage_html, wrap_stage_html_with_runtime,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoAssetMeta {
    pub id: String,
    pub rel_path: String,
    pub width: u32,
    pub height: u32,
    pub orientation: String,
    pub caption: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSubBeat {
    #[serde(default)]
    pub phrase: String,
    #[serde(default)]
    pub cue: String,
    #[serde(default)]
    pub at_sec: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoScene {
    pub id: String,
    #[serde(default)]
    pub headline: String,
    #[serde(default)]
    pub narration: String,
    #[serde(default)]
    pub subtitle_primary: String,
    #[serde(default)]
    pub subtitle_secondary: String,
    #[serde(default)]
    pub visual_beat: String,
    #[serde(default)]
    pub image_refs: Vec<String>,
    #[serde(default)]
    pub transition_to_next: String,
    #[serde(default)]
    pub sfx_cue: String,
    #[serde(default)]
    pub pause_after: String,
    #[serde(default)]
    pub visual_prompt: String,
    #[serde(default)]
    pub beats: Vec<VideoSubBeat>,
    #[serde(default)]
    pub quote_excerpt: String,
    #[serde(default)]
    pub highlight_phrase: String,
    #[serde(default = "default_est_sec")]
    pub est_sec: f64,
    #[serde(default)]
    pub start_sec: f64,
    #[serde(default)]
    pub end_sec: f64,
}

fn default_est_sec() -> f64 {
    6.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoDirectorPlan {
    pub title: String,
    #[serde(default)]
    pub archetype: String,
    #[serde(default)]
    pub palette_preset: String,
    #[serde(default)]
    pub color_mood: String,
    #[serde(default)]
    pub layout_metaphor: String,
    #[serde(default)]
    pub visual_direction: String,
    #[serde(default)]
    pub hero_scene_id: String,
    #[serde(default)]
    pub audio_mood: String,
    pub scenes: Vec<VideoScene>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStyleRecord {
    pub id: String,
    pub title: String,
    pub archetype: String,
    pub color_mood: String,
    pub layout_metaphor: String,
    pub created_at: i64,
}

/// Computes the exact timestamp (in seconds) for the Hero Frame poster capture.
pub fn compute_hero_poster_time_sec(plan: &VideoDirectorPlan, total_duration: f64) -> f64 {
    let target_id = plan.hero_scene_id.trim();
    let chosen = if !target_id.is_empty() {
        plan.scenes
            .iter()
            .find(|s| s.id.trim().eq_ignore_ascii_case(target_id))
    } else {
        None
    }
    .or_else(|| plan.scenes.get(1))
    .or_else(|| plan.scenes.first());

    let raw = match chosen {
        Some(s) if s.end_sec > s.start_sec + 0.4 => {
            s.start_sec + (s.end_sec - s.start_sec) * 0.55
        }
        _ => total_duration * 0.22,
    };
    raw.clamp(0.4, (total_duration - 0.25).max(0.4))
}

/// Resolves natural breath pause duration after a scene based on director's pacing cue.
pub fn resolve_scene_pause_sec(pause_after: &str) -> f64 {
    match pause_after.trim().to_ascii_lowercase().as_str() {
        "tight" | "fast" | "quick" => 0.12,
        "dramatic" | "beat" | "long" | "hold" => 0.48,
        _ => 0.24,
    }
}

/// Estimates exact intra-scene sub-beat timestamps (`at_sec`) aligned to the spoken narration window.
pub fn compute_scene_sub_beats(scenes: &mut [VideoScene]) {
    for scene in scenes.iter_mut() {
        if scene.beats.is_empty() {
            continue;
        }
        let pause = resolve_scene_pause_sec(&scene.pause_after);
        let speech_dur = (scene.end_sec - scene.start_sec - pause).max(0.8);
        let clean_narration: String = scene
            .narration
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        let total_chars = clean_narration.chars().count().max(1);
        let beat_count = scene.beats.len();

        for (i, beat) in scene.beats.iter_mut().enumerate() {
            let clean_phrase: String = beat
                .phrase
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect();
            let ratio = if !clean_phrase.is_empty() {
                if let Some(byte_pos) = clean_narration.find(&clean_phrase) {
                    let char_idx = clean_narration[..byte_pos].chars().count();
                    (char_idx as f64 / total_chars as f64).clamp(0.06, 0.90)
                } else {
                    ((i as f64 + 0.5) / beat_count as f64).clamp(0.18, 0.84)
                }
            } else {
                ((i as f64 + 0.5) / beat_count as f64).clamp(0.18, 0.84)
            };
            let raw_t = scene.start_sec + speech_dur * ratio;
            beat.at_sec = (raw_t * 100.0).round() / 100.0;
        }
    }
}

fn describe_duration_pacing(target_secs: u32) -> (String, String, f64) {
    if target_secs == 0 {
        return (
            "不限定固定时长，由你根据原文的信息密度与故事弧线自由决定最舒服的片长与分镜数（精炼内容自然 25–45 秒、深度长文自然 60–110 秒，通常 4–10 个分镜；讲透核心洞见即自然收尾，绝不为凑时长注水，也不为压缩砍掉精彩细节）".to_string(),
            "自然口语解说词（按这一镜需要讲清的事实/案例自由控制长度，不必拘泥字数，与 estSec 匹配）".to_string(),
            7.5,
        );
    }

    let (scene_min, scene_max) = match target_secs {
        0..=35 => (4u32, 5u32),
        36..=55 => (5, 7),
        56..=85 => (7, 9),
        _ => (8, 11),
    };
    let avg_scenes = (scene_min + scene_max) as f64 / 2.0;
    let avg_sec = (target_secs as f64 / avg_scenes).clamp(5.0, 11.5);
    let total_min_chars = ((target_secs as f64) * 3.8).round() as u32;
    let total_max_chars = ((target_secs as f64) * 4.7).round() as u32;
    let per_min_chars = ((total_min_chars as f64) / (scene_max as f64)).round().max(18.0) as u32;
    let per_max_chars = ((total_max_chars as f64) / (scene_min as f64)).round().max(32.0) as u32;
    let depth_note = if target_secs >= 65 {
        "这是深度拆解档位：请充分展开原文的因果机制、关键数据、具体案例与反直觉细节，不要草草几句带过"
    } else if target_secs <= 35 {
        "这是快节奏速览档位：请直击最锋利的一个核心洞见，删繁就简、干脆利落"
    } else {
        "这是精讲档位：兼顾节奏紧凑与逻辑完整，讲清“是什么—为什么—意味着什么”"
    };

    let task_desc = format!(
        "约 {target_secs} 秒的短视频（参考 {scene_min}–{scene_max} 个分镜，全片旁白参考总字数约 {total_min_chars}–{total_max_chars} 字；{depth_note}。注：时长按配音自然展开，若原文素材本身很精炼，讲透即可收尾，不必强行注水）"
    );
    let narration_hint = format!(
        "口语解说词（本档位每镜参考约 {per_min_chars}–{per_max_chars} 字，匹配 estSec 时长）"
    );
    let sample_est = (avg_sec * 10.0).round() / 10.0;
    (task_desc, narration_hint, sample_est)
}

pub fn build_director_prompts(
    content_kind: &str,
    aspect_ratio: &str,
    target_secs: u32,
    bilingual: bool,
    secondary_lang: &str,
    creative_hint: &str,
    recent_styles: &[VideoStyleRecord],
    allow_key_art: bool,
) -> (String, String) {
    let (duration_task_desc, narration_hint, sample_est_sec) = describe_duration_pacing(target_secs);
    let key_art_rule = if allow_key_art {
        "5. 原创主视觉插画（可选，最多 1–2 镜，优先封面镜 `heroSceneId`）：当原文缺配图或需要强烈视觉隐喻时，可在 `visualPrompt` 写一句精准英文插画提示词（明确艺术风格、构图主体与配色氛围，禁止画面里出现文字）；其余镜留空 `\"\"`。"
    } else {
        "5. `visualPrompt` 全部留空 `\"\"`。"
    };

    let avoid_block = if recent_styles.is_empty() {
        String::from("暂无历史记录，请大胆创造一个眼前一亮的视觉隐喻与叙事节奏。")
    } else {
        let lines: Vec<String> = recent_styles
            .iter()
            .take(5)
            .map(|r| {
                format!(
                    "- 《{}》：叙事={} | 色调={} | 视觉隐喻={}",
                    r.title, r.archetype, r.color_mood, r.layout_metaphor
                )
            })
            .collect();
        format!(
            "最近已用过的创意结构（本次必须刻意避开相同的叙事原型、色板情绪和构图隐喻，给出耳目一新的设计）：\n{}",
            lines.join("\n")
        )
    };

    let hint_block = if creative_hint.trim().is_empty() || creative_hint.trim() == "auto" {
        String::from("用户未限定风格：请你根据内容本身的特质，自由选择最打动人的叙事结构和视觉语言。")
    } else {
        format!("用户本次特别期待的创意方向：{}", creative_hint.trim())
    };

    let bilingual_rule = if bilingual {
        format!(
            "subtitlePrimary 为简练有力的中文单句字幕（每句 <= 22 字），subtitleSecondary 为地道自然的 {} 翻译字幕。",
            if secondary_lang.trim().is_empty() { "English" } else { secondary_lang.trim() }
        )
    } else {
        "subtitlePrimary 为简练有力的中文单句字幕（每句 <= 22 字），subtitleSecondary 留空字符串 \"\"。".to_string()
    };

    let system = format!(
        r#"你是世界一流的知识短视频总导演与视觉艺术家（兼具 Kurzgesagt 的叙事魔力、Yukai Du 的插画审美、Ordinary Folk 的丝滑动效与 Vox 纪录片的锐利证据感）。

【你的核心创作任务】
把这篇内容变成一条让人看完忍不住想转发的{duration_task_desc}。具体怎么画、用什么色调、什么隐喻、什么镜头语言，**完全交给你根据题材自由发挥，做到你能力允许的最高艺术水准**：
- **前 3 秒黄金钩子（铁律）**：第 1 镜禁止“今天我们来聊聊/本文将介绍/大家好”这类水词，必须直接抛出一个反直觉冲突、具象悬念问题或震撼对比数字抓住注意力；最后一镜回扣开场意象（Callback），让观众亲眼看到洞见如何改变了原本的认知。
- 每一镜的视觉道具必须长在原文的真实事实、数字、金句或原图上，绝不敷衍成千篇一律的“要点123”PPT。
- 选出全片最精彩、最能当封面的一镜填入 `heroSceneId`。
- **节奏与呼吸感**：用 `pauseAfter` 控制句间气口（`tight` 0.12s 快切、`normal` 0.24s 自然呼吸、`dramatic` 0.48s 悬念/反转前黄金停顿）；用 `beats` 标出每镜 1–2 个必须声画精准卡点的关键词（如关键数字、转折词）和触发动效意图（如 `counter-pop` / `highlight` / `flip` / `zoom`）。
- 声音克制：绝大多数分镜切换靠旁白呼吸自然过渡即可，`sfxCue` 默认留空 `""`；整片仅在真正的高潮或大反转处最多点缀 1–2 次（可选 `impact` / `highlight` / `chime` / `whoosh` / `pop`）。

【唯一硬性契约（JSON 结构）】
1. 若引用原文配图，请在 `imageRefs` 填入清单中的真实 id（如 `["img_1"]`），严禁编造。
2. `narration` 须像聪明朋友聊天一样口语化、有呼吸感；{bilingual_rule}
3. `palettePreset` 建议从 `warm-editorial` / `deep-indigo` / `swiss-kinetic` / `noir-cinema` / `ink-jade` / `precision-tech` 中选最贴合的一套，或自定义。
4. 仅输出纯 JSON 对象：
{key_art_rule}
{{
  "title": "吸睛但不标题党的视频标题（<=18字）",
  "archetype": "本次独创的叙事风格名称",
  "palettePreset": "warm-editorial | deep-indigo | swiss-kinetic | noir-cinema | ink-jade | precision-tech",
  "colorMood": "你为本题材量身定制的色板与情绪氛围（不限风格，大胆审美）",
  "layoutMetaphor": "你构思的独特视觉世界与镜头隐喻",
  "visualDirection": "写给前端视觉工程师的艺术指导：构图纵深、画风质感、动效气质（60-140字）",
  "heroSceneId": "最精彩、最适合当封面的分镜 id",
  "audioMood": "warm-ambient | editorial-pulse | cinematic-deep | crisp-tech | none",
  "scenes": [
    {{
      "id": "s1",
      "headline": "画面核心大字（<=12字）",
      "narration": "{narration_hint}",
      "subtitlePrimary": "主字幕",
      "subtitleSecondary": "副语言字幕或空字符串",
      "visualBeat": "自由描述这一镜的画面构图、空间层次、定制插画/Canvas动效、原图运镜与转场创意",
      "imageRefs": ["img_1"],
      "transitionToNext": "自然衔接方式描述",
      "sfxCue": "",
      "pauseAfter": "normal",
      "visualPrompt": "",
      "beats": [{{"phrase": "旁白中的关键短语或数字", "cue": "counter-pop"}}],
      "quoteExcerpt": "可选：想做微距纸面高亮的原文真实短句（无则留空）",
      "highlightPhrase": "可选：荧光笔重点词（无则留空）",
      "estSec": {sample_est_sec}
    }}
  ]
}}"#
    );

    let guidance = format!(
        "内容类型：{content_kind}\n目标画幅：{aspect_ratio}\n{hint_block}\n\n{avoid_block}"
    );
    (system, guidance)
}

pub fn build_stage_prompts(
    plan: &VideoDirectorPlan,
    assets: &[VideoAssetMeta],
    width: u32,
    height: u32,
    total_duration: f64,
    aspect_ratio: &str,
    has_tts: bool,
    bilingual: bool,
    has_wenkai_font: bool,
) -> (String, String) {
    let is_portrait = height > width;
    let bottom_safe_px = if is_portrait {
        (height as f64 * (if bilingual { 0.21 } else { 0.16 })) as u32
    } else {
        (height as f64 * (if bilingual { 0.19 } else { 0.14 })) as u32
    };
    let top_safe_px = if is_portrait {
        (height as f64 * 0.08) as u32
    } else {
        (height as f64 * 0.06) as u32
    };

    let font_note = if has_wenkai_font {
        "本地已内置 `./fonts/wenkai.ttf`（`'LXGW WenKai'`），同时可用 `'PingFang SC'`, `'Noto Serif SC'`, `'SF Pro Display'`。"
    } else {
        "可用 `'PingFang SC'`, `'Hiragino Sans GB'`, `'SF Pro Display'` 构建杂志级排版层次。"
    };

    let audio_mode_note = if has_tts {
        "本片配有旁白与底部逐词高亮字幕，画面专心负责视觉隐喻、图形叙事与镜头调度。"
    } else {
        "本片为无声模式，请让画面大字与视觉动效本身完整讲清故事。"
    };

    let system = format!(
        r#"你是顶级动态图形艺术家（对标 Kurzgesagt × Yukai Du × Ordinary Folk × Vox）与 HTML5/SVG/Canvas 创意工程师。

【目标】
把导演方案实现为一个**令人惊艳、完全离线自包含、像素级精准的 HTML5 动画舞台**（用于 macOS 离屏逐帧渲染成 MP4）。
**把这里当成你的自由画布**：请大胆发挥定制 SVG 插画、Canvas 2D 粒子/流体/光影、手工拼贴、杂志大字排版、前景/中景/远景三层空间纵深与流畅镜头转场，彻底告别千篇一律的“圆角卡片 PPT”！

【仅有的 4 条硬性技术契约】
1. 固定画布：`width: {width}px; height: {height}px; overflow: hidden;`（{aspect_ratio}），零边距、无滚动条。
2. **绝对确定性驱动**：禁止用 `setTimeout`/`setInterval`/`Date.now()`/`Math.random()` 推进主动画；必须实现同步无状态函数 `window.__sipVideoSeek = function(t) {{ ... }}`，传入任意 `t ∈ [0, {total_duration:.2}]` 秒立刻精准画出第 `t` 秒完整画面。
3. 安全区与读屏清晰度：顶部留白 ≥ `{top_safe_px}px`，底部留白 ≥ `{bottom_safe_px}px` 给运行时字幕（核心文字勿侵入底部安全区）；视频字号要大方易读（主标题建议 64px+），无左竖线装饰条，避免大面积重绘 `filter: blur()`。
4. 本地资产与字体：原图只能用清单中的相对路径（如 `./assets/img_1.jpg`），配合 `object-fit` 与缓慢运镜不拉伸；{font_note} {audio_mode_note}

【可选底层工具箱（按需使用，绝不限制你的自由创作）】
运行时已在 `<head>` 预置 `window.SipStage`：
- 数学/物理曲线：`progress(t,start,dur)` / `stagger` / `easeOutExpo` / `easeOutBack` / `spring(p,180,18)` / `stepTime(t,12)` / `beatPulse(t,atSec,dur)`
- 确定性随机与运镜：`rand(seed)` / `noise1D(x,seed)` / `handheld(t)` / `parallax(el,t,start,dur,depth)` / `camera(el,t,start,dur,opts)` / `worldCamera(el,t,[{{t,x,y,scale,rot}},...])` / `wipeMask` / `zoomThrough` / `drawPath` / `highlight` / `counter`
- 声画精准卡点：每个分镜的 `beats` 里已算好真实语音秒数 `atSec`，务必用 `SipStage.beatPulse(t, beat.atSec, 0.45)` 或 `progress(t, beat.atSec, 0.45)` 让数字弹跳、荧光笔扫过、图形强调恰好落在旁白念到该词的那一瞬间；相邻分镜优先用 `worldCamera` 连续推拉摇移或 `zoomThrough` 空间衔接，避免生硬翻页感。
- 若某镜需要快速渲染 Vox 暖纸原文微距高亮，可按需调用 `SipStage.mountPaperQuote(el, {{ excerpt, highlight }}, p)`。

【Done When】
① 每一帧都像艺术品而非网页模板，且 `heroSceneId` 在 55% 处可直接当封面；② 任意时刻零 JS 报错、无空白帧、无溢出或侵入底部字幕区；③ 仅输出完整 `<!DOCTYPE html>...</html>` 代码。"#
    );

    let plan_json = serde_json::to_string_pretty(plan).unwrap_or_else(|_| "{}".to_string());
    let assets_json = serde_json::to_string_pretty(assets).unwrap_or_else(|_| "[]".to_string());

    let user = format!(
        "请为以下导演方案编写完整的单文件离线 HTML 动画舞台（总时长 {total_duration:.2} 秒，尺寸 {width}×{height}）：\n\n【导演方案与精确分镜时间轴（startSec ~ endSec 已对齐真实配音时长）】\n```json\n{plan_json}\n```\n\n【可用的本地原图资产清单】\n```json\n{assets_json}\n```\n\n请直接输出完整 `<!DOCTYPE html>` 代码，确保 `window.__sipVideoSeek(t)` 对 `0 <= t <= {total_duration:.2}` 每一帧都能同步呈现出电影级动态画面。"
    );

    (system, user)
}

/// Builds a fast targeted repair prompt when preflight WebKit stage audit detects runtime or layout flaws.
pub fn build_stage_repair_prompts(
    broken_html: &str,
    issues: &[String],
    width: u32,
    height: u32,
    bottom_safe_px: u32,
) -> (String, String) {
    let system = format!(
        "你是精通 HTML5/SVG/Canvas 离屏视频舞台的高级前端修复专家。\n\
         请严格修复下面这份 {width}×{height} 单文件动画 HTML 在自动化离屏体检中暴露的硬伤：\n\
         - 必须保留原有创意结构、配色与 `window.__sipVideoSeek(t)` 契约；\n\
         - 确保每个分镜在对应时间窗内可见且无 JS 异常、无文字横向/纵向溢出、核心主体不侵入底部 `{bottom_safe_px}px` 字幕安全区；\n\
         - 仅输出修复后的完整 `<!DOCTYPE html>...</html>` 代码，不要解释。"
    );
    let issue_list = issues
        .iter()
        .enumerate()
        .map(|(i, s)| format!("{}. {s}", i + 1))
        .collect::<Vec<_>>()
        .join("\n");
    let user = format!(
        "【离屏体检发现的硬伤】\n{issue_list}\n\n【待修复 HTML】\n```html\n{broken_html}\n```\n\n请直接返回修复后的完整 `<!DOCTYPE html>` 代码。"
    );
    (system, user)
}

/// Builds a targeted visual-refinement prompt from a user's one-line edit request on an existing stage HTML.
pub fn build_stage_refine_prompts(
    existing_html: &str,
    instruction: &str,
    plan: &VideoDirectorPlan,
    width: u32,
    height: u32,
    total_duration: f64,
    bottom_safe_px: u32,
) -> (String, String) {
    let system = format!(
        "你是顶级 HTML5/SVG/Canvas 动态视觉舞台精修专家。\n\
         用户对一条已渲染完成的 {width}×{height}（总时长 {total_duration:.2} 秒）讲解视频提出了精准修改意见。\n\
         要求：\n\
         1. 精准落实用户的修改意图，保留原有优秀构图与全部配音时间轴（startSec ~ endSec 与 beats 不可篡改）；\n\
         2. 严格保留确定性驱动函数 `window.__sipVideoSeek(t)`，零 `setTimeout`/`Math.random()`，无左竖线装饰条，核心文字不侵入底部 `{bottom_safe_px}px` 字幕安全区；\n\
         3. 仅输出修改后的完整 `<!DOCTYPE html>...</html>` 代码，不要解释。"
    );
    let timeline_summary: Vec<String> = plan
        .scenes
        .iter()
        .enumerate()
        .map(|(i, s)| {
            format!(
                "- 第 {} 镜 ({}): {:.2}s ~ {:.2}s | 标题「{}」",
                i + 1,
                s.id,
                s.start_sec,
                s.end_sec,
                s.headline
            )
        })
        .collect();
    let user = format!(
        "【用户的精修指令】\n{}\n\n【分镜时间轴（必须保持对齐）】\n{}\n\n【当前舞台 HTML】\n```html\n{}\n```\n\n请直接输出精修后的完整 `<!DOCTYPE html>` 代码。",
        instruction.trim(),
        timeline_summary.join("\n"),
        existing_html
    );
    (system, user)
}

/// Builds a fresh visual-restyle prompt reusing the exact director script & TTS timeline.
pub fn build_stage_restyle_prompts(
    plan: &VideoDirectorPlan,
    assets: &[VideoAssetMeta],
    width: u32,
    height: u32,
    total_duration: f64,
    aspect_ratio: &str,
    has_tts: bool,
    bilingual: bool,
    has_wenkai_font: bool,
    style_hint: &str,
) -> (String, String) {
    let (sys, mut user) = build_stage_prompts(
        plan,
        assets,
        width,
        height,
        total_duration,
        aspect_ratio,
        has_tts,
        bilingual,
        has_wenkai_font,
    );
    let extra = if style_hint.trim().is_empty() || style_hint.trim() == "auto" {
        "\n\n【换风格重绘特别要求】\n请彻底推翻上一版的色板、排版布局与镜头隐喻，用耳目一新的艺术方向重新打造全部画面（保持原分镜时间轴与旁白节奏完全一致）。".to_string()
    } else {
        format!(
            "\n\n【换风格重绘特别要求】\n用户希望切换为全新视觉方向：「{}」。请彻底重绘色板、图形语言与镜头隐喻，同时严格保持原分镜时间轴与旁白对齐。",
            style_hint.trim()
        )
    };
    user.push_str(&extra);
    (sys, user)
}

/// Builds a strict multimodal rubric prompt for VLM contact-sheet frame critique before MP4 encoding.
pub fn build_vlm_critique_prompt(
    plan: &VideoDirectorPlan,
    width: u32,
    height: u32,
    bottom_safe_px: u32,
) -> String {
    let scene_list: Vec<String> = plan
        .scenes
        .iter()
        .enumerate()
        .map(|(i, s)| format!("#{} ({:.1}s): {}", i + 1, (s.start_sec + s.end_sec) * 0.5, s.headline))
        .collect();
    format!(
        "你是严苛的动态视觉艺术总监，正在对一条 {width}×{height} 讲解视频的离屏渲染接触表（Contact Sheet，按 #1..#N 排列各分镜中点画面）做上线前质检。\n\
         分镜清单：\n{}\n\n\
         请只检查真正影响观感的**明确视觉硬伤**（不要吹毛求疵）：\n\
         1. 文字互相重叠、被截断、字号过小看不清、或侵入底部 {bottom_safe_px}px 字幕区；\n\
         2. 某格画面大面积空白/黑屏/只剩干瘪文字没有视觉主体；\n\
         3. 文字与背景对比度极差导致难以阅读；\n\
         4. SVG/图表明显错位、拉伸变形或遮挡核心标题。\n\n\
         仅输出纯 JSON（不要其他文字）：\n\
         {{\"ok\": true, \"issues\": []}}\n\
         若发现硬伤，将 `ok` 设为 `false`，并在 `issues` 中给出最多 4 条具体可执行的中文代码修复建议（注明是第几镜 #N 以及怎么改）。",
        scene_list.join("\n")
    )
}

/// Extracts a JSON object from raw LLM output (handles fenced ```json blocks or surrounding prose).
pub fn extract_json_object(raw: &str) -> Option<Value> {
    let trimmed = raw.trim();
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        if v.is_object() {
            return Some(v);
        }
    }
    let stripped = if let Some(idx) = trimmed.find("```json") {
        let after = &trimmed[idx + 7..];
        after.find("```").map(|end| &after[..end]).unwrap_or(after)
    } else if let Some(idx) = trimmed.find("```") {
        let after = &trimmed[idx + 3..];
        after.find("```").map(|end| &after[..end]).unwrap_or(after)
    } else {
        trimmed
    };
    if let Ok(v) = serde_json::from_str::<Value>(stripped.trim()) {
        if v.is_object() {
            return Some(v);
        }
    }
    let start = stripped.find('{')?;
    let end = stripped.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str::<Value>(&stripped[start..=end]).ok()
}

/// Extracts an HTML document from LLM output (strips markdown fences if wrapped).
pub fn extract_html_document(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let candidate = if let Some(idx) = trimmed.find("```html") {
        let after = &trimmed[idx + 7..];
        after.find("```").map(|end| &after[..end]).unwrap_or(after).trim()
    } else if let Some(idx) = trimmed.find("```") {
        let after = &trimmed[idx + 3..];
        after.find("```").map(|end| &after[..end]).unwrap_or(after).trim()
    } else {
        trimmed
    };

    let lower = candidate.to_ascii_lowercase();
    if let Some(doc_idx) = lower.find("<!doctype html") {
        let slice = &candidate[doc_idx..];
        if let Some(end_idx) = slice.to_ascii_lowercase().rfind("</html>") {
            return Some(slice[..end_idx + 7].to_string());
        }
        return Some(slice.to_string());
    }
    if let Some(html_idx) = lower.find("<html") {
        let slice = &candidate[html_idx..];
        if let Some(end_idx) = slice.to_ascii_lowercase().rfind("</html>") {
            return Some(format!("<!DOCTYPE html>\n{}", &slice[..end_idx + 7]));
        }
        return Some(format!("<!DOCTYPE html>\n{slice}"));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_duration_prompt_does_not_force_fixed_seconds() {
        let (sys, _) =
            build_director_prompts("article", "9:16", 0, true, "English", "auto", &[], false);
        assert!(sys.contains("不限定固定时长"));
        assert!(sys.contains("绝不为凑时长注水"));
        assert!(sys.contains("前 3 秒黄金钩子"));
        assert!(!sys.contains("约15-40字"));
    }

    #[test]
    fn deep_75s_prompt_scales_word_budget_without_15_40_cap() {
        let (sys, _) =
            build_director_prompts("article", "9:16", 75, true, "English", "auto", &[], true);
        assert!(sys.contains("约 75 秒"));
        assert!(sys.contains("深度拆解档位"));
        assert!(sys.contains("285–353 字"));
        assert!(sys.contains("visualPrompt"));
        assert!(!sys.contains("约15-40字"));
    }

    #[test]
    fn computes_sub_beats_and_dynamic_pauses() {
        assert!((resolve_scene_pause_sec("tight") - 0.12).abs() < 1e-6);
        assert!((resolve_scene_pause_sec("dramatic") - 0.48).abs() < 1e-6);
        assert!((resolve_scene_pause_sec("normal") - 0.24).abs() < 1e-6);

        let mut scenes = vec![VideoScene {
            id: "s1".into(),
            headline: "效率翻倍".into(),
            narration: "大家以为要花三天，其实只要十分钟就能暴涨三倍效率。".into(),
            subtitle_primary: "其实只要十分钟".into(),
            subtitle_secondary: "".into(),
            visual_beat: "".into(),
            image_refs: vec![],
            transition_to_next: "".into(),
            sfx_cue: "".into(),
            pause_after: "dramatic".into(),
            visual_prompt: "".into(),
            beats: vec![VideoSubBeat {
                phrase: "暴涨三倍".into(),
                cue: "counter-pop".into(),
                at_sec: 0.0,
            }],
            quote_excerpt: "".into(),
            highlight_phrase: "".into(),
            est_sec: 6.0,
            start_sec: 2.0,
            end_sec: 8.48,
        }];
        compute_scene_sub_beats(&mut scenes);
        let at = scenes[0].beats[0].at_sec;
        assert!(at > 5.0 && at < 8.0, "expected beat near 6s, got {at}");
    }
}
