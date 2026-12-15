/**
 * [INPUT]: 内嵌压缩霞鹜文楷 (wenkai.ttf.gz)、flate2、sha2、tokio 与 reqwest。
 * [OUTPUT]: 提供默认内置字体字节，以及四套可选内置字体的按需镜像下载、SHA-256 校验与永久本地缓存。
 * [POS]: Sip 统一内置字体资产源，供 book_server、card_art 与原生字体注册共享单副本。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use anyhow::{Result, anyhow, ensure};
use flate2::read::GzDecoder;
use once_cell::sync::{Lazy, OnceCell};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

static WENKAI_TTF_GZ: &[u8] = include_bytes!("../assets/fonts/wenkai.ttf.gz");
static WENKAI_TTF_RAW: OnceCell<Vec<u8>> = OnceCell::new();

#[derive(Clone, Copy, Debug)]
pub struct BuiltinFontSpec {
    pub id: &'static str,
    pub short_key: &'static str,
    pub file_name: &'static str,
    pub mime: &'static str,
    pub sha256: &'static str,
    pub is_sfnt: bool,
}

pub const OPTIONAL_BUILTIN_FONTS: &[BuiltinFontSpec] = &[
    BuiltinFontSpec {
        id: "Noto Serif SC",
        short_key: "serif",
        file_name: "notoserif.otf",
        mime: "font/otf",
        sha256: "76ac5c8557f5ffa86bd5ebf3c3ae3d78793346b4e90b20566aa10f58396f63c0",
        is_sfnt: true,
    },
    BuiltinFontSpec {
        id: "Noto Sans SC",
        short_key: "sans",
        file_name: "notosans.otf",
        mime: "font/otf",
        sha256: "065c213babb188b271c551efdddeb67e0de7b20b65368335fbf044ca2cf95ab4",
        is_sfnt: true,
    },
    BuiltinFontSpec {
        id: "Zhuque Fangsong",
        short_key: "zhuque",
        file_name: "zhuque.woff2",
        mime: "font/woff2",
        sha256: "73148a952a35fca9307b18ec93d4a7bc8a185e82d02f4bcd19e4fa78dbec8f02",
        is_sfnt: false,
    },
    BuiltinFontSpec {
        id: "Smiley Sans",
        short_key: "smiley",
        file_name: "smiley.ttf",
        mime: "font/ttf",
        sha256: "b447d7e781f08bc95c4c9f23ba71ed2b8ebb639aa7184485c71c4ca5afcd25c4",
        is_sfnt: true,
    },
];

static FONT_LOCKS: Lazy<parking_lot::Mutex<HashMap<&'static str, Arc<tokio::sync::Mutex<()>>>>> =
    Lazy::new(|| parking_lot::Mutex::new(HashMap::new()));

pub fn wenkai_ttf_gz() -> &'static [u8] {
    WENKAI_TTF_GZ
}

pub fn wenkai_ttf_bytes() -> &'static [u8] {
    WENKAI_TTF_RAW
        .get_or_init(|| {
            let mut dec = GzDecoder::new(WENKAI_TTF_GZ);
            let mut out = Vec::with_capacity(4_400_000);
            let _ = dec.read_to_end(&mut out);
            out
        })
        .as_slice()
}

pub fn resolve_spec(key: &str) -> Option<&'static BuiltinFontSpec> {
    let trimmed = key.trim();
    OPTIONAL_BUILTIN_FONTS.iter().find(|s| {
        s.id.eq_ignore_ascii_case(trimmed)
            || s.short_key.eq_ignore_ascii_case(trimmed)
            || s.file_name.eq_ignore_ascii_case(trimmed)
    })
}

pub fn builtin_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("fonts").join("builtin")
}

pub fn cached_path(data_dir: &Path, key: &str) -> Option<(PathBuf, &'static BuiltinFontSpec)> {
    let spec = resolve_spec(key)?;
    let path = builtin_dir(data_dir).join(spec.file_name);
    if path.is_file() && path.metadata().is_ok_and(|m| m.len() > 10_000) {
        Some((path, spec))
    } else {
        None
    }
}

pub fn cached_sfnt_paths(data_dir: &Path) -> Vec<PathBuf> {
    OPTIONAL_BUILTIN_FONTS
        .iter()
        .filter(|s| s.is_sfnt)
        .filter_map(|s| {
            let p = builtin_dir(data_dir).join(s.file_name);
            p.is_file().then_some(p)
        })
        .collect()
}

pub fn status_json(data_dir: &Path) -> Value {
    let mut map = serde_json::Map::new();
    for spec in OPTIONAL_BUILTIN_FONTS {
        let cached = cached_path(data_dir, spec.id).is_some();
        map.insert(
            spec.id.to_string(),
            json!({
                "cached": cached,
                "file": spec.file_name,
                "urlPath": format!("/fonts/{}", spec.file_name),
            }),
        );
    }
    Value::Object(map)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub async fn ensure_font(
    data_dir: &Path,
    http: &reqwest::Client,
    key: &str,
) -> Result<(PathBuf, &'static BuiltinFontSpec)> {
    let spec = resolve_spec(key).ok_or_else(|| anyhow!("未知内置字体：{key}"))?;
    if let Some((path, _)) = cached_path(data_dir, spec.id) {
        return Ok((path, spec));
    }

    let lock = {
        let mut map = FONT_LOCKS.lock();
        Arc::clone(
            map.entry(spec.file_name)
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
        )
    };
    let _guard = lock.lock().await;

    if let Some((path, _)) = cached_path(data_dir, spec.id) {
        return Ok((path, spec));
    }

    let dir = builtin_dir(data_dir);
    tokio::fs::create_dir_all(&dir).await?;
    let dest = dir.join(spec.file_name);
    let mirrors = [
        format!(
            "https://cdn.jsdelivr.net/gh/joeseesun/sip@v0.3.1/ext/sip-native/assets/fonts/{}",
            spec.file_name
        ),
        format!(
            "https://raw.githubusercontent.com/joeseesun/sip/v0.3.1/ext/sip-native/assets/fonts/{}",
            spec.file_name
        ),
    ];

    let mut last_err = anyhow!("下载字体失败");
    for url in mirrors {
        let resp = match http.get(&url).timeout(Duration::from_secs(30)).send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                last_err = anyhow!("下载字体返回 HTTP {}", r.status());
                continue;
            }
            Err(e) => {
                last_err = anyhow!("下载字体网络错误：{e}");
                continue;
            }
        };
        let bytes = match resp.bytes().await {
            Ok(b) => b,
            Err(e) => {
                last_err = anyhow!("读取字体响应失败：{e}");
                continue;
            }
        };
        let actual_hash = sha256_hex(&bytes);
        if actual_hash != spec.sha256 {
            last_err = anyhow!("字体校验失败（{}）", spec.file_name);
            continue;
        }
        let tmp = dir.join(format!("{}.{}.tmp", spec.file_name, std::process::id()));
        tokio::fs::write(&tmp, &bytes).await?;
        tokio::fs::rename(&tmp, &dest).await?;
        return Ok((dest, spec));
    }

    ensure!(dest.is_file(), "{last_err}");
    Ok((dest, spec))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wenkai_decompresses_cleanly() {
        let raw = wenkai_ttf_bytes();
        assert!(raw.len() > 3_000_000);
        assert_eq!(&raw[0..4], &[0x00, 0x01, 0x00, 0x00]);
    }

    #[test]
    fn optional_specs_resolve_by_all_aliases() {
        assert_eq!(resolve_spec("Noto Serif SC").unwrap().file_name, "notoserif.otf");
        assert_eq!(resolve_spec("serif").unwrap().file_name, "notoserif.otf");
        assert_eq!(resolve_spec("notosans.otf").unwrap().id, "Noto Sans SC");
        assert_eq!(resolve_spec("Zhuque Fangsong").unwrap().short_key, "zhuque");
        assert_eq!(resolve_spec("smiley").unwrap().file_name, "smiley.ttf");
    }
}
