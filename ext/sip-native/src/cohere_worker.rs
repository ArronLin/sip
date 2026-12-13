/**
 * [INPUT]: transcribe.cpp 0.6.0 的 C 接口、Q8_0 权重和待识别音频。
 * [OUTPUT]: 以原生词时间切分字幕。按 SubCast 子进程协议输出语言、进度和带时间的句子。
 * [POS]: 分段前检查暂停标记。一次任务共用一个模型会话。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use anyhow::{Result, bail, ensure};
use libloading::Library;
use serde_json::json;
use std::{
    ffi::{CStr, CString, c_char, c_void},
    path::Path,
    ptr,
};
use subcast_core::{asr, transcript, vad};

// transcribe.h v0.6.0。初始化前逐一核对 C 结构大小。
#[repr(C)]
#[derive(Default)]
struct Load {
    size: u64,
    backend: i32,
    device: *mut c_void,
    no_mmap: bool,
    metadata_only: bool,
}
#[repr(C)]
#[derive(Default)]
struct Session {
    size: u64,
    threads: i32,
    kv_type: i32,
    context: i32,
}
#[repr(C)]
#[derive(Default)]
struct Run {
    size: u64,
    task: i32,
    timestamps: i32,
    pnc: i32,
    itn: i32,
    diarize: i32,
    language: *const c_char,
    target: *const c_char,
    special: bool,
    family: *const c_void,
    drafts: i32,
    vocab: *const *const c_char,
    n_vocab: i32,
    prompt: *const c_char,
    prefix: *const c_char,
    style: i32,
}
#[repr(C)]
#[derive(Default)]
struct Word {
    size: u64,
    start_ms: i64,
    end_ms: i64,
    segment: i32,
    first_token: i32,
    n_tokens: i32,
    text: *const c_char,
}
type Handle = *mut c_void;
type Free = unsafe extern "C" fn(Handle);
type Read = unsafe extern "C" fn(*const c_void) -> *const c_char;
type Infer = unsafe extern "C" fn(Handle, *const f32, i32, *const Run) -> i32;
type Open = unsafe extern "C" fn(*const c_char, *const Load, *const Session, *mut Handle) -> i32;
struct Decoder {
    handle: Handle,
    free: Free,
    infer: Infer,
    text: Read,
    language: Read,
    init: unsafe extern "C" fn(*mut Run),
    _library: Library,
    _dir: tempfile::TempDir,
}
impl Drop for Decoder {
    fn drop(&mut self) {
        // 会话独占指针。动态库在释放后才卸载。
        unsafe { (self.free)(self.handle) };
    }
}

impl Decoder {
    fn open(model: &Path) -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        // 只加载随 Sip 签名的版本。独立目录避免加载其他插件。
        macro_rules! extract {
            ($($name:literal),*)=>{$(
                std::fs::write(root.join($name),include_bytes!(concat!("../assets/transcribe-macos-arm64/",$name)))?;
            )*};
        }
        extract!(
            "libggml-base.dylib",
            "libggml.dylib",
            "libggml-cpu.dylib",
            "libggml-metal.dylib",
            "libtranscribe.dylib",
            "NOTICES.txt"
        );
        let path = CString::new(root.as_os_str().as_encoded_bytes())?;
        let weights = CString::new(model.as_os_str().as_encoded_bytes())?;
        // 所有符号都来自内置版本。参数在调用期间存活。成功后才接管会话。
        unsafe {
            let lib = Library::new(root.join("libtranscribe.dylib"))?;
            let size =
                lib.get::<unsafe extern "C" fn(i32) -> usize>(b"transcribe_abi_struct_size")?;
            ensure!(
                size(0) == size_of::<Load>()
                    && size(1) == size_of::<Session>()
                    && size(2) == size_of::<Run>()
                    && size(7) == size_of::<Word>(),
                "Cohere 引擎版本不匹配"
            );
            let backends =
                lib.get::<unsafe extern "C" fn(*const c_char) -> i32>(b"transcribe_init_backends")?;
            ensure!(backends(path.as_ptr()) == 0, "无法启动 Cohere 引擎");
            let mut load = Load::default();
            let mut session = Session::default();
            lib.get::<unsafe extern "C" fn(*mut Load)>(b"transcribe_model_load_params_init")?(
                &mut load,
            );
            lib.get::<unsafe extern "C" fn(*mut Session)>(b"transcribe_session_params_init")?(
                &mut session,
            );
            session.threads =
                std::thread::available_parallelism().map_or(4, |n| n.get().clamp(2, 6) as i32);
            let free = *lib.get::<Free>(b"transcribe_session_free")?;
            let init = *lib.get(b"transcribe_run_params_init")?;
            let infer = *lib.get::<Infer>(b"transcribe_run")?;
            let text = *lib.get::<Read>(b"transcribe_full_text")?;
            let language = *lib.get::<Read>(b"transcribe_detected_language")?;
            let open = lib.get::<Open>(b"transcribe_open")?;
            let mut handle = ptr::null_mut();
            let mut rc = open(weights.as_ptr(), &load, &session, &mut handle);
            if rc == 8 {
                load.backend = 1;
                rc = open(weights.as_ptr(), &load, &session, &mut handle);
            }
            ensure!(rc == 0 && !handle.is_null(), "无法打开 Cohere 模型（{rc}）");
            Ok(Self {
                handle,
                free,
                init,
                infer,
                text,
                language,
                _library: lib,
                _dir: dir,
            })
        }
    }
    fn words(&self, offset: f64, end: f64) -> Result<Vec<subcast_core::model::WordTiming>> {
        use subcast_core::model::WordTiming;
        let mut out = Vec::new();
        // C 层保留词串所有权。在下一段解码前复制并换算为全片秒数。
        unsafe {
            let count = self
                ._library
                .get::<unsafe extern "C" fn(*const c_void) -> i32>(b"transcribe_n_words")?;
            let init = self
                ._library
                .get::<unsafe extern "C" fn(*mut Word)>(b"transcribe_word_init")?;
            let get = self
                ._library
                .get::<unsafe extern "C" fn(*const c_void, i32, *mut Word) -> i32>(
                    b"transcribe_get_word",
                )?;
            for i in 0..count(self.handle) {
                let mut row = Word::default();
                init(&mut row);
                ensure!(get(self.handle, i, &mut row) == 0, "无法读取单词时间");
                if row.text.is_null() || row.start_ms < 0 || row.end_ms < row.start_ms {
                    continue;
                }
                let w = CStr::from_ptr(row.text).to_string_lossy().trim().to_owned();
                if !w.is_empty() {
                    out.push(WordTiming::new(
                        (offset + row.start_ms as f64 / 1000.).min(end),
                        (offset + row.end_ms as f64 / 1000.).min(end),
                        w,
                    ));
                }
            }
        }
        Ok(out)
    }

    fn decode(&mut self, pcm: &[f32], lang: Option<&CStr>) -> Result<(String, String)> {
        let mut params = Run::default();
        // 只传入单声道 16 kHz 样本。下一次调用前复制会话持有的文本。
        unsafe {
            (self.init)(&mut params);
            params.task = 0;
            params.timestamps = 3;
            params.style = 2;
            params.language = lang.map_or(ptr::null(), CStr::as_ptr);
            let rc = (self.infer)(self.handle, pcm.as_ptr(), pcm.len().try_into()?, &params);
            ensure!(rc == 0, "Cohere 识别失败（{rc}）");
            let read = |f: Read| {
                let s = f(self.handle);
                if s.is_null() {
                    String::new()
                } else {
                    CStr::from_ptr(s).to_string_lossy().trim().to_owned()
                }
            };
            Ok((read(self.text), read(self.language)))
        }
    }
}

fn run(audio: &str, model: &str, lang: &str, marker: &str) -> Result<()> {
    let code = lang.split(['-', '_']).next().unwrap_or("").to_lowercase();
    let hint = match code.as_str() {
        "" | "auto" => None,
        "en" | "de" | "fr" | "it" | "es" | "pt" | "el" | "nl" | "pl" | "zh" | "ja" | "ko"
        | "vi" | "ar" => Some(CString::new(code)?),
        _ => bail!("Cohere 不支持所选语言，请切换到 Whisper 或 Qwen3"),
    };
    let samples = asr::decode_16k_mono(Path::new(audio))?;
    let mut decoder = Decoder::open(Path::new(model))?;
    let mut detected = false;
    for (start, end, i, j) in vad::split_audio_chunks(&samples, 16000, 24., 30.) {
        wait_if_paused(marker);
        let (text, language) = decoder.decode(&samples[i..j], hint.as_deref())?;
        if !text.is_empty() {
            if !detected && !language.is_empty() {
                println!("{}", json!({"type":"language","language":language}));
                detected = true;
            }
            let words = decoder.words(start, end)?;
            let segments = subcast_core::wordalign::sentences_from_words(&text, &words)
                .unwrap_or_else(|| {
                    if let (Some(first), Some(last)) = (words.first(), words.last()) {
                        vec![subcast_core::model::Segment {
                            start: first.s,
                            end: last.e,
                            text,
                            words: Some(words),
                            speaker: None,
                        }]
                    } else {
                        transcript::split_timed(&text, start, end)
                    }
                });
            for seg in segments {
                println!(
                    "{}",
                    json!({"type":"final_segment","text":seg.text,"start":seg.start,"end":seg.end,"words":seg.words})
                );
            }
        }
        println!(
            "{}",
            json!({"type":"progress","p":j as f64/samples.len() as f64})
        );
    }
    wait_if_paused(marker);
    Ok(())
}
fn wait_if_paused(marker: &str) {
    if marker.is_empty() {
        return;
    }
    let path = Path::new(marker);
    while path.is_file() {
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}
pub fn main(audio: &str, model: &str, lang: &str, marker: &str) -> i32 {
    if let Err(e) = run(audio, model, lang, marker) {
        println!("{}", json!({"type":"error","message":e.to_string()}));
        return 1;
    }
    0
}
