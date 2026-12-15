/**
 * [INPUT]: depends on assets/independent-blogs.json, subcast_core::picks, serde
 * [OUTPUT]: exports unified discovery search over Featured RSS, WeChat RSS, 1,342 Independent Blogs, and SubCast Video/Podcast Picks
 * [POS]: Discovery catalog module serving Sip's unified Subscribe & Discover dialog
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use subcast_core::picks;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryItem {
    pub id: String,
    pub name: String,
    pub subtitle: String,
    pub description: String,
    /// "featured" | "wechat" | "blogs" | "media"
    pub collection: String,
    /// "rss" | "media"
    pub kind: String,
    pub url: String,
    pub site: Option<String>,
    pub tags: Vec<String>,
    pub cover: Option<String>,
    pub is_video: bool,
    pub has_deep: bool,
}

#[derive(Deserialize)]
struct BlogCatalogFile {
    items: Vec<BlogRaw>,
}

#[derive(Deserialize)]
struct BlogRaw {
    id: String,
    name: String,
    url: String,
    #[serde(default)]
    site: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

const BLOGS_JSON_GZ: &[u8] = include_bytes!("../assets/independent-blogs.json.gz");

static INDEPENDENT_BLOGS: Lazy<Vec<DiscoveryItem>> = Lazy::new(|| {
    let parsed: BlogCatalogFile =
        serde_json::from_reader(flate2::read::GzDecoder::new(BLOGS_JSON_GZ)).unwrap_or(
            BlogCatalogFile {
                items: Vec::new(),
            },
        );
    parsed
        .items
        .into_iter()
        .filter(|b| b.url != "https://blog.qiaomu.ai/feed.xml")
        .map(|b| DiscoveryItem {
            id: b.id,
            name: b.name,
            subtitle: "独立博客".to_string(),
            description: if b.tags.is_empty() {
                "中文独立博客 RSS 订阅".to_string()
            } else {
                b.tags.join(" · ")
            },
            collection: "blogs".to_string(),
            kind: "rss".to_string(),
            url: b.url,
            site: b.site,
            tags: b.tags,
            cover: None,
            is_video: false,
            has_deep: false,
        })
        .collect()
});

pub fn independent_blogs() -> &'static [DiscoveryItem] {
    &INDEPENDENT_BLOGS
}

pub fn featured_rss() -> Vec<DiscoveryItem> {
    let rows = [
        ("qiaomu-blog", "向阳乔木博客", "AI 工具与独立产品深度实测、方法论与创作思考。", "https://blog.qiaomu.ai/feed.xml", "https://blog.qiaomu.ai/", "AI 与产品"),
        ("trend-weekly", "潮流周刊 · Tw93", "每周分享科技、产品、开源项目与生活灵感。", "https://weekly.tw93.fun/rss.xml", "https://weekly.tw93.fun/", "产品与工具"),
        ("ruanyifeng", "阮一峰的网络日志", "科技爱好者周刊、开发教程与长期技术观察。", "https://www.ruanyifeng.com/blog/atom.xml", "https://www.ruanyifeng.com/blog/", "AI 与技术"),
        ("codingnow", "云风的 BLOG", "游戏开发、系统设计与工程实践的一手记录。", "https://blog.codingnow.com/atom.xml", "https://blog.codingnow.com/", "AI 与技术"),
        ("hecaitou", "槽边往事 · 和菜头", "日常见闻、文化观察与个人经验写作。", "https://www.hecaitou.com/feeds/posts/default?alt=rss", "https://www.hecaitou.com/", "人文与生活"),
        ("zhangxinxu", "张鑫旭的技术作品", "持续更新的 Web 前端技术研究、实验与写作。", "https://www.zhangxinxu.com/wordpress/feed/", "https://www.zhangxinxu.com/", "AI 与技术"),
        ("appinn", "小众软件", "发现实用、有趣、值得长期使用的软件与工具。", "https://www.appinn.com/feed/", "https://www.appinn.com/", "产品与工具"),
        ("williamlong", "月光博客", "互联网产品、网站技术与数字生活的长期记录。", "https://www.williamlong.info/rss.xml", "https://www.williamlong.info/", "AI 与技术"),
        ("reorx", "Reorx’s Forge", "软件开发、生产力工具与数字生活的独立思考。", "https://reorx.com/feed.xml", "https://reorx.com/", "产品与工具"),
        ("pseudoyu", "pseudoyu", "技术实践、个人成长与生活周报，完整记录思考过程。", "https://www.pseudoyu.com/zh/index.xml", "https://www.pseudoyu.com/zh/", "人文与生活"),
    ];
    rows.into_iter()
        .map(|(id, name, desc, url, site, cat)| DiscoveryItem {
            id: id.to_string(),
            name: name.to_string(),
            subtitle: cat.to_string(),
            description: desc.to_string(),
            collection: "featured".to_string(),
            kind: "rss".to_string(),
            url: url.to_string(),
            site: Some(site.to_string()),
            tags: vec![cat.to_string()],
            cover: None,
            is_video: false,
            has_deep: false,
        })
        .collect()
}

pub fn wechat_rss() -> Vec<DiscoveryItem> {
    let rows = [
        ("qiaomu", "向阳乔木推荐看", "3008229483", "AI 产品与工具实测，也聊模型进展和使用体验。"),
        ("zangai", "葬AI", "3988614169", "从产品和文化视角，评论 AI 模型与创业话题。"),
        ("agentju", "AGENT橘", "3903697567", "关注 AI Agent、新模型，以及技术如何改变日常工作。"),
        ("cyberzen", "赛博禅心", "3934419561", "追踪 AI 产品、机器人与技术落地现场。"),
        ("kazike", "数字生命卡兹克", "3223096120", "实测 AI 工具和模型，分享具体用法与体验。"),
        ("latepost", "晚点LatePost", "3572959446", "报道科技与商业公司，观察产品和产业变化。"),
        ("xinzhiyuan", "新智元", "3271041950", "追踪人工智能研究、模型动态与产业新闻。"),
        ("elsewhere", "elsewhere别处发生", "3635075805", "记录 AI、艺术与科技文化的交汇。"),
    ];
    rows.into_iter()
        .map(|(id, name, num, desc)| DiscoveryItem {
            id: format!("wechat-{id}"),
            name: name.to_string(),
            subtitle: "微信公众号".to_string(),
            description: desc.to_string(),
            collection: "wechat".to_string(),
            kind: "rss".to_string(),
            url: format!("https://rss.t5t6.com/weread/MP_WXS_{num}.xml"),
            site: None,
            tags: vec!["微信公众号".to_string()],
            cover: None,
            is_video: false,
            has_deep: false,
        })
        .collect()
}

pub fn media_picks() -> Vec<DiscoveryItem> {
    picks::all()
        .into_iter()
        .map(|p| DiscoveryItem {
            id: p.id,
            name: if !p.zh.is_empty() && p.zh != p.title {
                format!("{} · {}", p.zh, p.title)
            } else {
                p.title
            },
            subtitle: p.by,
            description: p.intro,
            collection: "media".to_string(),
            kind: "media".to_string(),
            url: p.input,
            site: None,
            tags: p.topics,
            cover: if p.cover.is_empty() { None } else { Some(p.cover) },
            is_video: p.video,
            has_deep: p.deep,
        })
        .collect()
}

pub fn query_discovery(collection: &str, query: &str, limit: usize) -> (Vec<DiscoveryItem>, usize) {
    let q = query.trim().to_lowercase();
    let pool: Vec<DiscoveryItem> = match collection {
        "featured" => featured_rss(),
        "wechat" => wechat_rss(),
        "blogs" => INDEPENDENT_BLOGS.clone(),
        "media" => media_picks(),
        _ => {
            let mut all = featured_rss();
            all.extend(wechat_rss());
            all.extend(media_picks());
            if !q.is_empty() {
                all.extend(INDEPENDENT_BLOGS.clone());
            }
            all
        }
    };

    let filtered: Vec<DiscoveryItem> = if q.is_empty() {
        pool
    } else {
        let terms: Vec<&str> = q.split_whitespace().collect();
        pool.into_iter()
            .filter(|item| {
                let hay = format!(
                    "{} {} {} {} {}",
                    item.name,
                    item.subtitle,
                    item.description,
                    item.tags.join(" "),
                    item.url
                )
                .to_lowercase();
                terms.iter().all(|t| hay.contains(t))
            })
            .collect()
    };
    let total = filtered.len();
    let items = filtered.into_iter().take(limit.clamp(1, 200)).collect();
    (items, total)
}
