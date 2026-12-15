/**
 * [INPUT]: depends on nsh primitives (Image, Scroll, Text, View), appStore (mediaShows, personalFeeds, sipSettings), discoverSearch (buildLinkDirectSpec, isDiscoverSubscribed, normDiscoverUrl), socialMeta (platformBadgeMeta), SipArt (SipSpinner), SipButton, Icons, types
 * [OUTPUT]: exports CommandSearchCanvas rendering Discover-style bookstore cards inside the wide Cmd+K Spotlight overlay for local knowledge hits (articles, episodes, books, highlights, notes), Apple Podcasts/YouTube, X/Weibo creators, Qiaomu columns, RSS/independent blogs, Hacker Books, and smart link actions
 * [POS]: Wide search result canvas rendered inside CommandModal when searching keywords or pasting links
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, Image, Scroll, Text, View } from "nsh";
import { mediaShows, personalFeeds, sipSettings } from "../store/appStore";
import type {
  BrainSearchHit,
  DiscoverPreviewTarget,
  DiscoveryItem,
  HackerBookEntry,
  MediaSearchResult,
  QiaomuSource,
  SocialSearchPerson,
} from "../types";
import { buildLinkDirectSpec, isDiscoverSubscribed, normDiscoverUrl } from "../utils/discoverSearch";
import { platformBadgeMeta } from "../utils/socialMeta";
import {
  BookOpen,
  Compass,
  Eye,
  FileText,
  FolderSync,
  Globe,
  Headphones,
  Highlighter,
  Ico,
  Mail,
  MessageCircle,
  Plus,
  Rss,
  Tv,
} from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";

export interface CommandSearchCanvasProps {
  query: () => string;
  isLinkMode: () => boolean;
  searchingLocal: () => boolean;
  searchingDiscover: () => boolean;
  knowledgeHits: () => BrainSearchHit[];
  knowledgeTotal: () => number;
  mediaResults: () => MediaSearchResult[];
  mediaWarning: () => string | null;
  socialResults: () => SocialSearchPerson[];
  rssResults: () => DiscoveryItem[];
  qiaomuMatches: () => QiaomuSource[];
  bookMatches: () => HackerBookEntry[];
  subscribingKey: () => string | null;
  onOpenLocalHit: (hit: BrainSearchHit) => void;
  onPreviewTarget: (target: DiscoverPreviewTarget) => void;
  onSubscribeSource: (opts: {
    key: string;
    kind: "media" | "rss" | "social" | "qiaomu";
    url: string;
    label: string;
    group?: string;
    qiaomuSourceId?: string;
  }) => void;
  onOpenSubscribedChannel: (opts: {
    kind: "media" | "rss" | "social" | "qiaomu";
    url: string;
    qiaomuSourceId?: string;
    title: string;
  }) => void;
  onOpenBookDiscover: (bookQuery: string) => void;
  onOpenFullDiscover: (q: string) => void;
  onLinkSingleRead: (raw: string) => void;
  onLinkSubscribe: (normalizedUrl: string, kind: "media" | "rss" | "social") => void;
}

function chunkRows<T>(list: T[], cols: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < list.length; i += cols) {
    rows.push(list.slice(i, i + cols));
  }
  return rows;
}

function hitMeta(h: BrainSearchHit): { icon: string; badge: string } {
  switch (h.kind) {
    case "episode":
      return { icon: h.sourceKind === "youtube" ? Tv : Headphones, badge: "单集" };
    case "highlight":
      return { icon: Highlighter, badge: "金句" };
    case "book":
      return { icon: BookOpen, badge: "电子书" };
    case "obsidian":
      return { icon: FolderSync, badge: "笔记" };
    default:
      return { icon: FileText, badge: "文章" };
  }
}

function dividerIcon(div: string): string {
  switch (div) {
    case "微信公众号":
      return MessageCircle;
    case "播客":
      return Headphones;
    case "Newsletter":
      return Mail;
    default:
      return Globe;
  }
}

export function CommandSearchCanvas(props: CommandSearchCanvasProps) {
  const trimmedQ = () => props.query().trim();
  const linkSpec = computed(() =>
    buildLinkDirectSpec(trimmedQ(), sipSettings().showSocial !== false)
  );
  const hasAnyResults = () =>
    props.knowledgeHits().length > 0 ||
    props.mediaResults().length > 0 ||
    (sipSettings().showSocial !== false && props.socialResults().length > 0) ||
    props.qiaomuMatches().length > 0 ||
    props.rssResults().length > 0 ||
    props.bookMatches().length > 0;

  return (
    <Scroll class="flex-1" contentClass="px-5 py-4 gap-6">
      <If
        when={!props.isLinkMode()}
        else={
          <View class="flex-col gap-3">
            <Text class="text-[12px] font-semibold text-muted-foreground">链接直达</Text>
            <If when={linkSpec().isSinglePost}>
              <View
                testID="cmd-link-single"
                onPress={() => props.onLinkSingleRead(trimmedQ())}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:bg-accent active:opacity-80"
              >
                <View class="flex-row items-center gap-3 flex-1 min-w-0">
                  <View class="w-9 h-9 rounded-lg bg-[#FFF3E6] dark:bg-[#322315] items-center justify-center">
                    <Ico icon={BookOpen} size={16} class="text-[#E96F1A]" />
                  </View>
                  <View class="flex-1 min-w-0 flex-col gap-0.5">
                    <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                      {linkSpec().singleLabel}
                    </Text>
                    <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                      立即抓取正文并在阅读器中打开
                    </Text>
                  </View>
                </View>
                <Text class="text-[11px] font-medium text-[#E96F1A]">精读 →</Text>
              </View>
            </If>

            <View
              testID="cmd-link-preview"
              onPress={() => props.onPreviewTarget(linkSpec().previewTarget)}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:bg-accent active:opacity-80"
            >
              <View class="flex-row items-center gap-3 flex-1 min-w-0">
                <View class="w-9 h-9 rounded-lg bg-muted items-center justify-center">
                  <Ico icon={Eye} size={16} class="text-muted-foreground" />
                </View>
                <View class="flex-1 min-w-0 flex-col gap-0.5">
                  <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                    {linkSpec().previewLabel}
                  </Text>
                  <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                    {linkSpec().normalizedUrl}
                  </Text>
                </View>
              </View>
              <Text class="text-[11px] font-medium text-muted-foreground">浮层内预览 →</Text>
            </View>

            <View
              testID="cmd-link-subscribe"
              onPress={() => props.onLinkSubscribe(linkSpec().normalizedUrl, linkSpec().kind)}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:bg-accent active:opacity-80"
            >
              <View class="flex-row items-center gap-3 flex-1 min-w-0">
                <View class="w-9 h-9 rounded-lg bg-muted items-center justify-center">
                  <Ico icon={Plus} size={16} class="text-foreground" />
                </View>
                <View class="flex-1 min-w-0 flex-col gap-0.5">
                  <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                    {linkSpec().subscribeLabel}
                  </Text>
                  <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                    订阅后自动拉取最新内容并打开频道
                  </Text>
                </View>
              </View>
              <Text class="text-[11px] font-medium text-foreground">订阅</Text>
            </View>
          </View>
        }
      >
        <View class="flex-col gap-6">
          {/* 1. Local Knowledge Hits */}
          <If when={props.knowledgeHits().length > 0 || props.searchingLocal()}>
            <View class="flex-col gap-2.5">
              <View class="flex-row items-center justify-between">
                <Text class="text-[13px] font-semibold text-foreground">
                  {props.knowledgeHits().length > 0
                    ? `站内已有（${props.knowledgeHits().length}${
                        props.knowledgeTotal() > props.knowledgeHits().length
                          ? ` / ${props.knowledgeTotal()}`
                          : ""
                      }）`
                    : "站内已有"}
                </Text>
                <If when={props.searchingLocal()}>
                  <View class="flex-row items-center gap-1.5">
                    <SipSpinner size={11} color="#E96F1A" />
                    <Text class="text-[11px] text-muted-foreground">检索中…</Text>
                  </View>
                </If>
              </View>
              <If when={props.knowledgeHits().length > 0}>
                <View class="flex-col gap-2.5">
                  <Each of={chunkRows(props.knowledgeHits(), 2)}>
                    {(row) => (
                      <View class="flex-row gap-3">
                        <Each of={row()}>
                          {(h) => {
                            const meta = hitMeta(h());
                            return (
                              <View
                                testID={`cmd-hit-${h().kind}-${h().id}`}
                                onPress={() => props.onOpenLocalHit(h())}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="flex-1 min-w-0 flex-row items-start gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 hover:bg-accent active:opacity-80"
                              >
                                <View class="w-7 h-7 rounded-lg bg-muted items-center justify-center mt-0.5" style={{ flexShrink: 0 }}>
                                  <Ico icon={meta.icon} size={13} class="text-muted-foreground" />
                                </View>
                                <View class="flex-1 min-w-0 flex-col gap-0.5">
                                  <View class="flex-row items-center gap-1.5">
                                    <Text class="line-clamp-1 text-[13px] font-semibold text-foreground flex-1">
                                      {h().title || h().snippet}
                                    </Text>
                                    <View class="rounded bg-muted px-1.5 py-0.5" style={{ flexShrink: 0 }}>
                                      <Text class="text-[10px] font-medium text-muted-foreground">
                                        {meta.badge}
                                      </Text>
                                    </View>
                                  </View>
                                  <If when={Boolean(h().subtitle)}>
                                    <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                      {h().subtitle}
                                    </Text>
                                  </If>
                                  <If when={Boolean(h().snippet) && h().snippet !== h().title}>
                                    <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                      {h().snippet}
                                    </Text>
                                  </If>
                                </View>
                              </View>
                            );
                          }}
                        </Each>
                        <If when={row().length < 2}>
                          <View class="flex-1" />
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>

          {/* 2. Video & Podcasts (Apple Podcasts / YouTube) */}
          <If when={props.mediaResults().length > 0 || props.searchingDiscover()}>
            <View class="flex-col gap-2.5">
              <View class="flex-row items-center justify-between">
                <Text class="text-[13px] font-semibold text-foreground">
                  {`视频与播客（${props.mediaResults().length}）`}
                </Text>
                <View class="flex-row items-center gap-2">
                  <If when={props.mediaWarning()}>
                    <Text class="text-[11.5px] text-[#B91C1C] dark:text-[#F87171]">
                      {props.mediaWarning()}
                    </Text>
                  </If>
                  <If when={props.searchingDiscover()}>
                    <View class="flex-row items-center gap-1.5">
                      <SipSpinner size={11} color="#E96F1A" />
                      <Text class="text-[11px] text-muted-foreground">搜索全网中…</Text>
                    </View>
                  </If>
                </View>
              </View>
              <If when={props.mediaResults().length > 0}>
                <View class="flex-col gap-2">
                  <Each of={props.mediaResults()}>
                    {(r) => {
                      const sub = () =>
                        isDiscoverSubscribed(r().feedUrl, "media", mediaShows(), personalFeeds());
                      const uKey = normDiscoverUrl(r().feedUrl);
                      const key = `media:${uKey}`;
                      const previewTarget: DiscoverPreviewTarget = {
                        kind: "media",
                        input: r().feedUrl,
                        title: r().title,
                        subtitle: r().author,
                        intro: r().intro,
                        cover: r().cover,
                        isVideo: r().isVideo,
                        hasDeep: r().hasDeep,
                      };
                      return (
                        <View class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 hover:bg-accent">
                          <View
                            onPress={() => props.onPreviewTarget(previewTarget)}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-1 min-w-0 flex-row items-center gap-3 overflow-hidden"
                          >
                            <If
                              when={r().cover}
                              else={
                                <View class="w-11 h-11 rounded-lg bg-muted items-center justify-center border border-border" style={{ flexShrink: 0 }}>
                                  <Ico
                                    icon={r().isVideo ? Tv : Headphones}
                                    size={17}
                                    class="text-muted-foreground"
                                  />
                                </View>
                              }
                            >
                              {(img) => (
                                <Image
                                  src={img()}
                                  class="rounded-lg border border-black/5 bg-muted"
                                  style={{ width: 44, height: 44, flexShrink: 0 }}
                                />
                              )}
                            </If>
                            <View class="flex-1 min-w-0 flex-col gap-0.5">
                              <View class="flex-row items-center gap-1.5">
                                <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                                  {r().title}
                                </Text>
                                <Text class="text-[11px] text-muted-foreground" style={{ flexShrink: 0 }}>
                                  {r().isVideo ? "· 视频" : "· 播客"}
                                </Text>
                              </View>
                              <Text class="line-clamp-1 text-[12px] text-muted-foreground">
                                {r().episodes
                                  ? `${r().author || "播客"} · ${r().episodes} 期`
                                  : r().author || (r().isVideo ? "YouTube 频道" : "播客")}
                              </Text>
                            </View>
                          </View>
                          <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                            <SipButton
                              size="xs"
                              variant="secondary"
                              icon={Eye}
                              label="预览"
                              testID={`cmd-discover-preview-media-${uKey}`}
                              onPress={() => props.onPreviewTarget(previewTarget)}
                            />
                            <SipButton
                              size="xs"
                              variant="primary"
                              icon={Plus}
                              label="订阅"
                              loading={() => props.subscribingKey() === key}
                              loadingLabel="订阅中…"
                              done={sub}
                              doneLabel="已订阅"
                              testID={`cmd-discover-sub-media-${uKey}`}
                              onPress={() => {
                                if (sub()) {
                                  props.onOpenSubscribedChannel({
                                    kind: "media",
                                    url: r().feedUrl,
                                    title: r().title,
                                  });
                                } else {
                                  props.onSubscribeSource({
                                    key,
                                    kind: "media",
                                    url: r().feedUrl,
                                    label: r().title,
                                  });
                                }
                              }}
                            />
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </View>
          </If>

          {/* 3. X & Weibo Creators */}
          <If when={sipSettings().showSocial !== false && props.socialResults().length > 0}>
            <View class="flex-col gap-2.5">
              <Text class="text-[13px] font-semibold text-foreground">
                {`X 与微博博主（${props.socialResults().length}）`}
              </Text>
              <View class="flex-col gap-2.5">
                <Each of={chunkRows(props.socialResults(), 2)}>
                  {(row) => (
                    <View class="flex-row gap-3">
                      <Each of={row()}>
                        {(p) => {
                          const sub = () =>
                            isDiscoverSubscribed(p().inputUrl, "social", mediaShows(), personalFeeds());
                          const badge = platformBadgeMeta(p().platform);
                          const key = `soc:${p().platform}:${p().id}`;
                          const previewTarget: DiscoverPreviewTarget = {
                            kind: "social",
                            input: p().inputUrl,
                            title: p().name,
                            platform: p().platform,
                            handle: p().handle,
                            avatar: p().avatar,
                            bio: p().bio,
                          };
                          return (
                            <View class="flex-1 min-w-0 flex-row items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 hover:bg-accent">
                              <View
                                onPress={() => props.onPreviewTarget(previewTarget)}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="flex-1 min-w-0 flex-row items-center gap-2.5 overflow-hidden"
                              >
                                <If
                                  when={p().avatar}
                                  else={
                                    <View class="w-9 h-9 rounded-full bg-muted items-center justify-center border border-border" style={{ flexShrink: 0 }}>
                                      <Text class="text-[12.5px] font-semibold text-sip-accent">
                                        {p().name.slice(0, 1).toUpperCase()}
                                      </Text>
                                    </View>
                                  }
                                >
                                  {(av) => (
                                    <Image
                                      src={av()}
                                      class="rounded-full bg-[#F5F1EA]"
                                      style={{ width: 36, height: 36, flexShrink: 0 }}
                                    />
                                  )}
                                </If>
                                <View class="flex-1 min-w-0 flex-col gap-0.5 overflow-hidden">
                                  <View class="flex-row items-center gap-1.5">
                                    <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                                      {p().name}
                                    </Text>
                                    <View class={`rounded px-1.5 py-0.5 ${badge.pillClass}`} style={{ flexShrink: 0 }}>
                                      <Text class={`text-[10px] font-medium ${badge.textClass}`}>
                                        {badge.label}
                                      </Text>
                                    </View>
                                  </View>
                                  <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                    {[p().handle, p().followers].filter(Boolean).join(" · ")}
                                  </Text>
                                  <If when={p().bio !== ""}>
                                    <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                      {p().bio}
                                    </Text>
                                  </If>
                                </View>
                              </View>
                              <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                                <SipButton
                                  size="xs"
                                  variant="secondary"
                                  label="预览"
                                  testID={`cmd-discover-preview-soc-${p().platform}-${p().id}`}
                                  onPress={() => props.onPreviewTarget(previewTarget)}
                                />
                                <SipButton
                                  size="xs"
                                  variant="primary"
                                  icon={Plus}
                                  label="订阅"
                                  loading={() => props.subscribingKey() === key}
                                  loadingLabel="订阅中…"
                                  done={sub}
                                  doneLabel="已订阅"
                                  testID={`cmd-discover-sub-soc-${p().platform}-${p().id}`}
                                  onPress={() => {
                                    if (sub()) {
                                      props.onOpenSubscribedChannel({
                                        kind: "social",
                                        url: p().inputUrl,
                                        title: p().name,
                                      });
                                    } else {
                                      props.onSubscribeSource({
                                        key,
                                        kind: "social",
                                        url: p().inputUrl,
                                        label: p().name,
                                      });
                                    }
                                  }}
                                />
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                      <If when={row().length < 2}>
                        <View class="flex-1" />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          {/* 4. Qiaomu Curated Columns */}
          <If when={props.qiaomuMatches().length > 0}>
            <View class="flex-col gap-2.5">
              <Text class="text-[13px] font-semibold text-foreground">
                {`乔木精选栏目（${props.qiaomuMatches().length}）`}
              </Text>
              <View class="flex-col gap-2.5">
                <Each of={chunkRows(props.qiaomuMatches(), 2)}>
                  {(row) => (
                    <View class="flex-row gap-3">
                      <Each of={row()}>
                        {(src) => {
                          const sub = () => src().subscribed !== false;
                          const key = `qm:${src().id}`;
                          const previewTarget: DiscoverPreviewTarget = {
                            kind: "qiaomu",
                            sourceId: src().id,
                            title: src().name,
                            divider: src().divider,
                            siteUrl: src().siteUrl,
                          };
                          return (
                            <View class="flex-1 min-w-0 flex-row items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 hover:bg-accent">
                              <View
                                onPress={() => props.onPreviewTarget(previewTarget)}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="flex-1 min-w-0 flex-row items-center gap-2.5 overflow-hidden"
                              >
                                <View class="w-8 h-8 rounded-lg bg-muted items-center justify-center" style={{ flexShrink: 0 }}>
                                  <Ico icon={dividerIcon(src().divider)} size={14} class="text-sip-accent" />
                                </View>
                                <View class="flex-1 min-w-0 flex-col gap-0.5">
                                  <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                                    {src().name}
                                  </Text>
                                  <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                    {`乔木精选 · ${src().divider}`}
                                  </Text>
                                </View>
                              </View>
                              <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                                <SipButton
                                  size="xs"
                                  variant="secondary"
                                  label="预览"
                                  testID={`cmd-discover-preview-qm-${src().id}`}
                                  onPress={() => props.onPreviewTarget(previewTarget)}
                                />
                                <SipButton
                                  size="xs"
                                  variant="primary"
                                  icon={Plus}
                                  label="订阅"
                                  loading={() => props.subscribingKey() === key}
                                  loadingLabel="订阅中…"
                                  done={sub}
                                  doneLabel="已订阅"
                                  testID={`cmd-discover-sub-qm-${src().id}`}
                                  onPress={() => {
                                    if (sub()) {
                                      props.onOpenSubscribedChannel({
                                        kind: "qiaomu",
                                        url: src().siteUrl || "",
                                        qiaomuSourceId: src().id,
                                        title: src().name,
                                      });
                                    } else {
                                      props.onSubscribeSource({
                                        key,
                                        kind: "qiaomu",
                                        url: src().siteUrl || "",
                                        qiaomuSourceId: src().id,
                                        label: src().name,
                                      });
                                    }
                                  }}
                                />
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                      <If when={row().length < 2}>
                        <View class="flex-1" />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          {/* 5. RSS & Independent Blogs */}
          <If when={props.rssResults().length > 0}>
            <View class="flex-col gap-2.5">
              <Text class="text-[13px] font-semibold text-foreground">
                {`RSS 与独立博客（${props.rssResults().length}）`}
              </Text>
              <View class="flex-col gap-2.5">
                <Each of={chunkRows(props.rssResults(), 2)}>
                  {(row) => (
                    <View class="flex-row gap-3">
                      <Each of={row()}>
                        {(item) => {
                          const sub = () =>
                            isDiscoverSubscribed(item().url, "rss", mediaShows(), personalFeeds());
                          const key = `rss:${normDiscoverUrl(item().url)}`;
                          const previewTarget: DiscoverPreviewTarget = {
                            kind: "rss",
                            url: item().url,
                            title: item().name,
                            subtitle: item().subtitle,
                            description: item().description,
                          };
                          return (
                            <View class="flex-1 min-w-0 flex-row items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 hover:bg-accent">
                              <View
                                onPress={() => props.onPreviewTarget(previewTarget)}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="flex-1 min-w-0 flex-col gap-0.5 overflow-hidden"
                              >
                                <View class="flex-row items-center gap-1.5">
                                  <Ico icon={Rss} size={13} class="text-muted-foreground" />
                                  <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground flex-1">
                                    {item().name}
                                  </Text>
                                </View>
                                <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                  {[item().subtitle, item().description].filter(Boolean).join(" · ")}
                                </Text>
                              </View>
                              <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                                <SipButton
                                  size="xs"
                                  variant="secondary"
                                  label="预览"
                                  testID={`cmd-discover-preview-rss-${item().id}`}
                                  onPress={() => props.onPreviewTarget(previewTarget)}
                                />
                                <SipButton
                                  size="xs"
                                  variant="primary"
                                  icon={Plus}
                                  label="订阅"
                                  loading={() => props.subscribingKey() === key}
                                  loadingLabel="订阅中…"
                                  done={sub}
                                  doneLabel="已订阅"
                                  testID={`cmd-discover-sub-rss-${item().id}`}
                                  onPress={() => {
                                    if (sub()) {
                                      props.onOpenSubscribedChannel({
                                        kind: "rss",
                                        url: item().url,
                                        title: item().name,
                                      });
                                    } else {
                                      props.onSubscribeSource({
                                        key,
                                        kind: "rss",
                                        url: item().url,
                                        label: item().name,
                                        group: item().subtitle,
                                      });
                                    }
                                  }}
                                />
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                      <If when={row().length < 2}>
                        <View class="flex-1" />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          {/* 6. Hacker Books */}
          <If when={props.bookMatches().length > 0}>
            <View class="flex-col gap-2.5">
              <Text class="text-[13px] font-semibold text-foreground">
                {`发现图书 · Hacker Books（${props.bookMatches().length}）`}
              </Text>
              <View class="flex-col gap-2.5">
                <Each of={chunkRows(props.bookMatches(), 2)}>
                  {(row) => (
                    <View class="flex-row gap-3">
                      <Each of={row()}>
                        {(b) => {
                          const title = b().tz ? `${b().tz} · ${b().t}` : b().t;
                          const meta = [(b().a || []).slice(0, 2).join(", "), b().y ? String(b().y) : ""]
                            .filter(Boolean)
                            .join(" · ");
                          return (
                            <View class="flex-1 min-w-0 flex-row items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 hover:bg-accent">
                              <View
                                onPress={() => props.onOpenBookDiscover(b().tz || b().t)}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="flex-1 min-w-0 flex-col gap-0.5 overflow-hidden"
                              >
                                <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                                  {title}
                                </Text>
                                <If when={Boolean(meta)}>
                                  <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                    {meta}
                                  </Text>
                                </If>
                              </View>
                              <SipButton
                                size="xs"
                                variant="secondary"
                                label="查看"
                                onPress={() => props.onOpenBookDiscover(b().tz || b().t)}
                              />
                            </View>
                          );
                        }}
                      </Each>
                      <If when={row().length < 2}>
                        <View class="flex-1" />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          {/* Empty state */}
          <If when={!props.searchingLocal() && !props.searchingDiscover() && !hasAnyResults()}>
            <View class="py-10 items-center px-6">
              <Text class="text-[13px] text-muted-foreground text-center">
                {`未找到与「${trimmedQ()}」相关的站内内容或全网源，可以换个词、粘贴链接，或输入 > 搜索命令`}
              </Text>
            </View>
          </If>

          {/* Subtle footer link to full Discover */}
          <View
            testID="cmd-search-discover"
            onPress={() => props.onOpenFullDiscover(trimmedQ())}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center justify-between rounded-xl border border-border bg-muted/60 px-4 py-2.5 hover:bg-accent active:opacity-80"
          >
            <View class="flex-row items-center gap-2 flex-1 min-w-0">
              <Ico icon={Compass} size={14} class="text-muted-foreground" />
              <Text class="line-clamp-1 text-[12px] text-muted-foreground">
                想去完整「探索发现」或搜在线书库（Gutenberg / 乔木书库）？
              </Text>
            </View>
            <Text class="text-[12px] font-medium text-foreground" style={{ flexShrink: 0 }}>
              前往探索发现 →
            </Text>
          </View>
        </View>
      </If>
    </Scroll>
  );
}
