/**
 * [INPUT]: depends on cosmic_text::fontdb, once_cell, parking_lot, serde, sha2, std::fs, and dirs
 * [OUTPUT]: exports SystemFontEntry, list_system_fonts(refresh), and resolve_system_font_path(id) for discovering, classifying, caching, and safely serving local/macOS fonts
 * [POS]: Native local font discovery & WKWebView loopback whitelist registry in ext/sip-native
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use cosmic_text::fontdb::{Database, Language, Source, Style};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemFontEntry {
    pub id: String,
    pub family: String,
    pub label: String,
    pub source: String,
    pub supports_cjk: bool,
    pub web_servable: bool,
}

struct CachedSystemFonts {
    entries: Vec<SystemFontEntry>,
    paths: HashMap<String, PathBuf>,
}

static SYSTEM_FONT_CACHE: Lazy<Mutex<Option<CachedSystemFonts>>> = Lazy::new(|| Mutex::new(None));

const HIDDEN_OR_SYMBOL_FAMILIES: &[&str] = &[
    "LastResort",
    "Apple Braille",
    "Apple Color Emoji",
    "Webdings",
    "Wingdings",
    "Wingdings 2",
    "Wingdings 3",
    "Zapf Dingbats",
    "Apple Symbols",
    "Bodoni Ornaments",
    "Symbol",
    "System Font",
    "MT Extra",
];

const KNOWN_CJK_FAMILY_KEYWORDS: &[&str] = &[
    "SC",
    "TC",
    "CJK",
    "Songti",
    "Kaiti",
    "Heiti",
    "Fangsong",
    "PingFang",
    "Hiragino",
    "Yuanti",
    "Xingkai",
    "Weibei",
    "Lantinghei",
    "Libian",
    "Hannotate",
    "HanziPen",
    "Wawati",
    "Baoli",
    "LingWai",
    "Yuppy",
    "STSong",
    "STKaiti",
    "STFangsong",
    "STHeiti",
    "JinKai",
    "WenKai",
    "Tsanger",
    "Source Han",
    "Noto Serif CJK",
    "Noto Sans CJK",
    "Alibaba",
    "MiSans",
    "HarmonyOS",
    "Microsoft YaHei",
    "YaHei",
    "DengXian",
    "YouYuan",
    "SimHei",
    "SimSun",
    "KaiTi",
    "FangSong",
];

fn hash_family_id(family: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(family.as_bytes());
    let hex_str = hex::encode(hasher.finalize());
    format!("sys-{}", &hex_str[..12])
}

fn is_hidden_or_symbol_family(family: &str) -> bool {
    let f = family.trim();
    if f.is_empty() || f.starts_with('.') {
        return true;
    }
    HIDDEN_OR_SYMBOL_FAMILIES
        .iter()
        .any(|blocked| f.eq_ignore_ascii_case(blocked))
}

fn has_cjk_char(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{4E00}'..='\u{9FFF}').contains(&c)
            || ('\u{3400}'..='\u{4DBF}').contains(&c)
            || ('\u{3040}'..='\u{30FF}').contains(&c)
            || ('\u{AC00}'..='\u{D7AF}').contains(&c)
    })
}

fn is_cjk_language(lang: Language) -> bool {
    matches!(
        lang,
        Language::Chinese_PeoplesRepublicOfChina
            | Language::Chinese_Singapore
            | Language::Chinese_Taiwan
            | Language::Chinese_HongKongSAR
            | Language::Chinese_MacaoSAR
            | Language::Japanese_Japan
            | Language::Korean_Korea
    )
}

fn resolve_canonical_family(families: &[(String, Language)]) -> Option<String> {
    if families.is_empty() {
        return None;
    }
    if let Some((name, _)) = families
        .iter()
        .find(|(n, lang)| *lang == Language::English_UnitedStates && !n.trim().is_empty())
    {
        return Some(name.trim().to_string());
    }
    if let Some((name, _)) = families
        .iter()
        .find(|(n, _)| !n.trim().is_empty() && n.is_ascii())
    {
        return Some(name.trim().to_string());
    }
    families
        .iter()
        .map(|(n, _)| n.trim())
        .find(|n| !n.is_empty())
        .map(str::to_string)
}

fn resolve_localized_label(families: &[(String, Language)], canonical: &str) -> String {
    for target in [
        Language::Chinese_PeoplesRepublicOfChina,
        Language::Chinese_Singapore,
    ] {
        if let Some((name, _)) = families
            .iter()
            .find(|(n, lang)| *lang == target && !n.trim().is_empty())
        {
            return name.trim().to_string();
        }
    }
    for target in [
        Language::Chinese_Taiwan,
        Language::Chinese_HongKongSAR,
        Language::Chinese_MacaoSAR,
    ] {
        if let Some((name, _)) = families
            .iter()
            .find(|(n, lang)| *lang == target && !n.trim().is_empty())
        {
            return name.trim().to_string();
        }
    }
    if let Some((name, _)) = families
        .iter()
        .find(|(n, _)| !n.trim().is_empty() && has_cjk_char(n))
    {
        return name.trim().to_string();
    }
    canonical.to_string()
}

fn classify_font_source(path: &Path, user_fonts_dir: Option<&Path>) -> String {
    let in_user_dir = user_fonts_dir.is_some_and(|dir| path.starts_with(dir));
    let in_local_lib = path.starts_with(Path::new("/Library/Fonts"));
    if !in_user_dir && !in_local_lib {
        return "system".to_string();
    }
    let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    if resolved.starts_with(Path::new("/System/Library/Fonts")) {
        "system".to_string()
    } else {
        "user".to_string()
    }
}

fn is_web_servable_ext(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(ext.as_str(), "ttf" | "otf" | "woff" | "woff2")
}

/// Checks SFNT OS/2 `ulUnicodeRange2` bit 27 (Unicode Range bit 59: CJK Unified Ideographs).
/// Fails closed (`false`) on non-SFNT files, WOFF/WOFF2, or truncated headers.
fn sfnt_has_cjk_bit(path: &Path) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut header = [0u8; 12];
    if file.read_exact(&mut header).is_err() {
        return false;
    }
    let sfnt_ver = &header[0..4];
    if sfnt_ver != [0x00, 0x01, 0x00, 0x00] && sfnt_ver != b"OTTO" && sfnt_ver != b"true" {
        return false;
    }
    let num_tables = u16::from_be_bytes([header[4], header[5]]) as usize;
    if num_tables == 0 || num_tables > 256 {
        return false;
    }
    let mut dir_buf = vec![0u8; num_tables * 16];
    if file.read_exact(&mut dir_buf).is_err() {
        return false;
    }
    for chunk in dir_buf.chunks_exact(16) {
        if &chunk[0..4] == b"OS/2" {
            let offset = u32::from_be_bytes([chunk[8], chunk[9], chunk[10], chunk[11]]) as u64;
            let len = u32::from_be_bytes([chunk[12], chunk[13], chunk[14], chunk[15]]) as u64;
            if len < 50 {
                return false;
            }
            if file.seek(SeekFrom::Start(offset + 46)).is_err() {
                return false;
            }
            let mut range2 = [0u8; 4];
            if file.read_exact(&mut range2).is_err() {
                return false;
            }
            let val = u32::from_be_bytes(range2);
            return (val & (1 << 27)) != 0;
        }
    }
    false
}

fn family_matches_cjk_keyword(family: &str) -> bool {
    KNOWN_CJK_FAMILY_KEYWORDS.iter().any(|kw| {
        if kw.len() <= 3 {
            // Avoid matching "SC" inside unrelated words like "Script" or "School"
            family
                .split(|c: char| !c.is_alphanumeric())
                .any(|tok| tok == *kw)
        } else {
            family.contains(kw)
        }
    })
}

#[derive(Clone)]
struct FaceCandidate {
    entry: SystemFontEntry,
    path: Option<PathBuf>,
    is_normal_style: bool,
    weight_dist: i32,
}

fn prefer_candidate(a: &FaceCandidate, b: &FaceCandidate) -> bool {
    // Higher tuple wins
    let key_a = (
        a.is_normal_style,
        a.entry.web_servable,
        -(a.weight_dist),
        a.entry.source == "user",
    );
    let key_b = (
        b.is_normal_style,
        b.entry.web_servable,
        -(b.weight_dist),
        b.entry.source == "user",
    );
    key_a > key_b
}

pub fn scan_system_fonts() -> (Vec<SystemFontEntry>, HashMap<String, PathBuf>) {
    let mut db = Database::new();
    db.load_system_fonts();
    #[cfg(target_os = "windows")]
    let user_fonts_dir = dirs::data_local_dir().map(|d| d.join("Microsoft").join("Windows").join("Fonts"));
    #[cfg(not(target_os = "windows"))]
    let user_fonts_dir = dirs::home_dir().map(|h| h.join("Library").join("Fonts"));
    let mut by_family: HashMap<String, FaceCandidate> = HashMap::new();

    for face in db.faces() {
        let Some(family) = resolve_canonical_family(&face.families) else {
            continue;
        };
        if is_hidden_or_symbol_family(&family) {
            continue;
        }
        let label = resolve_localized_label(&face.families, &family);
        let path_opt = match &face.source {
            Source::File(p) | Source::SharedFile(p, _) => Some(p.clone()),
            Source::Binary(_) => None,
        };
        let source = path_opt
            .as_deref()
            .map(|p| classify_font_source(p, user_fonts_dir.as_deref()))
            .unwrap_or_else(|| "system".to_string());
        let web_servable = path_opt.as_deref().is_some_and(is_web_servable_ext);
        let has_lang_or_char = face
            .families
            .iter()
            .any(|(n, lang)| is_cjk_language(*lang) || has_cjk_char(n));
        let supports_cjk = has_lang_or_char
            || family_matches_cjk_keyword(&family)
            || (web_servable && path_opt.as_deref().is_some_and(sfnt_has_cjk_bit));

        let cand = FaceCandidate {
            entry: SystemFontEntry {
                id: hash_family_id(&family),
                family: family.clone(),
                label,
                source,
                supports_cjk,
                web_servable,
            },
            path: if web_servable { path_opt } else { None },
            is_normal_style: face.style == Style::Normal,
            weight_dist: (face.weight.0 as i32 - 400).abs(),
        };

        if let Some(existing) = by_family.get_mut(&family) {
            let merged_cjk = existing.entry.supports_cjk || cand.entry.supports_cjk;
            let chinese_label = if existing.entry.label != existing.entry.family {
                existing.entry.label.clone()
            } else {
                cand.entry.label.clone()
            };
            let merged_source = if existing.entry.source == "user" || cand.entry.source == "user" {
                "user".to_string()
            } else {
                "system".to_string()
            };
            if prefer_candidate(&cand, existing) {
                *existing = cand;
            }
            existing.entry.supports_cjk = merged_cjk;
            existing.entry.label = chinese_label;
            existing.entry.source = merged_source;
        } else {
            by_family.insert(family, cand);
        }
    }

    let mut entries: Vec<SystemFontEntry> = Vec::with_capacity(by_family.len());
    let mut paths: HashMap<String, PathBuf> = HashMap::new();
    for (_, cand) in by_family {
        if cand.entry.web_servable {
            if let Some(p) = cand.path {
                paths.insert(cand.entry.id.clone(), p);
            }
        }
        entries.push(cand.entry);
    }

    entries.sort_by(|a, b| {
        (a.source != "user")
            .cmp(&(b.source != "user"))
            .then_with(|| (!a.supports_cjk).cmp(&(!b.supports_cjk)))
            .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
            .then_with(|| a.family.cmp(&b.family))
    });

    (entries, paths)
}

fn ensure_cache<'a>(guard: &'a mut Option<CachedSystemFonts>, refresh: bool) -> &'a CachedSystemFonts {
    if refresh || guard.is_none() {
        let (entries, paths) = scan_system_fonts();
        *guard = Some(CachedSystemFonts { entries, paths });
    }
    guard.as_ref().expect("system font cache initialized")
}

pub fn list_system_fonts(refresh: bool) -> Vec<SystemFontEntry> {
    let mut guard = SYSTEM_FONT_CACHE.lock();
    ensure_cache(&mut guard, refresh).entries.clone()
}

pub fn resolve_system_font_path(font_id: &str) -> Option<PathBuf> {
    let mut guard = SYSTEM_FONT_CACHE.lock();
    ensure_cache(&mut guard, false).paths.get(font_id).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_hidden_and_symbol_families() {
        assert!(is_hidden_or_symbol_family(".SF NS"));
        assert!(is_hidden_or_symbol_family(".PingFang SC"));
        assert!(is_hidden_or_symbol_family("LastResort"));
        assert!(is_hidden_or_symbol_family("Apple Braille"));
        assert!(is_hidden_or_symbol_family("Apple Color Emoji"));
        assert!(!is_hidden_or_symbol_family("TsangerJinKai02"));
        assert!(!is_hidden_or_symbol_family("PingFang SC"));
    }

    #[test]
    fn prefers_normal_style_web_servable_regular_weight() {
        let bold_italic = FaceCandidate {
            entry: SystemFontEntry {
                id: "sys-1".into(),
                family: "Demo".into(),
                label: "Demo".into(),
                source: "user".into(),
                supports_cjk: true,
                web_servable: true,
            },
            path: Some(PathBuf::from("/tmp/Demo-BoldItalic.ttf")),
            is_normal_style: false,
            weight_dist: 300,
        };
        let regular = FaceCandidate {
            entry: SystemFontEntry {
                id: "sys-1".into(),
                family: "Demo".into(),
                label: "Demo".into(),
                source: "user".into(),
                supports_cjk: true,
                web_servable: true,
            },
            path: Some(PathBuf::from("/tmp/Demo-Regular.ttf")),
            is_normal_style: true,
            weight_dist: 0,
        };
        assert!(prefer_candidate(&regular, &bold_italic));
        assert!(!prefer_candidate(&bold_italic, &regular));
    }

    #[test]
    fn cjk_keyword_check_avoids_false_positives() {
        assert!(family_matches_cjk_keyword("PingFang SC"));
        assert!(family_matches_cjk_keyword("TsangerJinKai02"));
        assert!(!family_matches_cjk_keyword("Brush Script MT"));
    }

    #[test]
    fn macos_scan_returns_clean_cjk_fonts() {
        let fonts = list_system_fonts(false);
        assert!(!fonts.is_empty(), "expected at least one system font on macOS");
        assert!(
            fonts.iter().all(|f| !f.family.starts_with('.')),
            "hidden dot-prefixed fonts must be excluded"
        );
        assert!(
            fonts.iter().any(|f| f.family == "PingFang SC" || f.family == "Songti SC"),
            "expected standard macOS Chinese font in scan results"
        );
    }
}
