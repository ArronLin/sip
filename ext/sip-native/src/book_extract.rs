/**
 * [INPUT]: depends on book_db::BookItem, state::SipState, flate2, roxmltree, urlencoding, once_cell, parking_lot
 * [OUTPUT]: exports EmbeddedBookMeta, extract_embedded_book_meta, save_extracted_cover, and backfill_missing_covers
 * [POS]: Zero-extra-dependency native EPUB/CBZ embedded metadata & cover extractor used during local import and bookshelf self-healing
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
use crate::book_db::BookItem;
use crate::state::SipState;
use flate2::read::DeflateDecoder;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;

const MAX_ZIP_ENTRY_UNCOMPRESSED: usize = 20 * 1024 * 1024; // 20 MB guard against zip bombs
const MIN_COVER_BYTES: usize = 120;
const MAX_BACKFILL_PER_CALL: usize = 60;

static NO_COVER_CACHE: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));

#[derive(Debug, Default)]
pub struct EmbeddedBookMeta {
    pub title: Option<String>,
    pub author: Option<String>,
    pub language: Option<String>,
    pub publisher: Option<String>,
    pub description: Option<String>,
    pub cover_bytes: Option<Vec<u8>>,
    pub cover_ext: Option<&'static str>,
}

// ── Minimal Pure-Rust ZIP Reader (Stored + Deflate via flate2) ───────────────

#[derive(Clone, Debug)]
struct ZipEntryMeta {
    name: String,
    compression_method: u16,
    compressed_size: usize,
    uncompressed_size: usize,
    local_header_offset: usize,
}

struct MiniZip<'a> {
    data: &'a [u8],
    entries: Vec<ZipEntryMeta>,
    by_exact: HashMap<String, usize>,
    by_lower: HashMap<String, usize>,
}

fn read_u16_le(buf: &[u8], off: usize) -> Option<u16> {
    let b = buf.get(off..off + 2)?;
    Some(u16::from_le_bytes([b[0], b[1]]))
}

fn read_u32_le(buf: &[u8], off: usize) -> Option<u32> {
    let b = buf.get(off..off + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

impl<'a> MiniZip<'a> {
    fn parse(data: &'a [u8]) -> Option<Self> {
        if data.len() < 22 {
            return None;
        }
        // Locate End of Central Directory (EOCD: 0x06054b50) scanning backwards
        let min_pos = data.len().saturating_sub(65535 + 22);
        let mut eocd_pos = None;
        let mut i = data.len() - 22;
        loop {
            if read_u32_le(data, i) == Some(0x0605_4b50) {
                let comment_len = read_u16_le(data, i + 20)? as usize;
                if i + 22 + comment_len == data.len() {
                    eocd_pos = Some(i);
                    break;
                }
            }
            if i == min_pos {
                break;
            }
            i -= 1;
        }
        let eocd = eocd_pos?;
        let cd_size = read_u32_le(data, eocd + 12)? as usize;
        let cd_offset = read_u32_le(data, eocd + 16)? as usize;
        let cd_end = cd_offset.checked_add(cd_size)?;
        if cd_end > data.len() {
            return None;
        }

        let mut entries = Vec::new();
        let mut by_exact = HashMap::new();
        let mut by_lower = HashMap::new();
        let mut pos = cd_offset;
        while pos + 46 <= cd_end {
            if read_u32_le(data, pos) != Some(0x0201_4b50) {
                break;
            }
            let compression_method = read_u16_le(data, pos + 10)?;
            let compressed_size = read_u32_le(data, pos + 20)? as usize;
            let uncompressed_size = read_u32_le(data, pos + 24)? as usize;
            let name_len = read_u16_le(data, pos + 28)? as usize;
            let extra_len = read_u16_le(data, pos + 30)? as usize;
            let comment_len = read_u16_le(data, pos + 32)? as usize;
            let local_header_offset = read_u32_le(data, pos + 42)? as usize;

            let name_start = pos + 46;
            let name_end = name_start.checked_add(name_len)?;
            let next_pos = name_end.checked_add(extra_len)?.checked_add(comment_len)?;
            if next_pos > cd_end {
                break;
            }
            let raw_name = String::from_utf8_lossy(&data[name_start..name_end]);
            let norm_name = normalize_zip_path(&raw_name);
            let idx = entries.len();
            entries.push(ZipEntryMeta {
                name: norm_name.clone(),
                compression_method,
                compressed_size,
                uncompressed_size,
                local_header_offset,
            });
            by_lower.entry(norm_name.to_ascii_lowercase()).or_insert(idx);
            by_exact.entry(norm_name).or_insert(idx);
            pos = next_pos;
        }

        Some(Self {
            data,
            entries,
            by_exact,
            by_lower,
        })
    }

    fn read_index(&self, idx: usize) -> Option<Vec<u8>> {
        let e = self.entries.get(idx)?;
        if e.uncompressed_size > MAX_ZIP_ENTRY_UNCOMPRESSED
            || e.compressed_size > MAX_ZIP_ENTRY_UNCOMPRESSED
        {
            return None;
        }
        let off = e.local_header_offset;
        if read_u32_le(self.data, off) != Some(0x0403_4b50) {
            return None;
        }
        let name_len = read_u16_le(self.data, off + 26)? as usize;
        let extra_len = read_u16_le(self.data, off + 28)? as usize;
        let data_start = off.checked_add(30)?.checked_add(name_len)?.checked_add(extra_len)?;
        let data_end = data_start.checked_add(e.compressed_size)?;
        let slice = self.data.get(data_start..data_end)?;

        match e.compression_method {
            0 => Some(slice.to_vec()),
            8 => {
                let mut decoder = DeflateDecoder::new(slice);
                let mut out = Vec::with_capacity(e.uncompressed_size.min(1024 * 1024));
                let mut limited = decoder.by_ref().take((MAX_ZIP_ENTRY_UNCOMPRESSED + 1) as u64);
                limited.read_to_end(&mut out).ok()?;
                if out.len() > MAX_ZIP_ENTRY_UNCOMPRESSED {
                    return None;
                }
                Some(out)
            }
            _ => None,
        }
    }

    fn read_entry(&self, path: &str) -> Option<Vec<u8>> {
        let norm = normalize_zip_path(path);
        if let Some(&idx) = self.by_exact.get(&norm) {
            return self.read_index(idx);
        }
        if let Some(&idx) = self.by_lower.get(&norm.to_ascii_lowercase()) {
            return self.read_index(idx);
        }
        None
    }
}

fn normalize_zip_path(raw: &str) -> String {
    let stripped = raw
        .split('#')
        .next()
        .unwrap_or(raw)
        .split('?')
        .next()
        .unwrap_or(raw);
    let decoded = urlencoding::decode(stripped)
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| stripped.to_string());
    let replaced = decoded.replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    for seg in replaced.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

fn resolve_relative_zip_path(base_file: &str, href: &str) -> String {
    let trimmed = href.trim();
    if trimmed.starts_with('/') {
        return normalize_zip_path(trimmed);
    }
    let dir = match base_file.rfind('/') {
        Some(pos) => &base_file[..pos],
        None => "",
    };
    if dir.is_empty() {
        normalize_zip_path(trimmed)
    } else {
        normalize_zip_path(&format!("{dir}/{trimmed}"))
    }
}

// ── Image & Text Helpers ─────────────────────────────────────────────────────

fn detect_raster_image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < MIN_COVER_BYTES {
        return None;
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else {
        None
    }
}

fn is_raster_image_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".png")
        || lower.ends_with(".webp")
        || lower.ends_with(".gif")
}

fn is_raster_media_type(mt: &str) -> bool {
    let lower = mt.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "image/jpeg" | "image/jpg" | "image/png" | "image/webp" | "image/gif"
    )
}

fn strip_simple_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn contains_cjk(s: &str) -> bool {
    s.chars()
        .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c) || ('\u{3400}'..='\u{4dbf}').contains(&c))
}

fn find_img_href_in_xhtml(xhtml: &str) -> Option<String> {
    // Try XML parser first
    if let Ok(doc) = roxmltree::Document::parse(xhtml) {
        for node in doc.descendants() {
            let tag = node.tag_name().name();
            if tag.eq_ignore_ascii_case("img") {
                if let Some(src) = node.attribute("src").filter(|s| !s.trim().is_empty()) {
                    return Some(src.trim().to_string());
                }
            } else if tag.eq_ignore_ascii_case("image") {
                for attr in node.attributes() {
                    if attr.name().eq_ignore_ascii_case("href") && !attr.value().trim().is_empty() {
                        return Some(attr.value().trim().to_string());
                    }
                }
            }
        }
    }
    // Lightweight fallback scan for non-strict HTML
    let lower = xhtml.to_ascii_lowercase();
    for needle in ["src=\"", "src='", "href=\"", "href='"] {
        let mut start = 0;
        while let Some(pos) = lower[start..].find(needle) {
            let quote = needle.as_bytes()[needle.len() - 1] as char;
            let val_start = start + pos + needle.len();
            if let Some(end_rel) = xhtml[val_start..].find(quote) {
                let candidate = xhtml[val_start..val_start + end_rel].trim();
                if is_raster_image_name(candidate) {
                    return Some(candidate.to_string());
                }
                start = val_start + end_rel + 1;
            } else {
                break;
            }
        }
    }
    None
}

// ── EPUB Embedded Metadata & Cover Extractor ─────────────────────────────────

struct OpfManifestItem {
    id: String,
    href: String,
    media_type: String,
    properties: String,
}

fn extract_epub_embedded_meta(bytes: &[u8]) -> EmbeddedBookMeta {
    let mut meta = EmbeddedBookMeta::default();
    let Some(zip) = MiniZip::parse(bytes) else {
        return meta;
    };

    // 1. Locate OPF via META-INF/container.xml, fallback to first *.opf in archive
    let opf_path = zip
        .read_entry("META-INF/container.xml")
        .and_then(|raw| String::from_utf8(raw).ok())
        .and_then(|xml| {
            let doc = roxmltree::Document::parse(&xml).ok()?;
            doc.descendants()
                .find(|n| n.tag_name().name() == "rootfile")
                .and_then(|n| n.attribute("full-path"))
                .map(normalize_zip_path)
        })
        .or_else(|| {
            zip.entries
                .iter()
                .find(|e| e.name.to_ascii_lowercase().ends_with(".opf"))
                .map(|e| e.name.clone())
        });

    let Some(opf_path) = opf_path else {
        // Still try fallback cover.* in root
        try_fallback_cover_in_zip(&zip, &mut meta);
        return meta;
    };

    let Some(opf_bytes) = zip.read_entry(&opf_path) else {
        try_fallback_cover_in_zip(&zip, &mut meta);
        return meta;
    };
    let opf_xml = String::from_utf8_lossy(&opf_bytes);
    let Ok(doc) = roxmltree::Document::parse(&opf_xml) else {
        try_fallback_cover_in_zip(&zip, &mut meta);
        return meta;
    };

    // 2. Parse <metadata>
    let mut creators: Vec<String> = Vec::new();
    let mut meta_cover_id: Option<String> = None;

    if let Some(metadata_node) = doc
        .descendants()
        .find(|n| n.tag_name().name().eq_ignore_ascii_case("metadata"))
    {
        for child in metadata_node.children().filter(|n| n.is_element()) {
            let name = child.tag_name().name();
            if name.eq_ignore_ascii_case("title") {
                if meta.title.is_none() {
                    if let Some(t) = child.text().map(str::trim).filter(|s| !s.is_empty()) {
                        meta.title = Some(t.to_string());
                    }
                }
            } else if name.eq_ignore_ascii_case("creator") {
                if let Some(a) = child.text().map(str::trim).filter(|s| !s.is_empty()) {
                    if !creators.iter().any(|x| x == a) {
                        creators.push(a.to_string());
                    }
                }
            } else if name.eq_ignore_ascii_case("language") {
                if meta.language.is_none() {
                    if let Some(l) = child.text().map(str::trim).filter(|s| !s.is_empty()) {
                        meta.language = Some(l.to_string());
                    }
                }
            } else if name.eq_ignore_ascii_case("publisher") {
                if meta.publisher.is_none() {
                    if let Some(p) = child.text().map(str::trim).filter(|s| !s.is_empty()) {
                        meta.publisher = Some(p.to_string());
                    }
                }
            } else if name.eq_ignore_ascii_case("description") {
                if meta.description.is_none() {
                    if let Some(d) = child.text().map(strip_simple_html).filter(|s| !s.is_empty()) {
                        meta.description = Some(d.chars().take(360).collect());
                    }
                }
            } else if name.eq_ignore_ascii_case("meta") {
                if child
                    .attribute("name")
                    .is_some_and(|v| v.eq_ignore_ascii_case("cover"))
                {
                    if let Some(c) = child.attribute("content").map(str::trim).filter(|s| !s.is_empty())
                    {
                        meta_cover_id = Some(c.to_string());
                    }
                }
            }
        }
    }

    if !creators.is_empty() {
        let sep = if creators.iter().any(|c| contains_cjk(c)) {
            "、"
        } else {
            ", "
        };
        meta.author = Some(creators.join(sep));
    }

    // 3. Parse <manifest>
    let mut manifest: Vec<OpfManifestItem> = Vec::new();
    if let Some(manifest_node) = doc
        .descendants()
        .find(|n| n.tag_name().name().eq_ignore_ascii_case("manifest"))
    {
        for item in manifest_node
            .children()
            .filter(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("item"))
        {
            let id = item.attribute("id").unwrap_or("").trim().to_string();
            let href = item.attribute("href").unwrap_or("").trim().to_string();
            let media_type = item.attribute("media-type").unwrap_or("").trim().to_string();
            let properties = item.attribute("properties").unwrap_or("").trim().to_string();
            if !href.is_empty() {
                manifest.push(OpfManifestItem {
                    id,
                    href,
                    media_type,
                    properties,
                });
            }
        }
    }

    // 4. Locate cover image via 5-tier fallback
    let mut image_candidates: Vec<String> = Vec::new();
    let mut xhtml_candidates: Vec<String> = Vec::new();

    // Tier 1: EPUB 3 properties="cover-image"
    for item in &manifest {
        if item
            .properties
            .split_whitespace()
            .any(|p| p.eq_ignore_ascii_case("cover-image"))
        {
            image_candidates.push(resolve_relative_zip_path(&opf_path, &item.href));
        }
    }

    // Tier 2: EPUB 2 <meta name="cover" content="...">
    if let Some(ref cover_ref) = meta_cover_id {
        if let Some(item) = manifest
            .iter()
            .find(|i| i.id == *cover_ref || i.href == *cover_ref)
        {
            let resolved = resolve_relative_zip_path(&opf_path, &item.href);
            if is_raster_media_type(&item.media_type) || is_raster_image_name(&item.href) {
                image_candidates.push(resolved);
            } else {
                xhtml_candidates.push(resolved);
            }
        } else if is_raster_image_name(cover_ref) {
            image_candidates.push(resolve_relative_zip_path(&opf_path, cover_ref));
        }
    }

    // Tier 3: Manifest image item whose id or filename contains "cover"
    for item in &manifest {
        let is_img = is_raster_media_type(&item.media_type) || is_raster_image_name(&item.href);
        if is_img
            && (item.id.to_ascii_lowercase().contains("cover")
                || item.href.to_ascii_lowercase().contains("cover"))
        {
            image_candidates.push(resolve_relative_zip_path(&opf_path, &item.href));
        }
    }

    // Tier 4: <guide><reference type="cover" href="..."/></guide> or first spine item if named cover/titlepage
    if let Some(guide) = doc
        .descendants()
        .find(|n| n.tag_name().name().eq_ignore_ascii_case("guide"))
    {
        for reference in guide
            .children()
            .filter(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("reference"))
        {
            if reference
                .attribute("type")
                .is_some_and(|t| t.eq_ignore_ascii_case("cover"))
            {
                if let Some(href) = reference.attribute("href") {
                    let resolved = resolve_relative_zip_path(&opf_path, href);
                    if is_raster_image_name(&resolved) {
                        image_candidates.push(resolved);
                    } else {
                        xhtml_candidates.push(resolved);
                    }
                }
            }
        }
    }
    if let Some(spine) = doc
        .descendants()
        .find(|n| n.tag_name().name().eq_ignore_ascii_case("spine"))
    {
        if let Some(first_ref) = spine
            .children()
            .find(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("itemref"))
        {
            if let Some(idref) = first_ref.attribute("idref") {
                if let Some(item) = manifest.iter().find(|i| i.id == idref) {
                    let lower_id = item.id.to_ascii_lowercase();
                    let lower_href = item.href.to_ascii_lowercase();
                    if lower_id.contains("cover")
                        || lower_href.contains("cover")
                        || lower_id.contains("titlepage")
                        || lower_href.contains("titlepage")
                    {
                        xhtml_candidates.push(resolve_relative_zip_path(&opf_path, &item.href));
                    }
                }
            }
        }
    }

    // Try direct image candidates first
    for path in image_candidates {
        if try_load_cover(&zip, &path, &mut meta) {
            return meta;
        }
    }

    // Try extracting image from cover XHTML candidates
    for xhtml_path in xhtml_candidates {
        if let Some(raw) = zip.read_entry(&xhtml_path) {
            let text = String::from_utf8_lossy(&raw);
            if let Some(img_href) = find_img_href_in_xhtml(&text) {
                let img_path = resolve_relative_zip_path(&xhtml_path, &img_href);
                if try_load_cover(&zip, &img_path, &mut meta) {
                    return meta;
                }
            }
        }
    }

    // Tier 5: Any archive entry named cover.(jpg|jpeg|png|webp)
    try_fallback_cover_in_zip(&zip, &mut meta);
    meta
}

fn try_load_cover(zip: &MiniZip<'_>, path: &str, meta: &mut EmbeddedBookMeta) -> bool {
    if let Some(bytes) = zip.read_entry(path) {
        if let Some(ext) = detect_raster_image_ext(&bytes) {
            meta.cover_bytes = Some(bytes);
            meta.cover_ext = Some(ext);
            return true;
        }
    }
    false
}

fn try_fallback_cover_in_zip(zip: &MiniZip<'_>, meta: &mut EmbeddedBookMeta) {
    let mut matches: Vec<&str> = zip
        .entries
        .iter()
        .map(|e| e.name.as_str())
        .filter(|name| {
            let file_name = name.rsplit('/').next().unwrap_or(name).to_ascii_lowercase();
            !name.starts_with("__MACOSX/")
                && !file_name.starts_with('.')
                && is_raster_image_name(&file_name)
                && (file_name.starts_with("cover.") || file_name.contains("cover"))
        })
        .collect();
    matches.sort_by_key(|n| n.len());
    for path in matches {
        if try_load_cover(zip, path, meta) {
            return;
        }
    }
}

// ── CBZ Cover Extractor ──────────────────────────────────────────────────────

fn extract_cbz_embedded_meta(bytes: &[u8]) -> EmbeddedBookMeta {
    let mut meta = EmbeddedBookMeta::default();
    let Some(zip) = MiniZip::parse(bytes) else {
        return meta;
    };
    let mut imgs: Vec<&str> = zip
        .entries
        .iter()
        .map(|e| e.name.as_str())
        .filter(|name| {
            let file_name = name.rsplit('/').next().unwrap_or(name);
            !name.starts_with("__MACOSX/")
                && !file_name.starts_with('.')
                && is_raster_image_name(file_name)
        })
        .collect();
    imgs.sort();
    for path in imgs.into_iter().take(3) {
        if try_load_cover(&zip, path, &mut meta) {
            break;
        }
    }
    meta
}

// ── Public API ───────────────────────────────────────────────────────────────

pub fn extract_embedded_book_meta(bytes: &[u8], format: &str) -> EmbeddedBookMeta {
    match format.to_ascii_lowercase().as_str() {
        "epub" => extract_epub_embedded_meta(bytes),
        "cbz" => extract_cbz_embedded_meta(bytes),
        _ => EmbeddedBookMeta::default(),
    }
}

pub fn save_extracted_cover(
    covers_dir: &Path,
    book_id: &str,
    cover_bytes: &[u8],
    ext: &str,
) -> Option<String> {
    if cover_bytes.len() < MIN_COVER_BYTES {
        return None;
    }
    let _ = std::fs::create_dir_all(covers_dir);
    let dst = covers_dir.join(format!("{}.{ext}", book_id.replace(':', "_")));
    std::fs::write(&dst, cover_bytes).ok()?;
    Some(dst.to_string_lossy().to_string())
}

/// Self-heals already-imported local EPUB/CBZ books that lack a persisted cover (or author)
/// without requiring the user to open each book in the WebView first.
pub fn backfill_missing_covers(state: &SipState, books: &mut [BookItem]) -> usize {
    let covers_dir = state.book_db.lock().covers_dir();
    let mut updated = 0usize;

    for book in books.iter_mut() {
        if updated >= MAX_BACKFILL_PER_CALL {
            break;
        }
        if book.sync_status == "cloud_only" {
            continue;
        }
        let fmt = book.format.to_ascii_lowercase();
        if fmt != "epub" && fmt != "cbz" {
            continue;
        }
        let has_valid_cover = book
            .cover_path
            .as_deref()
            .is_some_and(|p| !p.trim().is_empty() && Path::new(p).is_file());
        if has_valid_cover {
            continue;
        }
        if NO_COVER_CACHE.lock().contains(&book.id) {
            continue;
        }
        let file_path = Path::new(&book.file_path);
        if !file_path.is_file() {
            continue;
        }
        let Ok(bytes) = std::fs::read(file_path) else {
            continue;
        };

        let extracted = extract_embedded_book_meta(&bytes, &fmt);
        let saved_cover = match (extracted.cover_bytes.as_deref(), extracted.cover_ext) {
            (Some(cb), Some(ext)) => save_extracted_cover(&covers_dir, &book.id, cb, ext),
            _ => None,
        };

        let new_author = if book.author.trim().is_empty() {
            extracted.author.as_deref().filter(|s| !s.trim().is_empty())
        } else {
            None
        };
        let new_lang = if book.language.trim().is_empty() {
            extracted.language.as_deref().filter(|s| !s.trim().is_empty())
        } else {
            None
        };

        if saved_cover.is_none() && new_author.is_none() && new_lang.is_none() {
            NO_COVER_CACHE.lock().insert(book.id.clone());
            continue;
        }

        if state
            .book_db
            .lock()
            .update_book_meta(
                &book.id,
                None,
                new_author,
                new_lang,
                None,
                saved_cover.as_deref(),
            )
            .is_ok()
        {
            if let Some(cp) = saved_cover {
                book.cover_path = Some(cp);
            } else {
                NO_COVER_CACHE.lock().insert(book.id.clone());
            }
            if let Some(a) = new_author {
                book.author = a.to_string();
            }
            if let Some(l) = new_lang {
                book.language = l.to_string();
            }
            updated += 1;
        }
    }
    updated
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::DeflateEncoder;
    use flate2::Compression;
    use std::io::Write;

    /// Builds a minimal valid ZIP archive in memory (supports Stored and Deflate entries).
    fn build_test_zip(entries: &[(&str, &[u8], bool)]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central_dir = Vec::new();

        for &(name, content, deflate) in entries {
            let local_offset = out.len() as u32;
            let (method, payload): (u16, Vec<u8>) = if deflate {
                let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
                enc.write_all(content).unwrap();
                (8, enc.finish().unwrap())
            } else {
                (0, content.to_vec())
            };

            let name_bytes = name.as_bytes();
            let comp_len = payload.len() as u32;
            let uncomp_len = content.len() as u32;

            // Local file header
            out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u32.to_le_bytes());
            out.extend_from_slice(&comp_len.to_le_bytes());
            out.extend_from_slice(&uncomp_len.to_le_bytes());
            out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name_bytes);
            out.extend_from_slice(&payload);

            // Central directory entry
            central_dir.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            central_dir.extend_from_slice(&20u16.to_le_bytes());
            central_dir.extend_from_slice(&20u16.to_le_bytes());
            central_dir.extend_from_slice(&0u16.to_le_bytes());
            central_dir.extend_from_slice(&method.to_le_bytes());
            central_dir.extend_from_slice(&0u16.to_le_bytes());
            central_dir.extend_from_slice(&0u16.to_le_bytes());
            central_dir.extend_from_slice(&0u32.to_le_bytes());
            central_dir.extend_from_slice(&comp_len.to_le_bytes());
            central_dir.extend_from_slice(&uncomp_len.to_le_bytes());
            central_dir.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            central_dir.extend_from_slice(&0u16.to_le_bytes());
            central_dir.extend_from_slice(&0u16.to_le_bytes());
            central_dir.extend_from_slice(&0u16.to_le_bytes());
            central_dir.extend_from_slice(&0u16.to_le_bytes());
            central_dir.extend_from_slice(&0u32.to_le_bytes());
            central_dir.extend_from_slice(&local_offset.to_le_bytes());
            central_dir.extend_from_slice(name_bytes);
        }

        let cd_offset = out.len() as u32;
        let cd_size = central_dir.len() as u32;
        out.extend_from_slice(&central_dir);

        // EOCD
        let count = entries.len() as u16;
        out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    fn fake_jpeg() -> Vec<u8> {
        let mut b = vec![0xFF, 0xD8, 0xFF, 0xE0];
        b.extend_from_slice(&vec![0x11; 200]);
        b
    }

    #[test]
    fn extracts_epub2_meta_and_deflated_cover() {
        let container = br#"<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"#;
        let opf = r#"<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>认知觉醒</dc:title>
    <dc:creator>周岭</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>人民邮电出版社</dc:publisher>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="cover-img" href="Images/cover%20art.jpg" media-type="image/jpeg"/>
  </manifest>
</package>"#
            .as_bytes();
        let jpg = fake_jpeg();
        let epub = build_test_zip(&[
            ("META-INF/container.xml", container, true),
            ("OEBPS/content.opf", opf, true),
            ("OEBPS/Images/cover art.jpg", &jpg, true),
        ]);

        let meta = extract_embedded_book_meta(&epub, "epub");
        assert_eq!(meta.title.as_deref(), Some("认知觉醒"));
        assert_eq!(meta.author.as_deref(), Some("周岭"));
        assert_eq!(meta.language.as_deref(), Some("zh-CN"));
        assert_eq!(meta.publisher.as_deref(), Some("人民邮电出版社"));
        assert_eq!(meta.cover_ext, Some("jpg"));
        assert_eq!(meta.cover_bytes.as_deref(), Some(jpg.as_slice()));
    }

    #[test]
    fn extracts_epub3_cover_image_via_properties() {
        let container = br#"<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>"#;
        let opf = br#"<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Deep Work</dc:title>
    <dc:creator>Cal Newport</dc:creator>
  </metadata>
  <manifest>
    <item id="c1" href="assets/hero.png" media-type="image/png" properties="cover-image"/>
  </manifest>
</package>"#;
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        png.extend_from_slice(&vec![0x22; 200]);
        let epub = build_test_zip(&[
            ("META-INF/container.xml", container, false),
            ("content.opf", opf, true),
            ("assets/hero.png", &png, false),
        ]);

        let meta = extract_embedded_book_meta(&epub, "epub");
        assert_eq!(meta.title.as_deref(), Some("Deep Work"));
        assert_eq!(meta.author.as_deref(), Some("Cal Newport"));
        assert_eq!(meta.cover_ext, Some("png"));
        assert_eq!(meta.cover_bytes.as_deref(), Some(png.as_slice()));
    }

    #[test]
    fn extracts_cover_via_guide_xhtml_svg_image() {
        let container = br#"<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>"#;
        let opf = r#"<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>知行合一</dc:title>
    <dc:creator>度阴山</dc:creator>
  </metadata>
  <manifest>
    <item id="covpage" href="Text/titlepage.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <guide>
    <reference type="cover" href="Text/titlepage.xhtml"/>
  </guide>
</package>"#
            .as_bytes();
        let xhtml = br#"<html xmlns="http://www.w3.org/1999/xhtml"><body><svg xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../Images/front.jpg"/></svg></body></html>"#;
        let jpg = fake_jpeg();
        let epub = build_test_zip(&[
            ("META-INF/container.xml", container, true),
            ("OPS/book.opf", opf, true),
            ("OPS/Text/titlepage.xhtml", xhtml, true),
            ("OPS/Images/front.jpg", &jpg, false),
        ]);

        let meta = extract_embedded_book_meta(&epub, "epub");
        assert_eq!(meta.cover_ext, Some("jpg"));
        assert_eq!(meta.cover_bytes.as_deref(), Some(jpg.as_slice()));
    }
}
