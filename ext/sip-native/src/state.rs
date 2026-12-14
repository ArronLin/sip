/**
 * [INPUT]: 为 Sip 的单集数据库注册上一版快照。depends on subcast_core::ctx::{CoreCtx, ProgressEvent}, rss_db::RssDb, tokio::runtime::Runtime
 * [OUTPUT]: exports SipState singleton, TaskStatus progress tracker, live stream text/status hub, and CLI concurrency/abort registries
 * [POS]: Process-wide native runtime container shared by all SipEngine RPC routes in ext/sip-native
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use crate::book_db::BookDb;
use crate::book_server::BookAssetServer;
use crate::rss_db::RssDb;
use anyhow::{anyhow, Result};
use once_cell::sync::OnceCell;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use subcast_core::ctx::{CoreCtx, ProgressEvent, ProgressSink};

pub const SIP_APP_ID: &str = "ai.qiaomu.sip";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskStatus {
    pub id: String,
    pub kind: String,
    pub stage: String,
    pub progress: f64,
    pub message: String,
    pub done: bool,
    pub error: Option<String>,
    pub updated_at: i64,
}

pub struct SipState {
    pub rt: tokio::runtime::Runtime,
    pub rss_db: Mutex<RssDb>,
    pub book_db: Arc<Mutex<BookDb>>,
    pub book_server: BookAssetServer,
    pub subcast: Arc<CoreCtx>,
    pub tasks: Arc<Mutex<HashMap<String, TaskStatus>>>,
    pub streams: Arc<Mutex<HashMap<String, String>>>,
    pub stream_statuses: Arc<Mutex<HashMap<String, String>>>,
    pub translate_handles: Arc<Mutex<HashMap<String, tokio::task::AbortHandle>>>,
    pub local_keys: Mutex<HashMap<String, String>>,
    pub http: reqwest::Client,
    pub data_dir: PathBuf,
}

fn env_var_name_for_provider(provider: &str) -> String {
    let suffix: String = provider
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_uppercase()
            } else {
                '_'
            }
        })
        .collect();
    format!("SUBCAST_API_KEY_{suffix}")
}

fn load_local_keys_file(data_dir: &std::path::Path) -> HashMap<String, String> {
    let path = data_dir.join("keys.local.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default()
}

fn save_local_keys_file(data_dir: &std::path::Path, map: &HashMap<String, String>) -> Result<()> {
    let path = data_dir.join("keys.local.json");
    let body = serde_json::to_string_pretty(map)?;
    std::fs::write(&path, body)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

static STATE: OnceCell<Arc<SipState>> = OnceCell::new();

pub fn sip_data_dir() -> Result<PathBuf> {
    if let Ok(v) = std::env::var("SIP_DATA_DIR") {
        let trimmed = v.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    Ok(dirs::data_dir()
        .ok_or_else(|| anyhow!("cannot determine application data directory"))?
        .join(SIP_APP_ID))
}

impl SipState {
    pub fn global() -> Result<Arc<SipState>> {
        STATE
            .get_or_try_init(|| {
                let rt = tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(4)
                    .enable_all()
                    .build()?;
                let data_dir = sip_data_dir()?;
                std::fs::create_dir_all(&data_dir)?;
                // Skip macOS Keychain prompts during local dev/test unless SIP_USE_KEYCHAIN=1 is set.
                // Keys saved in Sip live in 0600 `keys.local.json` and are exported to SUBCAST_API_KEY_* env vars.
                let use_keychain = std::env::var("SIP_USE_KEYCHAIN")
                    .is_ok_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"));
                subcast_core::llm::set_no_keychain(!use_keychain);
                let local_keys = load_local_keys_file(&data_dir);
                for (provider, secret) in &local_keys {
                    if !secret.trim().is_empty() {
                        let var = env_var_name_for_provider(provider);
                        // SAFETY: Executed once during process singleton initialization before worker tasks read keys.
                        unsafe {
                            std::env::set_var(&var, secret.trim());
                        }
                    }
                }
                let rss_db = RssDb::open(&data_dir.join("sip-rss.db"))?;
                let book_db = Arc::new(Mutex::new(BookDb::open(
                    &data_dir.join("sip-books.db"),
                    &data_dir,
                )?));
                let http = reqwest::Client::builder()
                    .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Sip/0.1 Chrome/131.0.0.0 Safari/537.36")
                    .http1_only()
                    .connect_timeout(std::time::Duration::from_secs(10))
                    .read_timeout(std::time::Duration::from_secs(15))
                    .timeout(std::time::Duration::from_secs(20))
                    .pool_idle_timeout(std::time::Duration::from_secs(15))
                    .tcp_keepalive(std::time::Duration::from_secs(30))
                    .gzip(true)
                    .no_brotli()
                    .build()?;
                let book_server = BookAssetServer::start(&rt, Arc::clone(&book_db), http.clone())?;
                // Reuse SubCast's default data directory so existing subscriptions,
                // downloaded ASR models, and transcripts work seamlessly without Keychain prompts.
                let subcast = Arc::new(CoreCtx::open(None)?);
                if let Ok(eff) = subcast_core::settings::load_effective(&subcast) {
                    if let Some(n) = eff["cliMaxConcurrency"].as_u64() {
                        subcast_core::agents::set_max_parallel(n as usize);
                    }
                }
                crate::transcript_history::install(&subcast.db.lock())?;
                let arc = Arc::new(SipState {
                    rt,
                    rss_db: Mutex::new(rss_db),
                    book_db,
                    book_server,
                    subcast,
                    tasks: Arc::new(Mutex::new(HashMap::new())),
                    streams: Arc::new(Mutex::new(HashMap::new())),
                    stream_statuses: Arc::new(Mutex::new(HashMap::new())),
                    translate_handles: Arc::new(Mutex::new(HashMap::new())),
                    local_keys: Mutex::new(local_keys),
                    http,
                    data_dir,
                });
                crate::obsidian_source::start_or_refresh_watcher(Arc::clone(&arc));
                crate::mcp_server::start_mcp_server(Arc::clone(&arc));
                Ok(arc)
            })
            .map(Arc::clone)
    }

    pub fn read_stream(&self, key: &str) -> String {
        self.streams.lock().get(key).cloned().unwrap_or_default()
    }

    pub fn read_stream_status(&self, key: &str) -> String {
        self.stream_statuses.lock().get(key).cloned().unwrap_or_default()
    }

    pub fn clear_stream(&self, key: &str) {
        self.streams.lock().remove(key);
        self.stream_statuses.lock().remove(key);
    }

    pub fn stream_sink(&self, stream_key: Option<&str>) -> LlmStreamSink {
        let key = stream_key.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        if let Some(ref k) = key {
            self.streams.lock().insert(k.clone(), String::new());
            self.stream_statuses.lock().remove(k);
        }
        LlmStreamSink {
            streams: Arc::clone(&self.streams),
            statuses: Arc::clone(&self.stream_statuses),
            key,
        }
    }

    pub fn set_local_api_key(&self, provider: &str, key: &str) -> Result<()> {
        let mut guard = self.local_keys.lock();
        let trimmed = key.trim();
        let var = env_var_name_for_provider(provider);
        if trimmed.is_empty() {
            guard.remove(provider);
            // SAFETY: Protected by local_keys mutex; only updates SUBCAST_API_KEY_* vars.
            unsafe {
                std::env::remove_var(&var);
            }
        } else {
            guard.insert(provider.to_string(), trimmed.to_string());
            // SAFETY: Protected by local_keys mutex; only updates SUBCAST_API_KEY_* vars.
            unsafe {
                std::env::set_var(&var, trimmed);
            }
        }
        save_local_keys_file(&self.data_dir, &guard)
    }

    pub fn update_task(
        &self,
        id: &str,
        kind: &str,
        stage: &str,
        progress: f64,
        message: impl Into<String>,
        done: bool,
        error: Option<String>,
    ) {
        let now = chrono::Utc::now().timestamp_millis();
        self.tasks.lock().insert(
            id.to_string(),
            TaskStatus {
                id: id.to_string(),
                kind: kind.to_string(),
                stage: stage.to_string(),
                progress: progress.clamp(0.0, 1.0),
                message: message.into(),
                done,
                error,
                updated_at: now,
            },
        );
    }

    pub fn list_tasks(&self) -> Vec<TaskStatus> {
        let now = chrono::Utc::now().timestamp_millis();
        let mut map = self.tasks.lock();
        // Prune completed tasks older than 30 seconds
        map.retain(|_, t| !t.done || now - t.updated_at < 30_000);
        let mut items: Vec<TaskStatus> = map.values().cloned().collect();
        items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        items
    }
}

pub struct TaskSink {
    pub tasks: Arc<Mutex<HashMap<String, TaskStatus>>>,
    pub task_id: String,
    pub kind: String,
}

impl ProgressSink for TaskSink {
    fn emit(&self, ev: ProgressEvent) {
        let now = chrono::Utc::now().timestamp_millis();
        let (stage, progress, message, done) = match ev {
            ProgressEvent::Asr {
                stage,
                progress,
                message,
                ..
            } => {
                let done = stage == "done";
                (
                    stage,
                    progress,
                    message.unwrap_or_else(|| "正在转写音频…".to_string()),
                    done,
                )
            }
            ProgressEvent::ModelDownload {
                id,
                received,
                total,
            } => {
                let prog = total
                    .filter(|t| *t > 0)
                    .map(|t| (received as f64 / t as f64).clamp(0.0, 1.0))
                    .unwrap_or(0.0);
                let mb = received as f64 / (1024.0 * 1024.0);
                let msg = match total {
                    Some(t) if t > 0 => format!(
                        "下载模型 {id}: {:.1} / {:.1} MB",
                        mb,
                        t as f64 / (1024.0 * 1024.0)
                    ),
                    _ => format!("下载模型 {id}: {:.1} MB", mb),
                };
                ("downloading".to_string(), prog, msg, false)
            }
            ProgressEvent::Download { progress, .. } => (
                "downloading".to_string(),
                progress.unwrap_or(0.0),
                "正在下载媒体…".to_string(),
                false,
            ),
            ProgressEvent::Info {
                stage,
                message,
                progress,
            } => {
                if stage == "running" && message.is_empty() {
                    return;
                }
                let prev_prog = self
                    .tasks
                    .lock()
                    .get(&self.task_id)
                    .map(|t| t.progress)
                    .unwrap_or(0.0);
                (stage, progress.unwrap_or(prev_prog), message, false)
            }
            _ => return,
        };
        self.tasks.lock().insert(
            self.task_id.clone(),
            TaskStatus {
                id: self.task_id.clone(),
                kind: self.kind.clone(),
                stage,
                progress,
                message,
                done,
                error: None,
                updated_at: now,
            },
        );
    }
}

/// Captures incremental LLM delta tokens and queue status (from both cloud APIs and local CLI agents) into SipState.
pub struct LlmStreamSink {
    streams: Arc<Mutex<HashMap<String, String>>>,
    statuses: Arc<Mutex<HashMap<String, String>>>,
    key: Option<String>,
}

impl ProgressSink for LlmStreamSink {
    fn emit(&self, event: ProgressEvent) {
        let Some(ref key) = self.key else {
            return;
        };
        match event {
            ProgressEvent::LlmDelta { delta, .. } if !delta.is_empty() => {
                self.statuses.lock().remove(key);
                self.streams
                    .lock()
                    .entry(key.clone())
                    .or_default()
                    .push_str(&delta);
            }
            ProgressEvent::Info { stage, message, .. } => {
                if stage == "queued" && !message.is_empty() {
                    self.statuses.lock().insert(key.clone(), message);
                } else if stage == "running" || message.is_empty() {
                    self.statuses.lock().remove(key);
                }
            }
            _ => {}
        }
    }
}
