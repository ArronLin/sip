/**
 * [INPUT]: macos_video_render.m 提供逐帧回调，FFmpeg 编码。
 * [OUTPUT]: audit_stage_html 校验舞台。render_stage_to_mp4 输出成片。
 * [POS]: 只服务自由舞台。通过独占锁约束 WebKit 的并发。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use super::*;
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
pub(super) async fn audit_stage_html(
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
                sheet_c
                    .as_ref()
                    .map(|c| c.as_ptr())
                    .unwrap_or(std::ptr::null()),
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
pub(super) async fn audit_stage_html(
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
pub(super) async fn render_stage_to_mp4(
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
            let is_render_glitch =
                msg.contains("帧渲染失败") || msg.contains("渲染超时") || msg.contains("内核进程");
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
pub(super) async fn render_stage_to_mp4(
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
