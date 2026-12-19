/**
 * [INPUT]: 导演方案、真实配音时序、可选的旧舞台和精修意图。
 * [OUTPUT]: design_stage 生成、检查并修复可离线渲染的 HTML。
 * [POS]: 保留自由编排路径，原生快速模式跳过第二轮代码生成。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use super::*;
#[allow(clippy::too_many_arguments)]
pub(super) async fn design_stage(
    state: &SipState,
    resolved: &settings::ResolvedProvider,
    job_id: &str,
    plan: &mut VideoDirectorPlan,
    assets: &[VideoAssetMeta],
    work_dir: &Path,
    stage_html_path: &Path,
    width: u32,
    height: u32,
    total_duration: f64,
    aspect_ratio: &str,
    has_audio: bool,
    show_subtitles: bool,
    bilingual: bool,
    has_wenkai: bool,
    mode: &str,
    prior_raw_html: Option<String>,
    refine_instruction: &str,
    prompt: &str,
    creative_hint: &str,
    enable_vlm_critique: bool,
    cancel: &Arc<AtomicBool>,
    mut warning: Option<String>,
) -> Result<Option<String>> {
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
                if prompt.is_empty() {
                    "优化排版层次、放大核心字号并增强动效节奏".to_string()
                } else {
                    prompt.to_string()
                }
            } else {
                refine_instruction.to_string()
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
                has_audio,
                bilingual,
                has_wenkai,
            );
            (s, u, format!("正在编写「{}」动态舞台代码", plan.archetype))
        }
    } else if mode == "restyle" {
        if !creative_hint.is_empty() && creative_hint != "auto" {
            plan.archetype = format!("{} · 重绘", creative_hint);
        }
        update_job(
            job_id,
            "stage",
            "正在复用配音轨，换一套全新视觉风格重绘舞台…",
            0.36,
        );
        let (s, u) = build_stage_restyle_prompts(
            &plan,
            &assets,
            width,
            height,
            total_duration,
            aspect_ratio,
            has_audio,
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
            has_audio,
            bilingual,
            has_wenkai,
        );
        (s, u, format!("正在编写「{}」动态舞台代码", plan.archetype))
    };

    let stage_user = if mode == "refine" && prior_raw_html.is_none() {
        format!("{stage_user}\n用户的精修要求：{refine_instruction}")
    } else {
        stage_user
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
        has_audio,
    );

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
            stage_html_path.to_path_buf(),
            work_dir.to_path_buf(),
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
                    update_job(
                        job_id,
                        "stage",
                        "正在对分镜接触表进行 AI 视觉审美审稿…",
                        0.45,
                    );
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
                        has_audio,
                    );
                    let _ = std::fs::write(&stage_html_path, final_html.as_bytes());
                }
            }
        }
    }

    // Persist artifacts so user can later invoke instant restyle or one-line refine
    let _ = std::fs::write(work_dir.join("raw_stage.html"), raw_html.as_bytes());
    Ok(warning)
}
