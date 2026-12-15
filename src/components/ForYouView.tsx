/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives, Menu from "nsh/desktop", sipApi, appStore, bookStore, tokens, format, Icons, SipButton, SipArt
 * [OUTPUT]: exports ForYouView unified cross-media recommendation studio (RSS + Video/Podcast + Ebooks) with local privacy-first scoring transparency, explainable reason pills, media-type filters, and More-Like / Not-Interested feedback loop
 * [POS]: Full-width smart editorial feed mounted in SipShell when activeChannel().mode === "recommend"
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { computed, effect, Image, Scroll, signal, Text, View } from "nsh";
import { Menu, type MenuItem } from "nsh/desktop";
import { sipApi } from "../api/client";
import {
  activeChannel,
  notify,
  openArticle,
  openDiscoverPage,
  openEpisode,
  selectChannel,
  sidebarVisible,
} from "../store/appStore";
import { openBookReader } from "../store/bookStore";
import { getAiMemoryMarkdown, openAiMemoryModal } from "../store/aiMemory";
import type { DiscoverPreviewTarget, RecommendFeedPayload, RecommendedItem } from "../types";
import { formatDuration, formatRelativeTime } from "../utils/format";
import { SIP_LAYOUT } from "../utils/tokens";
import {
  BookOpen,
  Clock,
  Compass,
  EyeOff,
  Feather,
  Heart,
  Ico,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Rss,
  Shuffle,
  Sun,
  Tv,
} from "./Icons";
import { PreviewDrawer } from "./PreviewDrawer";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipEmptyState } from "./SipEmptyState";
import { SipTooltip } from "./SipTooltip";

type KindFilter = "all" | "article" | "media" | "book";

export function ForYouView() {
  const kindFilter = signal<KindFilter>("all");
  const loading = signal(false);
  const data = signal<RecommendFeedPayload | null>(null);
  const dismissedIds = signal<Record<string, boolean>>({});
  const likedIds = signal<Record<string, boolean>>({});
  const previewTarget = signal<DiscoverPreviewTarget | null>(null);
  const batchSeed = signal(0);
  const seenIdsByKind: Record<KindFilter, Set<string>> = {
    all: new Set(),
    article: new Set(),
    media: new Set(),
    book: new Set(),
  };

  let loadSeq = 0;

  async function loadFeed(isNextBatch = false) {
    if (isNextBatch && loading()) return;
    const seq = ++loadSeq;
    loading.set(true);
    const kf = kindFilter();
    const seen = seenIdsByKind[kf];
    try {
      if (isNextBatch) {
        for (const it of data()?.items ?? []) {
          seen.add(it.id);
        }
        batchSeed.update((n) => n + 1);
      }
      const excludeIds = isNextBatch ? Array.from(seen) : [];
      const res = await sipApi.getRecommendFeed({
        limit: 18,
        kind: kf,
        excludeIds,
        seed: batchSeed(),
      });
      if (seq !== loadSeq) return;
      if (res.cycled) {
        seen.clear();
        for (const it of res.items) seen.add(it.id);
      }
      data.set(res);
      if (isNextBatch) {
        notify(res.cycled ? "已看完一轮，为你重新推荐" : "已为你换一批推荐");
      }
    } catch (e) {
      if (seq === loadSeq) {
        notify(`加载推荐失败：${String(e)}`, "error");
      }
    } finally {
      if (seq === loadSeq) {
        loading.set(false);
      }
    }
  }

  let lastMode = "";
  let lastFilter: KindFilter = "all";
  effect(() => {
    const mode = activeChannel().mode;
    const kf = kindFilter();
    if (mode === "recommend" && (mode !== lastMode || kf !== lastFilter || !data())) {
      lastMode = mode;
      lastFilter = kf;
      void loadFeed(false);
    } else if (mode !== "recommend") {
      lastMode = mode;
    }
  });

  const visibleItems = computed(() => {
    const items = data()?.items ?? [];
    const dis = dismissedIds();
    return items.filter((it) => !dis[it.id]);
  });

  async function openItem(it: RecommendedItem) {
    void sipApi
      .recordBehaviorEvent({
        itemId: it.id,
        itemKind: it.kind,
        sourceId: it.sourceId,
        eventType: "open",
        value: 1,
        metaText: `${it.title} ${it.summary.slice(0, 120)}`,
      })
      .catch(() => {});

    if (it.isExternal && it.actionKind === "preview_rss" && it.actionUrl) {
      previewTarget.set({
        kind: "rss",
        url: it.actionUrl,
        title: it.title,
        subtitle: it.sourceName,
        description: it.summary,
      });
      return;
    }
    if (it.isExternal && it.actionKind === "preview_media" && it.actionUrl) {
      previewTarget.set({
        kind: "media",
        input: it.actionUrl,
        title: it.title,
        subtitle: it.sourceName,
        intro: it.summary,
        cover: it.cover ?? undefined,
      });
      return;
    }
    if (it.isExternal && it.actionKind === "discover_book") {
      openDiscoverPage("books");
      return;
    }

    if (it.kind === "book") {
      await openBookReader(it.id);
      return;
    }
    if (it.kind === "media") {
      await selectChannel({ mode: "media", label: "视频与播客" });
      await openEpisode(it.id);
      return;
    }
    await selectChannel({ mode: "qiaomu", label: "今日精选" });
    await openArticle(it.id);
  }

  async function markMoreLike(it: RecommendedItem) {
    likedIds.update((m) => ({ ...m, [it.id]: true }));
    try {
      await sipApi.recordBehaviorEvent({
        itemId: it.id,
        itemKind: it.kind,
        sourceId: it.sourceId,
        eventType: "more_like",
        value: 1,
        metaText: `${it.title} ${it.summary.slice(0, 160)}`,
      });
      notify("已记住你的偏好，将推荐更多类似内容");
    } catch {
      // silent
    }
  }

  async function markNotInterested(it: RecommendedItem) {
    dismissedIds.update((m) => ({ ...m, [it.id]: true }));
    try {
      await sipApi.recordBehaviorEvent({
        itemId: it.id,
        itemKind: it.kind,
        sourceId: it.sourceId,
        eventType: "not_interested",
        value: 1,
        metaText: it.title,
      });
      notify(`已减少「${it.sourceName}」相关推荐（72 小时）`);
    } catch {
      // silent
    }
  }

  function openCardContextMenu(it: RecommendedItem, pos: { x: number; y: number }) {
    const items: MenuItem[] = [
      { label: "打开阅读 / 精听", onSelect: () => void openItem(it) },
      { type: "separator" },
      { label: "显示更多类似内容", onSelect: () => void markMoreLike(it) },
      { label: "不感兴趣（减少此类推荐）", onSelect: () => void markNotInterested(it) },
    ];
    void Menu.popup(items, pos);
  }

  function kindBadge(kind: RecommendedItem["kind"]) {
    if (kind === "book") return { label: "电子书", icon: BookOpen, tone: "#8C5E3C" };
    if (kind === "media") return { label: "视听", icon: Tv, tone: "#2B6CB0" };
    return { label: "文章", icon: Rss, tone: SIP_ACCENT.mark };
  }

  return (
    <If
      when={!previewTarget()}
      else={
        <PreviewDrawer
          target={() => previewTarget()!}
          onBack={() => previewTarget.set(null)}
        />
      }
    >
      <View testID="for-you-view" class="flex-1 bg-background flex-col overflow-hidden">
      {/* Unified 48px Top Header aligned to global baseline & traffic-light safe zone */}
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center justify-between px-6 border-b border-border bg-background"
        style={{
          height: SIP_LAYOUT.TOP_BAR_H,
          paddingLeft: sidebarVisible() ? 24 : SIP_LAYOUT.TRAFFIC_LIGHT_SAFE_LEFT,
        }}
      >
        <View class="flex-row items-center gap-2.5">
          <View
            onPress={() => sidebarVisible.update((v) => !v)}
            role="button"
            accessibilityLabel={sidebarVisible() ? "收起边栏" : "展开边栏"}
            tooltip={<SipTooltip label={() => (sidebarVisible() ? "收起边栏" : "展开边栏")} />}
            style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
            class="items-center justify-center rounded-md hover:bg-accent active:opacity-75"
          >
            <Ico
              icon={sidebarVisible() ? PanelLeftClose : PanelLeftOpen}
              size={15}
              class="text-muted-foreground"
            />
          </View>
          <Ico icon={Sun} size={15} class={SIP_ACCENT.icon} />
          <Text class="text-[14.5px] font-semibold text-foreground">
            为你推荐
          </Text>
        </View>

        <View class="flex-row items-center gap-2">
          <SipButton
            testID="for-you-memory-btn"
            label={() => (getAiMemoryMarkdown() ? "阅读记忆 · 已启用" : "阅读记忆")}
            size="sm"
            icon={Feather}
            variant="ghost"
            tooltip="编辑 MEMORY.md，定制推荐、漫步与 AI 伴读偏好"
            onPress={() => openAiMemoryModal()}
          />
          <SipButton
            label="换一批"
            loadingLabel="计算中…"
            size="sm"
            loading={() => loading()}
            icon={RefreshCw}
            variant="secondary"
            onPress={() => {
              dismissedIds.set({});
              void loadFeed(true);
            }}
          />
        </View>
      </View>

      {/* Main Scrollable Editorial Feed */}
      <Scroll class="flex-1" contentStyle={{ paddingHorizontal: 28, paddingVertical: 22, gap: 18 }}>
        {/* Filter Strip + Local Profile Transparency */}
        <View class="flex-row items-center justify-between flex-wrap gap-3">
          <View class="flex-row items-center gap-1.5">
            {(
              [
                ["all", "全部精选"],
                ["article", "文章"],
                ["media", "视频与播客"],
                ["book", "电子书"],
              ] as const
            ).map(([id, label]) => (
              <View
                onPress={() => kindFilter.set(id)}
                role="button"
                accessibilityLabel={label}
                style={{ cursor: "pointer" }}
                class={
                  kindFilter() === id
                    ? "rounded-lg bg-primary px-3 py-1.5"
                    : "rounded-lg bg-secondary hover:bg-muted px-3 py-1.5 active:opacity-75"
                }
              >
                <Text
                  class={
                    kindFilter() === id
                      ? "text-[12px] font-medium text-primary-foreground"
                      : "text-[12px] text-muted-foreground"
                  }
                >
                  {label}
                </Text>
              </View>
            ))}
          </View>

          <If when={Boolean(data())}>
            <Text class="text-[11.5px] text-muted-foreground">
              {data()!.signalCount > 0 ? `基于 ${data()!.signalCount} 条本地阅读偏好` : "本地偏好推荐"}
            </Text>
          </If>
        </View>

        {/* Loading State */}
        <If when={loading() && visibleItems().length === 0}>
          <View class="py-16 items-center justify-center gap-3">
            <SipSpinner size={22} />
            <Text class="text-[12.5px] text-muted-foreground">正在挑选推荐内容…</Text>
          </View>
        </If>

        {/* Empty State */}
        <If when={!loading() && visibleItems().length === 0}>
          <SipEmptyState
            kind="compass"
            title="暂无推荐内容"
            hint="先逛逛今日精选或书架，这里会自动贴合你的口味"
          />
        </If>

        {/* Unified Cross-Media Recommendation Cards */}
        <View class="gap-3" style={{ maxWidth: 920 }}>
          <Each of={visibleItems()}>
            {(item) => {
              const badge = () => kindBadge(item().kind);
              const isLiked = () => Boolean(likedIds()[item().id]);
              return (
                <View
                  onContextMenu={(e) => openCardContextMenu(item(), e.pagePosition)}
                  class="rounded-2xl border border-border bg-card hover:bg-accent/40 p-4 flex-row gap-4 items-start"
                >
                  <View class="flex-1 min-w-0 gap-2">
                    <View
                      onPress={() => void openItem(item())}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="gap-2 active:opacity-75"
                    >
                      {/* Top Meta Line: Kind + Source + Explainable Reason Capsule */}
                      <View class="flex-row items-center flex-wrap gap-2">
                        <View class="flex-row items-center gap-1 rounded-md bg-muted px-2 py-0.5">
                          <Ico icon={badge().icon} size={11} class="text-muted-foreground" />
                          <Text class="text-[10.5px] font-medium text-muted-foreground">
                            {badge().label}
                          </Text>
                        </View>

                        <View
                          class={
                            item().serendipity
                              ? "flex-row items-center gap-1 rounded-md bg-[#EEF4F0] dark:bg-[#1B2A22] px-2 py-0.5"
                              : "flex-row items-center gap-1 rounded-md bg-sip-dot/10 px-2 py-0.5"
                          }
                        >
                          <If when={item().isExternal}>
                            <Ico icon={Compass} size={10} class="text-[#3C6E52] dark:text-[#7EC49A]" />
                          </If>
                          <If when={!item().isExternal && item().serendipity}>
                            <Ico icon={Shuffle} size={10} class="text-[#3C6E52] dark:text-[#7EC49A]" />
                          </If>
                          <Text
                            class={
                              item().serendipity
                                ? "text-[10.5px] font-medium text-[#3C6E52] dark:text-[#7EC49A]"
                                : "text-[10.5px] font-medium text-sip-accent"
                            }
                          >
                            {item().reasonTag}
                          </Text>
                        </View>

                        <Text class="text-[11px] text-muted-foreground line-clamp-1">
                          {item().sourceName}
                          {item().publishedTs > 0 ? ` · ${formatRelativeTime(item().publishedTs)}` : ""}
                          {item().durationSec ? ` · ${formatDuration(item().durationSec!)}` : ""}
                        </Text>
                      </View>

                      {/* Title & Optional Chinese Translation */}
                      <View class="gap-0.5">
                        <Text class="line-clamp-2 text-[15px] font-semibold leading-[22px] text-foreground">
                          {item().titleZh || item().title}
                        </Text>
                        <If when={Boolean(item().titleZh && item().titleZh !== item().title)}>
                          <Text class="line-clamp-1 text-[12px] text-muted-foreground">
                            {item().title}
                          </Text>
                        </If>
                      </View>

                      {/* Summary */}
                      <If when={Boolean(item().summary)}>
                        <Text class="line-clamp-2 text-[12.5px] leading-[19px] text-muted-foreground">
                          {item().summary}
                        </Text>
                      </If>
                    </View>

                    {/* Bottom Reason Detail + Quick Local Feedback Controls (Zero Hover Jitter) */}
                    <View class="flex-row items-center justify-between pt-1">
                      <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                        <Ico icon={Clock} size={11} class="text-muted-foreground" />
                        <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                          {item().reasonDetail}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-1">
                        <View
                          onPress={() => void markMoreLike(item())}
                          role="button"
                          accessibilityLabel={isLiked() ? "已偏好此类内容" : "显示更多类似内容"}
                          style={{ cursor: "pointer" }}
                          class={
                            isLiked()
                              ? "flex-row items-center gap-1 rounded-md bg-sip-dot/10 px-2 py-1"
                              : "flex-row items-center gap-1 rounded-md hover:bg-accent px-2 py-1 active:opacity-75"
                          }
                        >
                          <Ico
                            icon={Heart}
                            size={11}
                            class={isLiked() ? SIP_ACCENT.text : "text-muted-foreground"}
                          />
                          <Text
                            class={
                              isLiked()
                                ? "text-[11px] font-medium text-sip-accent"
                                : "text-[11px] text-muted-foreground"
                            }
                          >
                            {isLiked() ? "已偏好" : "更多类似"}
                          </Text>
                        </View>
                        <View
                          onPress={() => void markNotInterested(item())}
                          role="button"
                          accessibilityLabel="不感兴趣"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 rounded-md hover:bg-accent px-2 py-1 active:opacity-75"
                        >
                          <Ico icon={EyeOff} size={11} class="text-muted-foreground" />
                          <Text class="text-[11px] text-muted-foreground">不感兴趣</Text>
                        </View>
                      </View>
                    </View>
                  </View>

                  {/* Optional Right Thumbnail (only for HTTP/HTTPS cover URLs) */}
                  <If when={Boolean(item().cover && item().cover!.startsWith("http"))}>
                    <View
                      onPress={() => void openItem(item())}
                      role="button"
                      style={{ width: 96, height: 72, flexShrink: 0, cursor: "pointer" }}
                      class="rounded-xl overflow-hidden border border-border bg-muted active:opacity-75"
                    >
                      <Image
                        src={item().cover!}
                        style={{ width: 96, height: 72 }}
                        class="object-cover"
                      />
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </Scroll>
    </View>
    </If>
  );
}
