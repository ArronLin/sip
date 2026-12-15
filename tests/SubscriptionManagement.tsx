/**
 * [INPUT]: SipShell、sipApi 与全类型订阅（乔木精选/RSS/动态/音视频/本地文件夹）合成数据。
 * [OUTPUT]: 为 SubscriptionManagement.test.tsx 提供离线隔离窗口。
 * [POS]: 回归测试专用宿主入口，不读写本机数据库。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { sipApi } from "../src/api/client";
import { SipShell } from "../src/components/SipShell";
import type { MediaShow, PersonalFeed, QiaomuSource, RssArticle, UnifiedSettings } from "../src/types";

let folders: string[] = ["AI 前沿"];
let showGroups: Record<string, string> = {};

let qiaomuList: QiaomuSource[] = [
  {
    id: "wechat-qiaomu",
    name: "向阳乔木",
    originalName: "向阳乔木",
    customName: "",
    groupName: "",
    category: "wechat",
    siteUrl: "https://mp.weixin.qq.com/1",
    enabled: true,
    subscribed: true,
    divider: "微信公众号",
  },
  {
    id: "wechat-36kr",
    name: "36氪",
    originalName: "36氪",
    customName: "",
    groupName: "",
    category: "wechat",
    siteUrl: "https://mp.weixin.qq.com/2",
    enabled: true,
    subscribed: false,
    divider: "微信公众号",
  },
  {
    id: "importai",
    name: "Import AI",
    originalName: "Import AI",
    customName: "",
    groupName: "",
    category: "newsletter",
    siteUrl: "https://importai.substack.com",
    enabled: true,
    subscribed: true,
    divider: "Newsletter",
  },
];

let personalList: PersonalFeed[] = [
  {
    id: "rss-simon",
    title: "Simon Willison",
    url: "https://simonwillison.net/atom/everything/",
    groupName: "",
    siteUrl: "https://simonwillison.net",
    updatedAt: 1,
    unreadCount: 2,
    feedKind: "rss",
  },
];

let shows: MediaShow[] = [
  {
    id: "show-1",
    kind: "podcast",
    title: "Next Token",
    feedUrl: "https://nexttoken.tv/rss",
    updatedAt: 1,
    unplayed: 3,
    newCount: 1,
  },
];

const sampleArticles: RssArticle[] = [
  {
    id: "art-1",
    sourceId: "wechat-qiaomu",
    sourceName: "向阳乔木",
    origin: "qiaomu",
    title: "AI 信息源怎么只留高信噪比",
    summary: "目录与订阅分离示例文章。",
    link: "https://example.org/1",
    publishedTs: 1000,
    contentHtml: "<p>目录与订阅分离示例文章。</p>",
    isRead: false,
    isBookmarked: false,
    hasRewrite: false,
    hasTranslation: false,
  },
];

sipApi.bootstrap = async () => ({
  qiaomuSources: qiaomuList,
  personalFeeds: personalList,
  folders,
  showGroups,
  shows,
  obsidianSources: [],
  settings: {
    providers: [],
    subcast: {},
    sip: savedSipCfg,
  } as unknown as UnifiedSettings,
});
sipApi.detectAgents = async () => ({ agents: [] });
sipApi.tasks = async () => ({ tasks: [] });
sipApi.listArticles = async () => ({ articles: sampleArticles });
sipApi.getArticle = async () => ({ article: { ...sampleArticles[0], isRead: true } });
sipApi.syncQiaomu = async () => ({
  sources: qiaomuList,
  sync: { count: 0, hasMore: false, nextCursor: null },
});
sipApi.hackerbooksFetch = async () => ({ data: [] });
sipApi.queryDiscovery = async (_col, q) => ({
  items: q?.toLowerCase().includes("latent")
    ? [
        {
          id: "blog-latent",
          name: "Latent Space Notes",
          subtitle: "独立博客",
          description: "AI Engineering Notes",
          collection: "blogs",
          kind: "rss",
          url: "https://example.org/latent.xml",
          tags: ["AI"],
          isVideo: false,
          hasDeep: false,
        },
      ]
    : [],
  total: 0,
});
sipApi.searchMedia = async (q) => ({
  results: q.toLowerCase().includes("latent")
    ? [
        {
          title: "Latent Space Podcast",
          origTitle: "Latent Space",
          author: "swyx",
          intro: "AI Engineering Podcast",
          feedUrl: "https://feeds.megaphone.fm/latentspace",
          source: "podcast",
          isVideo: false,
          hasDeep: false,
          curated: false,
          subscribed: false,
        },
      ]
    : [],
  warning: null,
});
sipApi.searchSocialPeople = async (q) => ({
  results: q.toLowerCase().includes("karpathy")
    ? [
        {
          id: "karpathy",
          platform: "x",
          name: "Andrej Karpathy",
          handle: "@karpathy",
          bio: "Building Eureka Labs, previously OpenAI & Tesla AI.",
          avatar: null,
          followers: "1.1M",
          inputUrl: "https://x.com/karpathy",
          category: "AI",
          curated: true,
          subscribed: false,
        },
      ]
    : [],
  curatedOnly: false,
  xLiveAvailable: true,
});
sipApi.previewSocial = async (input) => ({
  feedUrl: input,
  title: "Andrej Karpathy",
  platform: "x",
  handle: "@karpathy",
  avatar: null,
  siteUrl: input,
  articles: [],
});
sipApi.subscribeSocial = async (input, title, group) => {
  const feed: PersonalFeed = {
    id: `soc-${personalList.length + 1}`,
    title: title || "Andrej Karpathy",
    url: input,
    groupName: group || "",
    updatedAt: 2,
    unreadCount: 5,
    feedKind: "social",
    platform: "x",
    handle: "@karpathy",
  };
  personalList = [...personalList, feed];
  return { feed, count: 5, personalFeeds: personalList };
};
sipApi.hybridSearchKnowledge = async ({ query }) => ({
  hits: query.includes("信息源")
    ? [
        {
          kind: "article",
          id: "art-1",
          title: "AI 信息源怎么只留高信噪比",
          subtitle: "向阳乔木",
          snippet: "目录与订阅分离示例文章。",
          url: "https://example.org/1",
          sourceKind: "qiaomu",
          score: 1,
          matchedTerms: [query],
        },
      ]
    : [],
  total: 0,
});
sipApi.getReadwiseLeaderboard = async () => ({
  items: [
    {
      id: "readwise:threads:sahilbloom",
      platform: "x",
      name: "Sahil Bloom",
      handle: "@sahilbloom",
      bio: "Curiosity Chronicle 主理人，商业洞察与心智模型。",
      avatar: null,
      followers: "2.3万 次 Readwise 收藏",
      inputUrl: "https://x.com/sahilbloom",
      category: "Readwise #1 · 长推榜",
      curated: true,
      subscribed: false,
    },
  ],
  total: 1,
  catalogTotal: 38,
  mode: "threads",
  sourceUrl: "https://readwise.io/twitter_leaderboard?threads",
});
let savedSipCfg = { onboardingCompleted: true, themeId: "frost-amber", colorMode: "light" };
sipApi.getSettings = async () =>
  ({ providers: [], subcast: {}, sip: savedSipCfg } as unknown as UnifiedSettings);
sipApi.saveSettings = async (patch) => {
  savedSipCfg = { ...savedSipCfg, ...(patch.sip ?? {}) };
  return { providers: [], subcast: {}, sip: savedSipCfg } as unknown as UnifiedSettings;
};

sipApi.updateQiaomuSource = async (p) => {
  qiaomuList = qiaomuList.map((s) => {
    if (s.id !== p.id) return s;
    const orig = s.originalName || s.name;
    const nextName =
      p.name !== undefined ? (p.name.trim() ? p.name.trim() : orig) : s.name;
    const nextGroup = p.group !== undefined ? p.group.trim() : (s.groupName || "");
    if (nextGroup && !folders.includes(nextGroup)) folders = [...folders, nextGroup];
    return {
      ...s,
      name: nextName,
      customName: nextName === orig ? "" : nextName,
      groupName: nextGroup,
      subscribed: p.subscribed !== undefined ? p.subscribed : s.subscribed,
    };
  });
  return { qiaomuSources: qiaomuList, folders };
};

sipApi.batchUpdateQiaomuSources = async (p) => {
  const idSet = new Set(p.ids);
  qiaomuList = qiaomuList.map((s) => {
    if (!idSet.has(s.id)) return s;
    const nextGroup = p.group !== undefined ? p.group.trim() : (s.groupName || "");
    if (nextGroup && !folders.includes(nextGroup)) folders = [...folders, nextGroup];
    return {
      ...s,
      groupName: nextGroup,
      subscribed: p.subscribed !== undefined ? p.subscribed : s.subscribed,
    };
  });
  return { qiaomuSources: qiaomuList, folders };
};

sipApi.updatePersonalFeed = async (id, title, group) => {
  const cleanGroup = group.trim();
  if (cleanGroup && !folders.includes(cleanGroup)) folders = [...folders, cleanGroup];
  personalList = personalList.map((f) =>
    f.id === id ? { ...f, title: title.trim() || f.title, groupName: cleanGroup } : f
  );
  return { personalFeeds: personalList, folders };
};

sipApi.updateMediaShowMeta = async (p) => {
  if (p.title !== undefined) {
    shows = shows.map((s) => (s.id === p.id ? { ...s, title: p.title!.trim() || s.title } : s));
  }
  if (p.group !== undefined) {
    const clean = p.group.trim();
    if (clean) {
      showGroups = { ...showGroups, [p.id]: clean };
      if (!folders.includes(clean)) folders = [...folders, clean];
    } else {
      const next = { ...showGroups };
      delete next[p.id];
      showGroups = next;
    }
  }
  return { shows, showGroups, folders };
};

mount(() => (
  <Window id="main" title="Sip" defaultSize={{ width: 1180, height: 820 }} titleBar={{ style: "hidden", height: 36 }}>
    <SipShell />
  </Window>
));
