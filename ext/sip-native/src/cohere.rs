/**
 * [INPUT]: Sip 数据目录、transcription 暂停标记、Zap 现有权重和 SubCast 的音频缓存与子进程协议。
 * [OUTPUT]: 提供 Cohere 模型清单、校验下载、节目与文件转写。
 * [POS]: Sip 单独保存模型选择。转写结果写入共享字幕库。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::state::SipState;
use anyhow::{Context, Result, ensure};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use subcast_core::{
    asr,
    ctx::{CoreCtx, ProgressEvent, ProgressSink},
    db,
    model::{Episode, Transcript, now_ms, short_hash},
    offline, ops, transcript,
};

pub const ID: &str = "cohere-transcribe-2.0-nano";
pub const FILE: &str = "cohere-transcribe-2.0-nano-Q8_0.gguf";
const SIZE: u64 = 527797280;
const HASH: &str = "2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89";
const SUPPORTED: bool = cfg!(all(target_os = "macos", target_arch = "aarch64"));

fn destination(state: &SipState) -> PathBuf {
    state.data_dir.join("models").join(FILE)
}

// 文件被替换后重新校验。损坏的已有权重不再标为可用。
type Fingerprint = (PathBuf, u64, std::time::SystemTime);
static CHECKS: std::sync::Mutex<Vec<(Fingerprint, bool)>> = std::sync::Mutex::new(Vec::new());

fn fingerprint(path: &Path) -> Option<Fingerprint> {
    let meta = path.metadata().ok()?;
    if !meta.is_file() || meta.len() != SIZE {
        return None;
    }
    Some((path.to_owned(), meta.len(), meta.modified().ok()?))
}

fn checked(path: &Path) -> Option<bool> {
    let key = fingerprint(path)?;
    CHECKS
        .lock()
        .ok()?
        .iter()
        .find(|(k, _)| k == &key)
        .map(|(_, ok)| *ok)
}

fn installed(state: &SipState) -> Option<PathBuf> {
    if !SUPPORTED {
        return None;
    }
    let own = destination(state);
    let zap = dirs::data_dir().map(|d| d.join("Zap/models").join(FILE));
    [Some(own), zap]
        .into_iter()
        .flatten()
        .find(|p| fingerprint(p).is_some() && checked(p) != Some(false))
}

pub fn catalog(state: &SipState) -> Vec<asr::ModelInfo> {
    let mut models = asr::list_models(&state.subcast.data);
    if let Some(m) = models.iter_mut().find(|m| m.id == "qwen3-asr") {
        m.name = "Qwen3-ASR 0.6B（中文推荐）".into();
    }
    if SUPPORTED {
        let path = installed(state);
        let shared = path.as_ref().is_some_and(|p| p != &destination(state));
        models.insert(
            1,
            asr::ModelInfo {
                id: ID.into(),
                name: "Cohere Transcribe 2 Nano".into(),
                size_mb: 528,
                installed: path.is_some(),
                from: shared.then(|| "Zap".into()),
                note: if shared {
                    "复用 Zap 模型 · 14 种语言 · 逐词时间轴"
                } else {
                    "14 种语言 · 逐词时间轴 · 本机识别"
                }
                .into(),
            },
        );
    }
    models
}

async fn verify(path: PathBuf) -> Result<PathBuf> {
    tokio::task::spawn_blocking(move || {
        if checked(&path) == Some(true) {
            return Ok(path);
        }
        let key = fingerprint(&path).context("模型文件不完整，请重新下载")?;
        let mut file = std::fs::File::open(&path)?;
        let mut digest = Sha256::new();
        let n = std::io::copy(&mut file, &mut digest)?;
        let ok = n == SIZE
            && hex::encode(digest.finalize()) == HASH
            && fingerprint(&path).as_ref() == Some(&key);
        if let Ok(mut entries) = CHECKS.lock() {
            entries.retain(|(entry, _)| entry.0 != path);
            entries.push((key, ok));
        }
        ensure!(ok, "模型文件不完整，请重新下载");
        Ok(path)
    })
    .await?
}

static DOWNLOADING: AtomicBool = AtomicBool::new(false);
pub async fn download(state: &SipState, sink: &dyn ProgressSink) -> Result<()> {
    ensure!(SUPPORTED, "此模型需要 Apple 芯片的 Mac");
    ensure!(!DOWNLOADING.swap(true, Ordering::AcqRel), "正在下载 Cohere");
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            DOWNLOADING.store(false, Ordering::Release);
        }
    }
    let _guard = Guard;
    if let Some(p) = installed(state) {
        if verify(p).await.is_ok() {
            return Ok(());
        }
    }
    download_to(&destination(state), sink, || {
        state.update_task(
            &format!("model:{ID}"),
            "model",
            "checking",
            0.99,
            "正在校验 Cohere 模型…",
            false,
            None,
        );
    })
    .await
}

#[cfg(test)]
#[test]
#[ignore = "手动联网验收，下载 528 MB 到隔离目录"]
fn clean_model_download() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let dest = temp.path().join(FILE);
    let rt = tokio::runtime::Runtime::new()?;
    rt.block_on(download_to(&dest, &subcast_core::ctx::NoopSink, || {}))?;
    assert_eq!(dest.metadata()?.len(), SIZE);
    Ok(())
}

async fn download_to(dest: &Path, sink: &dyn ProgressSink, checking: impl Fn()) -> Result<()> {
    let dir = dest.parent().context("缺少模型目录")?;
    std::fs::create_dir_all(dir)?;
    let temp = tempfile::tempdir_in(dir)?;
    let pending = temp.path().join(FILE);
    let cancel = AtomicBool::new(false);
    for host in ["huggingface.co", "hf-mirror.com"] {
        let url = format!(
            "https://{host}/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/main/{FILE}"
        );
        let result = asr::download(&url, &pending, &cancel, |received, _| {
            sink.emit(ProgressEvent::ModelDownload {
                id: "Cohere".into(),
                received,
                total: Some(SIZE),
            });
        })
        .await;
        if result.is_err() && host == "huggingface.co" {
            continue;
        }
        result.context("下载 Cohere 失败，请检查网络后重试")?;
        checking();
        let checked = verify(pending).await?;
        std::fs::rename(checked, dest)?;
        break;
    }
    Ok(())
}

fn progress(sink: &dyn ProgressSink, id: &str, p: f64, message: &str) {
    sink.emit(ProgressEvent::Asr {
        episode_id: id.into(),
        stage: "transcribe".into(),
        progress: p,
        message: Some(message.into()),
        segment: None,
    });
}

async fn audio(
    ctx: &CoreCtx,
    ep: &Episode,
    work: &Path,
    cancel: Arc<AtomicBool>,
    sink: &dyn ProgressSink,
) -> Result<PathBuf> {
    let id = &ep.id;
    if let Some(saved) = offline::find(&ctx.data, id).or_else(|| offline::cached(&ctx.data, id)) {
        return Ok(saved.path.into());
    }
    if let Some(vid) = ep.video_id.as_deref() {
        if let Some(saved) = offline::cached_video(&ctx.data, vid) {
            return Ok(saved.path.into());
        }
        let out = work.join("audio.m4a");
        if subcast_core::fastclip::download_youtube_audio(vid, &out, &cancel, |p| {
            progress(sink, id, p, "正在获取视频音频…")
        })
        .await
        .is_ok()
        {
            return Ok(out);
        }
        let ff = subcast_core::videoclip::find_ffmpeg(&ctx.data);
        let result = asr::with_ytdlp(&ctx.data, |bin| {
            let (dir, c, ff, v) = (work.to_owned(), cancel.clone(), ff.clone(), vid.to_owned());
            async move { asr::youtube_audio(&bin, ff.as_deref(), &v, &dir, c, |_| {}).await }
        })
        .await;
        if result.is_ok() || ep.audio_url.is_none() {
            return result;
        }
    }
    let url = ep.audio_url.as_deref().context("没有可用的节目音频")?;
    if ep.show_id == "single" && ep.guid.starts_with("local:") && Path::new(url).is_file() {
        return Ok(url.into());
    }
    ensure!(
        url.starts_with("http://") || url.starts_with("https://"),
        "找不到本地音频"
    );
    let out = work.join(format!("episode.{}", offline::audio_ext(url)));
    asr::download(url, &out, &cancel, |n, total| {
        let p = total.map_or(0., |size| n as f64 / size.max(1) as f64);
        progress(sink, id, p, "正在获取节目音频…");
    })
    .await?;
    Ok(out)
}

async fn recognize(
    state: &SipState,
    ep: &Episode,
    file: Option<&Path>,
    lang: &str,
    sink: &dyn ProgressSink,
) -> Result<Transcript> {
    let ctx = &state.subcast;
    let id = &ep.id;
    let model = installed(state).context("请在「设置 → 语音识别模型」下载 Cohere")?;
    ensure!(!ctx.running(id), "这一集正在转写");
    let cancel = ctx.job(id);
    let result = async {
        let model = verify(model).await?;
        let work = tempfile::tempdir()?;
        let mut src = match file {
            Some(path) => path.to_owned(),
            None => audio(ctx, ep, work.path(), cancel.clone(), sink).await?,
        };
        ensure!(!cancel.load(Ordering::Relaxed), "已停止识别");
        if src.starts_with(work.path())
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            if let Ok(cached) = offline::keep_cached(&ctx.data, id, &src) {
                src = cached.path.into();
            }
        }
        progress(sink, id, 0., "正在准备 Cohere…");
        if !asr::can_decode(&src) {
            let ff = subcast_core::videoclip::ensure_ffmpeg(&ctx.data, &cancel, |_, _| {}).await?;
            let wav = work.path().join("decoded.wav");
            asr::transcode_to_wav_16k(&ff, &src, &wav, &cancel).await?;
            src = wav;
        }
        let marker = work.path().join("pause");
        progress(sink, id, 0., "Cohere 正在识别…");
        crate::transcription::attach(id, &marker);
        let result = asr::run_worker(
            &src,
            &model,
            lang,
            marker.to_str().context("无法创建暂停标记")?,
            cancel.clone(),
            |event| {
                if let asr::WorkerEvent::Progress(p) = event {
                    progress(sink, id, p, "Cohere 正在识别…");
                }
            },
        )
        .await?;
        let segments = transcript::clean(result.segments);
        ensure!(!segments.is_empty(), "没有识别出语音");
        ensure!(!cancel.load(Ordering::Relaxed), "已停止识别");
        crate::transcription::before_save(id)?;
        let transcript =
            ops::save_transcript_direct(ctx, id, "cohere", &result.language, segments)?;
        db::set_blob(
            &ctx.db.lock(),
            id,
            "asr-meta",
            &serde_json::json!({"source":"cohere","model":ID}).to_string(),
        )?;
        Ok(transcript)
    }
    .await;
    ctx.done_with(id, &cancel);
    result
}

pub async fn episode(
    state: &SipState,
    id: &str,
    lang: &str,
    skip_shared: bool,
    sink: &dyn ProgressSink,
) -> Result<Transcript> {
    let ctx = &state.subcast;
    let ep = db::get_episode(&ctx.db.lock(), id)?.context("找不到这期节目")?;
    if !skip_shared {
        if let Some(t) = ops::take_shared(ctx, &ep, None).await {
            return Ok(t);
        }
    }
    recognize(state, &ep, None, lang, sink).await
}

pub async fn file(
    state: &SipState,
    path: &Path,
    lang: &str,
    sink: &dyn ProgressSink,
) -> Result<(Episode, Transcript)> {
    let path = path.canonicalize().context("找不到文件")?;
    ensure!(path.is_file(), "请选择音视频文件");
    let guid = format!("local:{}", path.display());
    let id = short_hash(&guid, 20);
    let ctx = &state.subcast;
    let existing = db::get_episode(&ctx.db.lock(), &id)?;
    let mut ep = existing.unwrap_or_else(|| Episode {
        id,
        show_id: "single".into(),
        guid,
        title: path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        published: Some(now_ms()),
        audio_url: Some(path.to_string_lossy().into_owned()),
        ..Default::default()
    });
    db::upsert_episodes(&mut ctx.db.lock(), std::slice::from_ref(&ep))?;
    let t = recognize(state, &ep, Some(&path), lang, sink).await?;
    ep.duration = t.segments.last().map(|s| s.end);
    db::upsert_episodes(&mut ctx.db.lock(), std::slice::from_ref(&ep))?;
    Ok((ep, t))
}
