/**
 * [INPUT]: depends on nsh primitives (computed, effect, Image, openUrl, Scroll, signal, Text, View), Input from "nsh/base", sipApi, appStore, bilingual, socialMeta, SocialVideoPlayer, MediaLightbox, Icons, format, fonts, SipArt, SipButton, SipPixelFriend
 * [OUTPUT]: exports SocialStreamView centered 640pt warm paper card stream for X, Weibo, Bluesky, 即刻, and RSSHub micro-posts with automatic bilingual translation, inline video playback, multi-link cards, fullscreen lightbox gallery, quote/poster bridge, and deep-read handoff
 * [POS]: Full-width calm social stream workspace inside SipShell when activeChannel().mode === "social"
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, effect, Image, openUrl, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChannel,
  articles,
  escapeDismissTick,
  lightboxActive,
  loadCurrentStream,
  notify,
  openArticle,
  openDiscoverPage,
  openPosterForQuote,
  openSettingsPage,
  saveHighlight,
  selectChannel,
  sipSettings,
  socialFeeds,
  streamError,
  streamFilter,
  streamLoading,
  toggleArticleBookmark,
  updateSipTypography,
} from "../store/appStore";
import type { BilingualDisplayMode, RssArticle, SocialPostMeta } from "../types";
import { resolveFontFamily } from "../utils/fonts";
import { formatRelativeTime } from "../utils/format";
import { isNonChineseText } from "../utils/bilingual";
import {
  extractSocialPlainText,
  parseSocialMeta,
  PLATFORM_ORDER,
  platformBadgeMeta,
  resolveSocialMediaUrl,
  stripLegacyQuotedTail,
} from "../utils/socialMeta";
import { SocialAvatar } from "./SocialAvatar";
import { SIP_ACCENT, SIP_LAYOUT } from "../utils/tokens";
import {
  Bookmark,
  BookOpen,
  Columns2,
  ExternalLink,
  Highlighter,
  Ico,
  ImageIcon,
  Languages,
  Link2,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Settings,
  X,
} from "./Icons";
import { SipListSkeleton, SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipPixelFriend } from "./SipPixelFriend";
import { MediaLightbox } from "./MediaLightbox";
import { SocialVideoPlayer } from "./SocialVideoPlayer";

function resolveMetaOrFallback(art: RssArticle): SocialPostMeta {
  const img = art.image ? resolveSocialMediaUrl(art.image, "image") : "";
  return (
    parseSocialMeta(art.socialMetaJson) ?? {
      platform: "rsshub",
      author: art.sourceName,
      handle: "",
      avatar: null,
      images: img ? [img] : [],
      video: art.videoUrl
        ? { url: resolveSocialMediaUrl(art.videoUrl, "video"), poster: img || null }
        : null,
      quoted: null,
      linkCard: null,
      links: [],
      repostBy: null,
      likes: 0,
      reposts: 0,
      replies: 0,
      isRepost: false,
    }
  );
}

export function SocialStreamView() {
  const platformFilter = signal<string>("all");
  const localQuery = signal("");
  const refreshing = signal(false);
  const translatingId = signal<string | null>(null);
  const translatedMap = signal<Record<string, string>>({});
  const expandedBodyIds = signal<Record<string, boolean>>({});
  const expandedQuoteIds = signal<Record<string, boolean>>({});
  const lightboxImages = signal<string[]>([]);
  const lightboxIndex = signal(0);
  let lastEsc = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEsc) {
      lastEsc = t;
      if (lightboxImages().length > 0) {
        lightboxImages.set([]);
        lightboxIndex.set(0);
        lightboxActive.set(false);
      }
    }
  });

  const activeFeed = computed(() => {
    const ch = activeChannel();
    if (ch.mode === "social" && ch.feedId) {
      return socialFeeds().find((f) => f.id === ch.feedId) ?? null;
    }
    return null;
  });

  const subscribedPlatforms = computed(() => {
    const present = new Set<string>();
    for (const f of socialFeeds()) {
      if (f.platform) present.add(f.platform.toLowerCase());
    }
    return PLATFORM_ORDER.filter((p) => present.has(p));
  });

  const filteredPosts = computed(() => {
    const pf = platformFilter();
    const q = localQuery().trim().toLowerCase();
    const f = streamFilter();
    return articles().filter((art) => {
      if (f === "bookmarked" && !art.isBookmarked) return false;
      if (f === "unread" && art.isRead) return false;
      const meta = resolveMetaOrFallback(art);
      if (pf !== "all" && meta.platform !== pf) return false;
      if (q) {
        const hay = `${art.sourceName} ${meta.handle} ${art.title} ${art.summary} ${art.contentHtml ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  const activeFontFamily = computed(() => resolveFontFamily(sipSettings().fontFamily));
  const streamBilingualMode = signal<BilingualDisplayMode>(
    sipSettings().bilingualDefaultMode ?? (sipSettings().autoBilingual === false ? "orig" : "bilingual")
  );
  const revealedCardIds = signal<Record<string, boolean>>({});
  const autoRequestedIds = new Set<string>();

  effect(() => {
    const mode = streamBilingualMode();
    if (mode === "orig") return;
    const posts = filteredPosts().slice(0, 8);
    const existing = translatedMap();
    const pendingItems: { id: string; text: string; title: string; author: string }[] = [];
    for (const art of posts) {
      if (existing[art.id] || autoRequestedIds.has(art.id)) continue;
      const meta = resolveMetaOrFallback(art);
      const body = extractSocialPlainText(
        stripLegacyQuotedTail(art.contentHtml || art.summary || art.title, Boolean(meta.quoted))
      );
      if (body && isNonChineseText(body)) {
        autoRequestedIds.add(art.id);
        pendingItems.push({ id: art.id, text: body, title: art.title, author: meta.author });
      }
    }
    if (pendingItems.length === 0) return;
    void sipApi
      .translateBilingualParagraphs(pendingItems.map((x) => x.text), {
        title: pendingItems[0]?.title,
        author: pendingItems[0]?.author,
      })
      .then((res) => {
        const trs = res?.translations ?? [];
        const updates: Record<string, string> = {};
        pendingItems.forEach((item, idx) => {
          const zh = trs[idx]?.trim();
          if (zh) updates[item.id] = zh;
        });
        if (Object.keys(updates).length > 0) {
          translatedMap.update((m) => ({ ...m, ...updates }));
        }
      })
      .catch(() => {});
  });

  async function handleRefresh() {
    if (refreshing()) return;
    refreshing.set(true);
    try {
      await loadCurrentStream(true);
      notify("动态已刷新");
    } catch (e) {
      notify(`刷新失败：${String(e)}`, "error");
    } finally {
      refreshing.set(false);
    }
  }

  async function handleTranslatePost(art: RssArticle) {
    if (translatingId()) return;
    if (translatedMap()[art.id]) {
      translatedMap.update((m) => {
        const next = { ...m };
        delete next[art.id];
        return next;
      });
      return;
    }
    const text = extractSocialPlainText(stripLegacyQuotedTail(art.contentHtml || art.summary || art.title, true));
    if (!text) return;
    translatingId.set(art.id);
    try {
      const res = await sipApi.translateBilingualParagraphs([text], true);
      const zh = res?.translations?.[0]?.trim();
      if (zh) {
        translatedMap.update((m) => ({ ...m, [art.id]: zh }));
      } else {
        notify("未能获取译文，请检查网络或 AI 模型配置", "error");
      }
    } catch (e) {
      notify(`翻译失败：${String(e)}`, "error");
    } finally {
      translatingId.set(null);
    }
  }

  async function handleQuotePost(art: RssArticle, meta: SocialPostMeta) {
    const body = extractSocialPlainText(stripLegacyQuotedTail(art.contentHtml || art.summary || art.title, Boolean(meta.quoted)));
    const zh = translatedMap()[art.id] || "";
    await saveHighlight({
      sourceKind: "article",
      sourceId: art.id,
      sourceTitle: `${meta.author}（${platformBadgeMeta(meta.platform).label}）`,
      sourceAuthor: meta.handle || meta.author,
      sourceUrl: art.link,
      quoteOrig: body.slice(0, 600),
      quoteZh: zh.slice(0, 600),
    });
  }

  function handlePosterPost(art: RssArticle, meta: SocialPostMeta) {
    const body = extractSocialPlainText(stripLegacyQuotedTail(art.contentHtml || art.summary || art.title, Boolean(meta.quoted)));
    const zh = translatedMap()[art.id] || "";
    openPosterForQuote({
      quoteOrig: body.slice(0, 420),
      quoteZh: zh.slice(0, 420),
      showTitle: `${platformBadgeMeta(meta.platform).label} · ${meta.author}`,
      episodeTitle: meta.handle || formatRelativeTime(art.publishedTs),
      timeLabel: formatRelativeTime(art.publishedTs),
      shareUrl: art.link,
    });
  }

  async function handleOpenInReader(art: RssArticle) {
    await updateSipTypography({ socialViewMode: "split" });
    await openArticle(art.id);
  }

  function openLightbox(urls: string[], idx: number) {
    if (!urls || urls.length === 0) return;
    lightboxImages.set(urls);
    lightboxIndex.set(Math.max(0, Math.min(urls.length - 1, idx)));
    lightboxActive.set(true);
  }

  return (
    <View testID="social-stream-view" class="flex-1 flex-col bg-[#FAF9F6] dark:bg-[#111110] overflow-hidden">
      {/* Calm Top Header */}
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center justify-between gap-3 px-6 border-b border-black/[0.06] dark:border-white/[0.07] bg-white/92 dark:bg-[#161514]/92"
        style={{ height: SIP_LAYOUT.TOP_BAR_H + 8, paddingTop: 10 }}
      >
        <View class="flex-row items-center gap-2.5 flex-1 min-w-0">
          <Ico icon={MessageCircle} size={15} class={SIP_ACCENT.icon} />
          <Text class="line-clamp-1 text-[14.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            {activeChannel().label || "全部动态"}
          </Text>
          <If when={Boolean(activeFeed()?.handle)}>
            <Text class="text-[12px] text-[#8E8A84]">{activeFeed()?.handle}</Text>
          </If>
          <Text class="text-[11.5px] text-[#9A968F]">{`${filteredPosts().length} 条`}</Text>
        </View>

        <View class="flex-row items-center gap-2">
          <View
            testID="social-stream-bilingual-bar"
            class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#23211E] p-0.5"
          >
            <Each
              of={[
                { id: "bilingual" as const, label: "双语" },
                { id: "zh" as const, label: "中文" },
                { id: "orig" as const, label: "原文" },
              ]}
            >
              {(opt) => {
                const active = () => streamBilingualMode() === opt().id;
                return (
                  <View
                    onPress={() => streamBilingualMode.set(opt().id)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      active()
                        ? "rounded-md bg-white dark:bg-[#171614] px-2 py-1"
                        : "rounded-md px-2 py-1 hover:opacity-85 active:opacity-75"
                    }
                  >
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
                          : "text-[11.5px] text-[#7A7670] dark:text-[#96928B]"
                      }
                    >
                      {opt().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
          <SipButton
            testID="social-view-split-btn"
            label="分栏精读"
            icon={Columns2}
            size="sm"
            variant="secondary"
            onPress={() => void updateSipTypography({ socialViewMode: "split" })}
          />
          <SipButton
            testID="social-refresh-btn"
            label="刷新"
            loadingLabel="刷新中…"
            icon={RefreshCw}
            size="sm"
            variant="secondary"
            loading={refreshing}
            onPress={() => void handleRefresh()}
          />
          <SipButton
            testID="social-add-btn"
            label="找博主"
            icon={Plus}
            size="sm"
            variant="primary"
            onPress={() => openDiscoverPage("social")}
          />
          <View
            onPress={() => openSettingsPage("feeds")}
            role="button"
            style={{ cursor: "pointer" }}
            class="p-1.5 rounded-lg border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] hover:bg-[#F4F3EF] active:opacity-75"
          >
            <Ico icon={Settings} size={13} class="text-[#6E6B65] dark:text-[#A39E95]" />
          </View>
        </View>
      </View>

      {/* Filter & Quick Search Strip */}
      <View class="flex-row flex-wrap items-center justify-between gap-2.5 px-6 py-2.5 border-b border-black/[0.05] dark:border-white/[0.06] bg-white/70 dark:bg-[#141312]">
        <View class="flex-row flex-wrap items-center gap-1.5">
          <If when={!activeFeed() && subscribedPlatforms().length >= 2}>
            <View
              onPress={() => platformFilter.set("all")}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                platformFilter() === "all"
                  ? "rounded-full bg-[#181715] dark:bg-[#F5F4F0] px-2.5 py-1"
                  : "rounded-full border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] hover:bg-[#F4F3EF] px-2.5 py-1"
              }
            >
              <Text
                class={
                  platformFilter() === "all"
                    ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                    : "text-[11.5px] text-[#5C5952] dark:text-[#B5B0A6]"
                }
              >
                全部平台
              </Text>
            </View>
            <Each of={subscribedPlatforms()}>
              {(p) => {
                const on = () => platformFilter() === p();
                const badge = () => platformBadgeMeta(p());
                return (
                  <View
                    onPress={() => platformFilter.set(p())}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      on()
                        ? "rounded-full bg-[#181715] dark:bg-[#F5F4F0] px-2.5 py-1"
                        : "rounded-full border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] hover:bg-[#F4F3EF] px-2.5 py-1"
                    }
                  >
                    <Text
                      class={
                        on()
                          ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                          : "text-[11.5px] text-[#5C5952] dark:text-[#B5B0A6]"
                      }
                    >
                      {badge().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </If>

          <Each
            of={[
              { id: "all" as const, label: "全部" },
              { id: "bookmarked" as const, label: "已收藏" },
            ]}
          >
            {(f) => {
              const on = () => streamFilter() === f().id;
              return (
                <View
                  onPress={() => streamFilter.set(f().id)}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    on()
                      ? "rounded-md bg-[#FFF3E6] dark:bg-[#322315] px-2.5 py-1"
                      : "rounded-md hover:bg-[#EFECE7] dark:hover:bg-[#22211E] px-2.5 py-1"
                  }
                >
                  <Text
                    class={
                      on()
                        ? "text-[11.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]"
                        : "text-[11.5px] text-[#7A7670] dark:text-[#96928B]"
                    }
                  >
                    {f().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        <View class="flex-row items-center gap-1.5 rounded-lg border border-[#E6E4DF] dark:border-[#2C2A27] bg-[#FAF9F7] dark:bg-[#1A1917] px-2.5 py-1" style={{ width: 220 }}>
          <Ico icon={Search} size={12} class="text-[#94908A]" />
          <View class="flex-1">
            <Input
              value={localQuery()}
              placeholder="筛选动态关键词…"
              onChange={(e) => localQuery.set(e.value)}
              class="text-[12px] text-[#181715] dark:text-[#F5F4F0]"
            />
          </View>
          <If when={localQuery() !== ""}>
            <View onPress={() => localQuery.set("")} role="button" style={{ cursor: "pointer" }}>
              <Ico icon={X} size={11} class="text-[#94908A]" />
            </View>
          </If>
        </View>
      </View>

      {/* Centered 640pt Paper-Feel Social Card Stream */}
      <Scroll class="flex-1" contentClass="px-6 py-7 items-center">
        <View class="w-full flex-col gap-4" style={{ maxWidth: 640 }}>
          <If when={Boolean(streamError())}>
            <View class="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/25 px-4 py-3">
              <Text class="text-[12.5px] text-rose-700 dark:text-rose-300">{streamError()}</Text>
            </View>
          </If>

          <If
            when={!streamLoading()}
            else={<SipListSkeleton rows={5} />}
          >
            <If
              when={filteredPosts().length > 0}
              else={
                <View class="py-16 items-center gap-3">
                  <SipPixelFriend kind="read" />
                  <Text class="text-[17px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                    {socialFeeds().length === 0 ? "还没有订阅任何 X 或微博博主" : "当前筛选下暂无动态"}
                  </Text>
                  <Text class="text-[12.5px] text-[#7A7670] dark:text-[#9E9A93] text-center max-w-[380px]">
                    支持搜索订阅 X、微博、Bluesky 博主，或粘贴主页链接与 rsshub:// 路由；动态不打扰长文未读数，可随时翻译、收金句与生成海报。
                  </Text>
                  <View class="flex-row items-center gap-2.5 pt-2">
                    <SipButton
                      label="搜索并订阅博主"
                      icon={Plus}
                      variant="primary"
                      onPress={() => openDiscoverPage("social")}
                    />
                    <SipButton
                      label="配置 Cookie / API / RSSHub"
                      icon={Settings}
                      variant="secondary"
                      onPress={() => openSettingsPage("feeds")}
                    />
                  </View>
                </View>
              }
            >
              <Each of={filteredPosts()}>
                {(art) => {
                  const meta = () => resolveMetaOrFallback(art());
                  const badge = () => platformBadgeMeta(meta().platform);
                  const bodyText = () =>
                    extractSocialPlainText(
                      stripLegacyQuotedTail(
                        art().contentHtml || art().summary || art().title,
                        Boolean(meta().quoted)
                      )
                    );
                  const isLongBody = () => bodyText().length > 220;
                  const bodyExpanded = () => Boolean(expandedBodyIds()[art().id]);
                  const quoteExpanded = () => Boolean(expandedQuoteIds()[art().id]);
                  const zhText = () => translatedMap()[art().id] || "";
                  return (
                    <View
                      testID={`social-post-${art().id}`}
                      class="rounded-2xl border border-[#EAE6DF] dark:border-[#262420] bg-white dark:bg-[#181715] p-5 flex-col gap-3.5"
                    >
                      {/* Post Author Header */}
                      <View class="flex-row items-center justify-between gap-3">
                        <View
                          onPress={() => {
                            const f = socialFeeds().find((x) => x.id === art().sourceId);
                            if (f) void selectChannel({ mode: "social", feedId: f.id, label: f.title });
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-2.5 flex-1 min-w-0"
                        >
                          <SocialAvatar
                            avatar={meta().avatar}
                            author={meta().author}
                            platform={meta().platform}
                            size={36}
                            ringBgClass="border-white dark:border-[#181715]"
                          />
                          <View class="flex-1 min-w-0">
                            <View class="flex-row items-center gap-1.5">
                              <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                                {meta().author}
                              </Text>
                              <View class={`rounded-md px-1.5 py-0.5 ${badge().pillClass}`}>
                                <Text class={`text-[10px] font-medium ${badge().textClass}`}>
                                  {badge().label}
                                </Text>
                              </View>
                            </View>
                            <View class="flex-row items-center gap-1.5">
                              <If when={meta().handle !== ""}>
                                <Text class="line-clamp-1 text-[11.5px] text-[#8E8A84]">
                                  {meta().handle}
                                </Text>
                              </If>
                              <If when={art().publishedTs > 0}>
                                <Text class="text-[11px] text-[#A29E97]">
                                  {`· ${formatRelativeTime(art().publishedTs)}`}
                                </Text>
                              </If>
                            </View>
                          </View>
                        </View>
                      </View>

                      {/* Main Micro-Post Copy & Bilingual Translation (respects mode, order & style) */}
                      {(() => {
                        const mode = () => streamBilingualMode();
                        const order = () => sipSettings().bilingualOrder ?? "orig-first";
                        const style = () => sipSettings().bilingualStyle ?? "subtle";
                        const hasZh = () => zhText() !== "";
                        const showOrig = () => mode() !== "zh" || !hasZh();
                        const showZh = () => mode() !== "orig" && hasZh();
                        const revealed = () => Boolean(revealedCardIds()[art().id]);

                        const origNode = (
                          <View class="gap-1.5" style={mode() === "bilingual" && order() === "zh-first" && hasZh() ? { opacity: 0.72 } : undefined}>
                            <Text
                              class={
                                isLongBody() && !bodyExpanded()
                                  ? "line-clamp-5 text-[15px] leading-[25px] text-[#1F1D1A] dark:text-[#EFECE6]"
                                  : "text-[15px] leading-[25px] text-[#1F1D1A] dark:text-[#EFECE6]"
                              }
                              style={{ fontFamily: activeFontFamily() }}
                            >
                              {bodyText()}
                            </Text>
                            <If when={isLongBody()}>
                              <View
                                onPress={() =>
                                  expandedBodyIds.update((m) => ({ ...m, [art().id]: !m[art().id] }))
                                }
                                role="button"
                                style={{ cursor: "pointer", alignSelf: "flex-start" }}
                                class="rounded-md px-2 py-0.5 bg-[#F5F3EE] dark:bg-[#23221E] hover:opacity-85 active:opacity-75"
                              >
                                <Text class="text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                                  {bodyExpanded() ? "收起长文" : "展开全文"}
                                </Text>
                              </View>
                            </If>
                          </View>
                        );

                        const zhNode = () => {
                          if (style() === "blur" && mode() === "bilingual" && !revealed()) {
                            return (
                              <View
                                onPress={() => revealedCardIds.update((m) => ({ ...m, [art().id]: true }))}
                                role="button"
                                style={{ cursor: "pointer", alignSelf: "flex-start" }}
                                class="rounded-lg bg-[#F3F0E9] dark:bg-[#1F1E1A] hover:bg-[#EAE5DC] px-3 py-1.5"
                              >
                                <Text class="text-[12px] text-[#7A756C] dark:text-[#9E998E]">
                                  点击显现中文对照
                                </Text>
                              </View>
                            );
                          }
                          const primary = order() === "zh-first" || mode() === "zh";
                          const textEl = (
                            <Text
                              class={
                                primary
                                  ? "text-[15px] leading-[25px] text-[#1F1D1A] dark:text-[#EFECE6]"
                                  : style() === "tint"
                                    ? "text-[14px] leading-[23px] text-[#7A5230] dark:text-[#D4A87E]"
                                    : "text-[14px] leading-[23px] text-[#5D5850] dark:text-[#A9A398]"
                              }
                              style={{ fontFamily: activeFontFamily() }}
                            >
                              {zhText()}
                            </Text>
                          );
                          return style() === "paper" ? (
                            <View class="rounded-xl bg-[#F8F5EF] dark:bg-[#1B1A17] px-3.5 py-2.5">
                              {textEl}
                            </View>
                          ) : textEl;
                        };

                        return (
                          <View class="gap-1.5">
                            <If when={showZh() && order() === "zh-first"}>{zhNode()}</If>
                            <If when={showOrig()}>{origNode}</If>
                            <If when={showZh() && order() !== "zh-first"}>{zhNode()}</If>
                          </View>
                        );
                      })()}

                      {/* Inline Video / GIF Player */}
                      <If when={Boolean(meta().video || art().videoUrl)}>
                        <SocialVideoPlayer
                          video={
                            meta().video ?? {
                              url: resolveSocialMediaUrl(art().videoUrl!, "video"),
                              poster: meta().images[0] || (art().image ? resolveSocialMediaUrl(art().image!, "image") : null),
                            }
                          }
                          compact
                          originUrl={art().link}
                        />
                      </If>

                      {/* External Link Preview Cards */}
                      <Each
                        of={
                          meta().links && meta().links!.length > 0
                            ? meta().links!
                            : meta().linkCard
                              ? [meta().linkCard!]
                              : []
                        }
                      >
                        {(lc) => (
                          <View
                            onPress={() => void openUrl(lc().url)}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-3 rounded-xl border border-[#ECE8DF] dark:border-[#2E2C28] bg-[#FAF9F6] dark:bg-[#1D1C19] p-3 hover:bg-[#F3F1EB] dark:hover:bg-[#24231F]"
                          >
                            <If when={Boolean(lc().thumb)}>
                              <Image
                                src={lc().thumb!}
                                class="rounded-lg object-cover bg-[#ECEAE4]"
                                style={{ width: 56, height: 56, flexShrink: 0 }}
                              />
                            </If>
                            <View class="flex-1 min-w-0 gap-0.5">
                              <View class="flex-row items-center gap-1">
                                <Ico icon={Link2} size={10} class="text-[#8E8A84]" />
                                <Text class="text-[10.5px] text-[#8E8A84]">
                                  {lc().domain || "外链"}
                                </Text>
                              </View>
                              <Text class="line-clamp-1 text-[13px] font-medium text-[#1F1D1A] dark:text-[#F0EDE6]">
                                {lc().title || lc().url}
                              </Text>
                              <If when={Boolean(lc().description)}>
                                <Text class="line-clamp-1 text-[11.5px] text-[#7A7670] dark:text-[#9E9A93]">
                                  {lc().description}
                                </Text>
                              </If>
                            </View>
                          </View>
                        )}
                      </Each>

                      {/* Quoted / Reposted Soft Surface Card (Auto-collapsed to 2 lines, zero left vertical bar!) */}
                      <If when={Boolean(meta().quoted)}>
                        <View class="rounded-xl bg-[#F7F5F0] dark:bg-[#21201D] border border-[#ECE8DF] dark:border-[#2E2C28] p-3.5 gap-1.5">
                          <View class="flex-row items-center justify-between gap-2">
                            <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                              <Text class="text-[11px] text-[#8E8A84]">引用</Text>
                              <Text class="text-[12px] font-semibold text-[#3C3934] dark:text-[#DDD8CE]">
                                {meta().quoted!.author}
                              </Text>
                              <Text class="line-clamp-1 text-[11px] text-[#8E8A84]">{meta().quoted!.handle}</Text>
                            </View>
                            <If when={meta().quoted!.text.length > 100 || Boolean(meta().quoted!.video)}>
                              <View
                                onPress={() =>
                                  expandedQuoteIds.update((m) => ({ ...m, [art().id]: !m[art().id] }))
                                }
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="rounded px-1.5 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                              >
                                <Text class="text-[10.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                                  {quoteExpanded() ? "收起" : "展开"}
                                </Text>
                              </View>
                            </If>
                          </View>
                          <Text
                            class={
                              meta().quoted!.text.length > 100 && !quoteExpanded()
                                ? "line-clamp-2 text-[13px] leading-[21px] text-[#55524C] dark:text-[#B8B4AD]"
                                : "text-[13px] leading-[21px] text-[#55524C] dark:text-[#B8B4AD]"
                            }
                          >
                            {meta().quoted!.text}
                          </Text>
                          <If when={quoteExpanded() && Boolean(meta().quoted!.video)}>
                            <SocialVideoPlayer
                              video={meta().quoted!.video!}
                              compact
                              originUrl={meta().quoted!.url || art().link}
                            />
                          </If>
                        </View>
                      </If>

                      {/* Clean Image Grid with Lightbox Zoom */}
                      <If when={meta().images.length > 0}>
                        <View class="flex-row flex-wrap gap-2">
                          <Each of={meta().images.slice(0, 6)}>
                            {(imgUrl) => {
                              const single = () => meta().images.length === 1;
                              return (
                                <View
                                  onPress={() => openLightbox(meta().images, Math.max(0, meta().images.indexOf(imgUrl())))}
                                  role="button"
                                  style={{
                                    cursor: "pointer",
                                    width: single() ? "100%" : meta().images.length === 2 ? "48.8%" : "31.8%",
                                    height: single() ? 280 : 164,
                                  }}
                                  class="rounded-xl overflow-hidden border border-black/[0.06] dark:border-white/[0.08] bg-[#F3F1ED] dark:bg-[#22211E]"
                                >
                                  <Image
                                    src={imgUrl()}
                                    class="w-full h-full object-cover"
                                    style={{ width: "100%", height: "100%" }}
                                  />
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      </If>

                      {/* Quiet Action Footer */}
                      <View class="flex-row flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
                        <View class="flex-row items-center gap-1">
                          <View
                            onPress={() => void handleTranslatePost(art())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75"
                          >
                            <If
                              when={translatingId() === art().id}
                              else={<Ico icon={Languages} size={12} class="text-[#6E6B65] dark:text-[#9E9A93]" />}
                            >
                              <SipSpinner size={11} color={SIP_ACCENT.mark} />
                            </If>
                            <Text class="text-[11.5px] text-[#5C5952] dark:text-[#B5B0A6]">
                              {translatingId() === art().id
                                ? "翻译中…"
                                : zhText()
                                  ? "收起译文"
                                  : "翻译"}
                            </Text>
                          </View>

                          <View
                            onPress={() => void toggleArticleBookmark(art())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75"
                          >
                            <Ico
                              icon={Bookmark}
                              size={12}
                              class={art().isBookmarked ? SIP_ACCENT.icon : "text-[#6E6B65] dark:text-[#9E9A93]"}
                            />
                            <Text
                              class={
                                art().isBookmarked
                                  ? "text-[11.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]"
                                  : "text-[11.5px] text-[#5C5952] dark:text-[#B5B0A6]"
                              }
                            >
                              {art().isBookmarked ? "已收藏" : "收藏"}
                            </Text>
                          </View>

                          <View
                            onPress={() => void handleQuotePost(art(), meta())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75"
                          >
                            <Ico icon={Highlighter} size={12} class="text-[#6E6B65] dark:text-[#9E9A93]" />
                            <Text class="text-[11.5px] text-[#5C5952] dark:text-[#B5B0A6]">收金句</Text>
                          </View>

                          <View
                            onPress={() => handlePosterPost(art(), meta())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75"
                          >
                            <Ico icon={ImageIcon} size={12} class="text-[#6E6B65] dark:text-[#9E9A93]" />
                            <Text class="text-[11.5px] text-[#5C5952] dark:text-[#B5B0A6]">做海报</Text>
                          </View>
                        </View>

                        <View class="flex-row items-center gap-1">
                          <View
                            onPress={() => void handleOpenInReader(art())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75"
                          >
                            <Ico icon={BookOpen} size={12} class="text-[#6E6B65] dark:text-[#9E9A93]" />
                            <Text class="text-[11.5px] text-[#5C5952] dark:text-[#B5B0A6]">精读与朗读</Text>
                          </View>
                          <If when={Boolean(art().link)}>
                            <View
                              onPress={() => void openUrl(art().link)}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75"
                            >
                              <Ico icon={ExternalLink} size={11.5} class="text-[#8E8A84]" />
                              <Text class="text-[11.5px] text-[#8E8A84]">原文</Text>
                            </View>
                          </If>
                        </View>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </If>
          </If>
        </View>
      </Scroll>

      {/* Fullscreen Image Lightbox */}
      <MediaLightbox
        open={() => lightboxImages().length > 0}
        images={() => lightboxImages()}
        index={() => lightboxIndex()}
        onIndexChange={(next) => lightboxIndex.set(next)}
        onClose={() => {
          lightboxImages.set([]);
          lightboxIndex.set(0);
          lightboxActive.set(false);
        }}
      />
    </View>
  );
}
