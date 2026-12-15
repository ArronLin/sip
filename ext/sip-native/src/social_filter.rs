/**
 * [INPUT]: depends on once_cell::sync::Lazy, regex::Regex, serde_json::Value
 * [OUTPUT]: exports normalize_filter_text, has_bluesky_nsfw_label, is_x_user_sensitive, is_x_tweet_sensitive, is_nsfw_profile, is_nsfw_post_text, is_x_spam_burner_handle, parse_followers_count, is_fan_or_mirror_account, score_social_person, rank_social_people
 * [POS]: Deterministic non-AI NSFW and burner-spam filter for X and Bluesky search and timeline ingestion in ext/sip-native
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::Value;

const ADULT_DOMAINS: &[&str] = &[
    "onlyfans.com",
    "fansly.com",
    "myfans.jp",
    "candfans.jp",
    "fantia.jp",
    "pornhub.com",
    "xvideos.com",
    "xhamster.com",
    "xnxx.com",
    "chaturbate.com",
    "stripchat.com",
    "javdb",
    "missav",
    "jable.tv",
    "91porn",
];

const HARD_ZH_PROFILE_PHRASES: &[&str] = &[
    "限制级",
    "成人内容",
    "成人限制",
    "未满18岁",
    "未满18",
    "未成年请绕道",
    "未成年禁止",
    "未成年勿入",
    "18岁以下",
    "禁止未满18",
    "色情",
    "情色",
    "约炮",
    "福利姬",
    "恋足",
    "恋物",
    "sm调教",
    "主奴",
    "母狗",
    "男奴",
    "女s",
    "男m",
    "抖m",
    "抖s",
    "绿帽",
    "淫妻",
    "楼凤",
    "外围女",
    "全裸",
    "裸照",
    "无码",
    "里番",
    "本子画师",
    "黄推",
    "开车群",
    "开车资源",
    "成人视频",
    "色图",
    "涩图",
    "h图",
    "搞黄",
    "涩涩",
    "瑟瑟",
];

const HANDLE_HARD_TOKENS: &[&str] = &[
    "bdsm",
    "porn",
    "nsfw",
    "hentai",
    "onlyfans",
    "fansly",
    "fetish",
    "femdom",
    "erotica",
    "r18",
    "18plus",
    "xxx",
    "sexcam",
];

const SAFE_SEX_WORDS: &[&str] = &[
    "essex",
    "sussex",
    "middlesex",
    "wessex",
    "unisex",
    "bisex",
    "asex",
    "intersex",
    "sextant",
];

const WEAK_PROFILE_WEIGHT_2: &[&str] = &[
    "含敏感内容",
    "敏感内容",
    "敏感帐号",
    "18禁",
    "成人向",
    "不约",
    "私约",
    "门槛",
    "定制视频",
    "原味",
    "黑丝",
    "白丝",
    "足控",
    "丝袜",
    "反差",
    "人妻",
    "少妇",
    "露出",
    "调教",
    "封锁无脸",
    "锁私人",
    "同城约",
    "电报群",
    "付费解锁",
    "解锁全部",
];

const WEAK_PROFILE_WEIGHT_1: &[&str] = &[
    "女王",
    "熊主",
    "男主",
    "女主",
    "孕妇",
    "孕期",
    "私信",
    "私讯",
    "电报",
    "t.me/",
    "linktr.ee",
    "lit.link",
    "💦",
    "🍑",
    "🍆",
    "😈",
    "💋",
];

const POST_NSFW_MARKERS: &[&str] = &[
    "限制级内容",
    "未满18岁禁止",
    "未成年请绕道",
    "adult only",
    "#nsfw",
    "#r18",
    "#bdsm",
    "#porn",
    "#hentai",
    "#onlyfans",
    "#色情",
    "#约炮",
    "#福利姬",
    "#恋足",
    "#涩图",
    "#黄推",
];

const BSKY_NSFW_LABELS: &[&str] = &[
    "porn",
    "sexual",
    "nudity",
    "sexual-figurative",
    "graphic-media",
    "gore",
    "nsfw",
    "!hide",
    "!warn",
    "self-harm",
    "spam",
];

fn map_bmp_letterlike(c: char) -> Option<char> {
    match c {
        'ℬ' => Some('b'),
        'ℰ' | 'ℯ' => Some('e'),
        'ℱ' => Some('f'),
        'ℋ' | 'ℌ' | 'ℎ' => Some('h'),
        'ℐ' | 'ℑ' => Some('i'),
        'ℒ' => Some('l'),
        'ℳ' => Some('m'),
        'ℛ' | 'ℜ' | 'ℝ' => Some('r'),
        'ℊ' => Some('g'),
        'ℴ' => Some('o'),
        'ℭ' | 'ℂ' => Some('c'),
        'ℨ' | 'ℤ' => Some('z'),
        'ℍ' => Some('h'),
        'ℕ' => Some('n'),
        'ℙ' => Some('p'),
        'ℚ' => Some('q'),
        _ => None,
    }
}

fn map_trad_to_simp(c: char) -> char {
    const TRAD: &str = "級滿歲觀帳號網頁戀約婦繞鎖無臉開經營時體國黨獨臺灣專屬內僅請賣買發圖視頻訊慾愛調誘絲襪腳騷蕩穢雜亂倫門館設為現沒與這裡點擊連結進對應會員訂閱贊賞寫攝錄聲區線際關係備註誤闖個從來後邊學變態極樂園樓鳳雞鴨場廳";
    const SIMP: &str = "级满岁观帐号网页恋约妇绕锁无脸开经营时体国党独台湾专属内仅请卖买发图视频讯欲爱调诱丝袜脚骚荡秽杂乱伦门馆设为现没与这里点击连结进对应会员订阅赞赏写摄录声区线际关系备注误闯个从来后边学变态极乐园楼凤鸡鸭场厅";
    static MAP: Lazy<std::collections::HashMap<char, char>> =
        Lazy::new(|| TRAD.chars().zip(SIMP.chars()).collect());
    MAP.get(&c).copied().unwrap_or(c)
}

fn is_stripped_invisible(u: u32) -> bool {
    matches!(
        u,
        0x00AD | 0x0300..=0x036F | 0x200B..=0x200F | 0x2060..=0x2064 | 0xFE0E..=0xFE0F | 0xFEFF
    )
}

/// Normalizes fullwidth ASCII, Unicode mathematical/enclosed lookalikes, zero-width marks,
/// and common Traditional Chinese characters into lowercase simplified text for matching.
pub fn normalize_filter_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for c in raw.chars() {
        let u = c as u32;
        if is_stripped_invisible(u) {
            continue;
        }
        let mapped = if u == 0x3000 {
            ' '
        } else if (0xFF01..=0xFF5E).contains(&u) {
            char::from_u32(u - 0xFEE0).unwrap_or(c)
        } else if (0x1D400..=0x1D6A3).contains(&u) {
            let letter_idx = ((u - 0x1D400) % 52) % 26;
            char::from_u32(b'a' as u32 + letter_idx).unwrap_or(c)
        } else if (0x1D7CE..=0x1D7FF).contains(&u) {
            let digit_idx = (u - 0x1D7CE) % 10;
            char::from_u32(b'0' as u32 + digit_idx).unwrap_or(c)
        } else if (0x24B6..=0x24E9).contains(&u) {
            let letter_idx = (u - 0x24B6) % 26;
            char::from_u32(b'a' as u32 + letter_idx).unwrap_or(c)
        } else if (0x1F130..=0x1F189).contains(&u) {
            let offset = u - 0x1F130;
            let in_block = offset % 32;
            if in_block < 26 {
                char::from_u32(b'a' as u32 + in_block).unwrap_or(c)
            } else {
                c
            }
        } else if let Some(ascii) = map_bmp_letterlike(c) {
            ascii
        } else {
            map_trad_to_simp(c)
        };
        out.push(mapped.to_ascii_lowercase());
    }
    out
}

/// Checks an ATProto `labels` JSON array for active (non-negated) NSFW or moderation labels.
pub fn has_bluesky_nsfw_label(labels: Option<&Value>) -> bool {
    let Some(arr) = labels.and_then(Value::as_array) else {
        return false;
    };
    arr.iter().any(|lbl| {
        if lbl.get("neg").and_then(Value::as_bool) == Some(true) {
            return false;
        }
        let val = lbl
            .get("val")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        BSKY_NSFW_LABELS.contains(&val.as_str())
    })
}

fn json_bool_at(obj: &Value, keys: &[&str]) -> bool {
    keys.iter().any(|k| {
        obj.get(k).and_then(Value::as_bool) == Some(true)
            || obj.pointer(&format!("/legacy/{k}")).and_then(Value::as_bool) == Some(true)
    })
}

/// Returns true when an X user object carries native sensitivity or interstitial flags.
pub fn is_x_user_sensitive(user: &Value) -> bool {
    if json_bool_at(user, &["possibly_sensitive", "possiblySensitive"]) {
        return true;
    }
    let interstitial = user
        .get("profile_interstitial_type")
        .or_else(|| user.pointer("/legacy/profile_interstitial_type"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    !interstitial.is_empty()
        && (interstitial.contains("sensitive")
            || interstitial.contains("offensive")
            || interstitial.contains("fake"))
}

fn media_item_has_sensitive_warning(item: &Value) -> bool {
    for key in ["ext_sensitive_media_warning", "sensitive_media_warning"] {
        let Some(warn) = item.get(key) else {
            continue;
        };
        if let Some(obj) = warn.as_object() {
            if obj.get("adult_content").and_then(Value::as_bool) == Some(true)
                || obj.get("graphic_violence").and_then(Value::as_bool) == Some(true)
            {
                return true;
            }
        } else if let Some(arr) = warn.as_array() {
            if arr.iter().any(|v| {
                let s = v.as_str().unwrap_or("").to_ascii_lowercase();
                s == "adult_content" || s == "graphic_violence"
            }) {
                return true;
            }
        }
    }
    false
}

/// Returns true when an X tweet or its media carries native sensitivity flags.
/// Intentionally ignores `possibly_sensitive_editable`, which X sets on most link tweets.
pub fn is_x_tweet_sensitive(tw: &Value, legacy: &Value) -> bool {
    if legacy.get("possibly_sensitive").and_then(Value::as_bool) == Some(true)
        || tw.get("possibly_sensitive").and_then(Value::as_bool) == Some(true)
        || tw.get("possiblySensitive").and_then(Value::as_bool) == Some(true)
    {
        return true;
    }
    let media_paths = [
        legacy.pointer("/extended_entities/media"),
        legacy.pointer("/entities/media"),
        tw.pointer("/extendedEntities/media"),
        tw.pointer("/entities/media"),
    ];
    media_paths.into_iter().flatten().any(|val| {
        val.as_array()
            .is_some_and(|arr| arr.iter().any(media_item_has_sensitive_warning))
    })
}

fn handle_contains_nsfw_token(n_handle: &str) -> bool {
    let mut stem = n_handle.trim().trim_start_matches('@');
    for suffix in [".bsky.social", ".bsky.team"] {
        if let Some(stripped) = stem.strip_suffix(suffix) {
            stem = stripped;
            break;
        }
    }
    if HANDLE_HARD_TOKENS.iter().any(|tok| stem.contains(tok)) {
        return true;
    }
    let bytes = stem.as_bytes();
    let mut idx = 0;
    while let Some(rel) = stem[idx..].find("sex") {
        let pos = idx + rel;
        let is_safe = SAFE_SEX_WORDS.iter().any(|safe| {
            let Some(safe_off) = safe.find("sex") else {
                return false;
            };
            pos >= safe_off
                && stem.len() >= pos - safe_off + safe.len()
                && &stem[pos - safe_off..pos - safe_off + safe.len()] == *safe
        });
        if !is_safe {
            let after = bytes.get(pos + 3).copied();
            if after.is_none() || matches!(after, Some(b'0'..=b'9' | b'_' | b'-' | b'.')) {
                return true;
            }
        }
        idx = pos + 3;
    }
    false
}

/// Deterministic NSFW profile filter across normalized name, handle, and bio.
pub fn is_nsfw_profile(name: &str, handle: &str, bio: &str) -> bool {
    if name.contains('🔞') || bio.contains('🔞') {
        return true;
    }
    let n_name = normalize_filter_text(name);
    let n_handle = normalize_filter_text(handle);
    let n_bio = normalize_filter_text(bio);
    let combined = format!("{n_name} {n_handle} {n_bio}");

    if ADULT_DOMAINS.iter().any(|dom| combined.contains(dom)) {
        return true;
    }
    if HARD_ZH_PROFILE_PHRASES.iter().any(|p| combined.contains(p)) {
        return true;
    }

    static EN_NSFW_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"(?i)(?:^|[^a-z0-9])(?:adult\s*only|18\s*\+|nsfw|r-?18|bdsm|porn|porno|hentai|lewd|onlyfans|fansly|fetish|domme|findom|escort|camgirl|sex\s*worker|sugar\s*baby|nudes|erotica|ecchi|femdom|cuckold|milf|xxx|sex)(?:$|[^a-z0-9])").unwrap()
    });
    if EN_NSFW_RE.is_match(&n_name) || EN_NSFW_RE.is_match(&n_bio) {
        return true;
    }
    if handle_contains_nsfw_token(&n_handle) {
        return true;
    }

    let mut score = 0usize;
    for phrase in WEAK_PROFILE_WEIGHT_2 {
        if combined.contains(phrase) {
            score += 2;
        }
    }
    for token in WEAK_PROFILE_WEIGHT_1 {
        if combined.contains(token) {
            score += 1;
        }
    }
    score >= 3
}

/// Stricter post-level NSFW check (adult domains + explicit markers) to avoid false positives.
pub fn is_nsfw_post_text(text: &str, link_urls: &[String]) -> bool {
    if text.contains('🔞') {
        return true;
    }
    if link_urls.iter().any(|u| {
        let low = u.to_ascii_lowercase();
        ADULT_DOMAINS.iter().any(|dom| low.contains(dom))
    }) {
        return true;
    }
    let norm = normalize_filter_text(text);
    ADULT_DOMAINS.iter().any(|dom| norm.contains(dom))
        || POST_NSFW_MARKERS.iter().any(|m| norm.contains(m))
}

/// Filters unverified X accounts with empty bio, low followers, and burner-like random digits.
pub fn is_x_spam_burner_handle(
    screen_name: &str,
    verified: bool,
    has_real_bio: bool,
    followers: Option<i64>,
    query: &str,
) -> bool {
    let clean = screen_name.trim().trim_start_matches('@');
    let q_clean = query.trim().trim_start_matches('@');
    if verified
        || has_real_bio
        || followers.is_some_and(|n| n >= 50)
        || (!q_clean.is_empty() && clean.eq_ignore_ascii_case(q_clean))
    {
        return false;
    }
    static BURNER_RE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"^(?:[A-Za-z]{2,8}\d{5,}|[A-Za-z0-9_]{1,4}\d{7,})$").unwrap());
    BURNER_RE.is_match(clean)
}

const FAN_MIRROR_ZH_PHRASES: &[&str] = &[
    "后援会", "粉丝团", "粉丝站", "全球后援", "搬运", "语录", "精选集", "切片",
    "每日", "非官方", "高仿", "资源博", "资讯站", "资讯博", "应援", "超话小助手", "机器人",
];

/// Parses formatted follower strings (e.g. `"2500.5万 关注"`, `"1.2亿"`, `"12.5k"`, `"52,300 关注"`).
pub fn parse_followers_count(raw: Option<&str>) -> Option<i64> {
    let text = raw?.trim();
    if text.is_empty() {
        return None;
    }
    let bytes = text.as_bytes();
    let start = bytes.iter().position(|b| b.is_ascii_digit())?;
    let mut end = start;
    while end < bytes.len() && (bytes[end].is_ascii_digit() || matches!(bytes[end], b'.' | b',')) {
        end += 1;
    }
    let num_str: String = text[start..end].chars().filter(|&c| c != ',').collect();
    let base: f64 = num_str.parse().ok()?;
    let rest = text[end..].trim_start();
    let mult = if rest.starts_with('亿') {
        100_000_000.0
    } else if rest.starts_with('万') {
        10_000.0
    } else {
        match text[end..].chars().next() {
            Some('m' | 'M') => 1_000_000.0,
            Some('k' | 'K') => 1_000.0,
            _ => 1.0,
        }
    };
    Some((base * mult).round() as i64)
}

/// Detects unofficial fan clubs, quote bots, parody accounts, and mirror/repost accounts.
pub fn is_fan_or_mirror_account(name: &str, handle: &str, bio: &str) -> bool {
    let combined = format!(
        "{} {} {}",
        normalize_filter_text(name),
        normalize_filter_text(handle),
        normalize_filter_text(bio)
    );
    if FAN_MIRROR_ZH_PHRASES.iter().any(|p| combined.contains(p)) {
        return true;
    }
    static EN_MIRROR_RE: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"(?i)(?:^|[^a-z0-9])(?:fanpage|fan\s*club|fan\s*account|parody|unofficial|archive|mirror|updates|daily|bot|quotes)(?:$|[^a-z0-9])").unwrap()
    });
    EN_MIRROR_RE.is_match(&combined)
}

fn clean_norm_handle(handle: &str) -> String {
    let mut s = normalize_filter_text(handle);
    for prefix in ["@", "uid:", "jike:"] {
        s = s.trim_start_matches(prefix).to_string();
    }
    for suffix in [".bsky.social", ".bsky.team"] {
        if let Some(st) = s.strip_suffix(suffix) {
            s = st.to_string();
        }
    }
    s.trim().to_string()
}

/// Scores a social search candidate for relevance, authority, and fan/mirror demotion.
#[allow(clippy::too_many_arguments)]
pub fn score_social_person(
    query: &str,
    name: &str,
    handle: &str,
    bio: &str,
    category: &str,
    followers: Option<&str>,
    curated: bool,
    subscribed: bool,
) -> i32 {
    let q = clean_norm_handle(query);
    let n_name = normalize_filter_text(name).trim().to_string();
    let n_handle = clean_norm_handle(handle);
    let n_bio = normalize_filter_text(bio);

    let mut score = if !q.is_empty() && (n_name == q || n_handle == q) {
        100
    } else if !q.is_empty() && (n_name.starts_with(&q) || n_handle.starts_with(&q)) {
        60
    } else if !q.is_empty() && (n_name.contains(&q) || n_handle.contains(&q)) {
        25
    } else if !q.is_empty() && n_bio.contains(&q) {
        10
    } else {
        0
    };

    let is_verified = category.contains("认证");
    if curated {
        score += 80;
    }
    if is_verified {
        score += 35;
    }
    if subscribed {
        score += 20;
    }
    if category == "直达账号" {
        score -= 15;
    }
    if let Some(c) = parse_followers_count(followers).filter(|&n| n > 0) {
        score += (((c as f64 + 1.0).log10() * 12.0).round() as i32).min(100);
    }
    if !bio.trim().is_empty() && !bio.starts_with("X 用户 @") {
        score += 6;
    }
    if !curated && !is_verified && is_fan_or_mirror_account(name, handle, bio) {
        score -= 60;
    }
    score
}

/// Sorts candidates by score descending while promoting up to 4 distinct platforms' Top-1 match (>= 30).
pub fn rank_social_people<T>(
    items: Vec<T>,
    score_fn: impl Fn(&T) -> i32,
    platform_fn: impl Fn(&T) -> &str,
) -> Vec<T> {
    let mut scored: Vec<(i32, usize, T)> = items
        .into_iter()
        .enumerate()
        .map(|(i, item)| (score_fn(&item), i, item))
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

    let mut seen_platforms: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut promoted = Vec::new();
    let mut rest = Vec::new();
    for (sc, _, item) in scored {
        if sc >= 30 && promoted.len() < 4 {
            let pf = platform_fn(&item).to_ascii_lowercase();
            if seen_platforms.insert(pf) {
                promoted.push(item);
                continue;
            }
        }
        rest.push(item);
    }
    promoted.extend(rest);
    promoted
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalizes_math_unicode_fullwidth_and_traditional_chinese() {
        assert_eq!(normalize_filter_text("H&Y 𝓼𝓮𝔁"), "h&y sex");
        assert_eq!(normalize_filter_text("𝕽 𝕺 𝖀"), "r o u");
        assert_eq!(normalize_filter_text("ＳＥＸ"), "sex");
        assert_eq!(normalize_filter_text("限制級戀足帳號"), "限制级恋足帐号");
        assert_eq!(normalize_filter_text("s\u{200B}e\u{FEFF}x"), "sex");
    }

    #[test]
    fn filters_all_screenshot_nsfw_profiles_and_preserves_benign_ones() {
        let adult_cases = [
            ("🇹🇼Mezzanine🐳", "mezzaninesex9.bsky.social", "#本平台含有成人限制級內容僅提供年滿18歲"),
            ("鬼rr", "p885309p.bsky.social", "| 🔞 此帳包含限制級內容，未滿18歲禁止觀看"),
            ("𝕽 𝕺 𝖀 🌺（孕婦日常）", "rou1107.bsky.social", "台中人妻🥀｜現正孵蛋中👶🏼🤰🏻｜目前不約"),
            ("卡卡的愛葵塔", "aquata32614.bsky.social", "【 限制級內容 🔞 Adult Only 】｜已設定為"),
            ("赤熊主", "akaikumamaster.bsky.social", "同時經營 X。封鎖無臉，鎖私人沒開的帳號"),
            ("Bella女王", "bellabdsm.bsky.social", "#BDSM #戀足 #戀物 #台北女王"),
            ("H&Y 𝓼𝓮𝔁", "aabbcc999.bsky.social", "❌帳號含敏感內容🔞限制級未成年請繞道"),
        ];
        for (name, handle, bio) in adult_cases {
            assert!(is_nsfw_profile(name, handle, bio), "expected NSFW filter hit for {handle}");
        }

        let benign_cases = [
            ("限制性内切核酸酶", "nonameuse.bsky.social", ""),
            ("30天内限制修改一次", "jike:wenever14", "nevermind"),
            ("-不被定义与限制", "jike:AB504B00-E79", "用魔法打败魔法。"),
            ("长度限制 4-24个字符", "jike:193c5c40-75a", "斐波那契设计师 公司电脑标配操作"),
            ("为什么有长度限制", "jike:7E7570C8-449", "你想看见什么"),
            ("Essex Dev", "essex_dev", "Software engineer in Essex"),
            ("Sussex News", "sussex_news.bsky.social", "Local journalism"),
            ("Unisex Shop", "unisex_shop", "Minimalist clothing"),
        ];
        for (name, handle, bio) in benign_cases {
            assert!(!is_nsfw_profile(name, handle, bio), "false positive on benign profile {handle}");
        }
    }

    #[test]
    fn checks_bluesky_labels_respecting_negations() {
        assert!(has_bluesky_nsfw_label(Some(&json!([{"val": "sexual"}]))));
        assert!(has_bluesky_nsfw_label(Some(&json!([{"val": "porn"}]))));
        assert!(!has_bluesky_nsfw_label(Some(&json!([{"val": "porn", "neg": true}]))));
        assert!(!has_bluesky_nsfw_label(Some(&json!([]))));
        assert!(!has_bluesky_nsfw_label(None));
    }

    #[test]
    fn detects_x_native_sensitivity_without_editable_false_positive() {
        let editable_only = json!({ "possibly_sensitive_editable": true });
        assert!(!is_x_tweet_sensitive(&editable_only, &editable_only));

        let sensitive_tweet = json!({ "possibly_sensitive": true });
        assert!(is_x_tweet_sensitive(&sensitive_tweet, &sensitive_tweet));

        let media_warn = json!({
            "extended_entities": {
                "media": [{ "ext_sensitive_media_warning": { "adult_content": true } }]
            }
        });
        assert!(is_x_tweet_sensitive(&media_warn, &media_warn));

        let user_interstitial = json!({ "profile_interstitial_type": "sensitive_media" });
        assert!(is_x_user_sensitive(&user_interstitial));
        assert!(!is_x_user_sensitive(&json!({ "profile_interstitial_type": "" })));
    }

    #[test]
    fn filters_x_burner_handles_without_hurting_direct_lookup_or_real_users() {
        assert!(is_x_spam_burner_handle("ljng124441", false, false, None, "限制"));
        assert!(is_x_spam_burner_handle("janna59409792", false, false, Some(2), "限制"));
        assert!(!is_x_spam_burner_handle("ljng124441", false, false, None, "ljng124441"));
        assert!(!is_x_spam_burner_handle("vista8", false, false, None, "vista"));
        assert!(!is_x_spam_burner_handle("janna59409792", true, false, None, "限制"));
        assert!(!is_x_spam_burner_handle("janna59409792", false, true, None, "限制"));
        assert!(!is_x_spam_burner_handle("janna59409792", false, false, Some(120), "限制"));
    }

    #[test]
    fn checks_post_nsfw_domains_and_markers() {
        assert!(is_nsfw_post_text("New set up", &["https://onlyfans.com/demo".to_string()]));
        assert!(is_nsfw_post_text("🔞 限制級內容", &[]));
        assert!(!is_nsfw_post_text("探讨限制性内切酶在基因编辑中的作用", &[]));
    }

    #[test]
    fn parses_formatted_follower_counts() {
        assert_eq!(parse_followers_count(Some("2500.5万 关注")), Some(25_005_000));
        assert_eq!(parse_followers_count(Some("粉丝：38.2万")), Some(382_000));
        assert_eq!(parse_followers_count(Some("1.2亿")), Some(120_000_000));
        assert_eq!(parse_followers_count(Some("52,300 关注")), Some(52_300));
        assert_eq!(parse_followers_count(Some("12.5k")), Some(12_500));
        assert_eq!(parse_followers_count(Some("1.4M")), Some(1_400_000));
        assert_eq!(parse_followers_count(Some("860 关注")), Some(860));
        assert_eq!(parse_followers_count(None), None);
    }

    #[test]
    fn detects_fan_or_mirror_and_ranks_verified_official_across_platforms() {
        assert!(is_fan_or_mirror_account("雷军语录搬运", "leijun_bot", "每日搬运"));
        assert!(is_fan_or_mirror_account("Fan Club", "demo", "Unofficial updates"));
        assert!(!is_fan_or_mirror_account("雷军", "uid:1749127163", "小米创办人，董事长兼CEO"));

        let candidates = vec![
            ("x", "雷军搬运", "@leijun_mirror", "每日搬运语录", "X 搜索", Some("500 关注"), false),
            ("weibo", "雷军", "uid:1749127163", "小米创办人，董事长兼CEO", "微博认证", Some("2500万 关注"), false),
            ("x", "Lei Jun", "@leijun", "Founder of Xiaomi", "X 认证", Some("120万 关注"), false),
            ("jike", "雷军", "jike:leijun", "小米CEO", "即刻用户", Some("10万 关注"), false),
        ];
        let ranked = rank_social_people(
            candidates,
            |c| score_social_person("雷军", c.1, c.2, c.3, c.4, c.5, c.6, false),
            |c| c.0,
        );
        assert_eq!(ranked[0].0, "weibo");
        assert_eq!(ranked[0].1, "雷军");
        assert_eq!(ranked.last().unwrap().1, "雷军搬运");
    }
}
