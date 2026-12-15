/**
 * [INPUT]: depends on nsh primitives (computed, effect, keymap, Scroll, signal, Text, View), Dialog/Input from "nsh/base", sipApi, appStore, bookStore, hackerBooks, discoverSearch, commandCatalog, CommandSearchCanvas, PreviewDrawer, SipArt (SipSpinner), Icons, format utilities, tokens
 * [OUTPUT]: 形态 2 宽屏 Spotlight 搜索浮层与命令面板（空输入/> 为紧凑命令面板；输入关键词平滑展开为 920×680 书店式全站+全网发现搜索画布，回车原地搜索不跳转，点击预览在浮层内切入 PreviewDrawer 并可返回搜索结果，订阅原地生效不关窗）。exports CommandModal
 * [POS]: In-place wide search studio and command launcher mounted inside SipShell
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  commandOpen,
  mediaShows,
  notify,
  openArticleFromCommand,
  openDiscoverBookFromCommand,
  openDiscoverPage,
  openEpisodeFromCommand,
  openSingleUrlInReader,
  personalFeeds,
  qiaomuSources,
  selectChannel,
  sipSettings,
  subscribeSmart,
  tryPromptSocialLogin,
  updateQiaomuSourceMeta,
} from "../store/appStore";
import { openBookReader } from "../store/bookStore";
import type {
  BrainSearchHit,
  DiscoverPreviewTarget,
  DiscoveryItem,
  HackerBookEntry,
  MediaSearchResult,
  QiaomuSource,
  SocialSearchPerson,
} from "../types";
import { buildLinkDirectSpec, normDiscoverUrl } from "../utils/discoverSearch";
import { looksLikeLink } from "../utils/format";
import { SIP_BACKDROP } from "../utils/tokens";
import { buildCommandCatalog, type CommandAction } from "./commandCatalog";
import { CommandSearchCanvas } from "./CommandSearchCanvas";
import { loadCatalog, type Catalog } from "./hackerBooks";
import { CommandIcon, Ico, Link2, Search, X } from "./Icons";
import { PreviewDrawer } from "./PreviewDrawer";
import { SipSpinner } from "./SipArt";

export function CommandModal() {
  const query = signal("");
  const previewTarget = signal<DiscoverPreviewTarget | null>(null);
  const knowledgeHits = signal<BrainSearchHit[]>([]);
  const knowledgeTotal = signal(0);
  const mediaResults = signal<MediaSearchResult[]>([]);
  const mediaWarning = signal<string | null>(null);
  const socialResults = signal<SocialSearchPerson[]>([]);
  const rssResults = signal<DiscoveryItem[]>([]);
  const hbCatalog = signal<Catalog | null>(null);
  const searchingLocal = signal(false);
  const searchingDiscover = signal(false);
  const subscribingKey = signal<string | null>(null);
  const selectedCmdIdx = signal(0);
  const cmdNavigated = signal(false);

  let searchSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
  }

  function clearSearchResults() {
    clearTimer();
    searchSeq++;
    knowledgeHits.set([]);
    knowledgeTotal.set(0);
    mediaResults.set([]);
    mediaWarning.set(null);
    socialResults.set([]);
    rssResults.set([]);
    searchingLocal.set(false);
    searchingDiscover.set(false);
  }

  function closeModal() {
    clearSearchResults();
    previewTarget.set(null);
    commandOpen.set(false);
    query.set("");
    selectedCmdIdx.set(0);
    cmdNavigated.set(false);
  }

  effect(() => {
    if (!commandOpen()) {
      clearSearchResults();
      previewTarget.set(null);
      query.set("");
      subscribingKey.set(null);
      selectedCmdIdx.set(0);
      cmdNavigated.set(false);
      return;
    }
    if (!hbCatalog()) {
      void loadCatalog()
        .then((cat) => hbCatalog.set(cat))
        .catch(() => {});
    }
  });

  const allCommands = computed<CommandAction[]>(() => buildCommandCatalog());
  const isCommandOnlyMode = computed(() => query().trim().startsWith(">"));
  const isLinkMode = computed(() => {
    const raw = query().trim();
    return Boolean(raw) && !raw.startsWith(">") && looksLikeLink(raw);
  });
  const isWideSearchMode = computed(
    () => Boolean(previewTarget()) || (query().trim() !== "" && !isCommandOnlyMode())
  );

  const visibleCommands = computed<CommandAction[]>(() => {
    const raw = query().trim();
    const list = allCommands();
    if (!raw) return list.slice(0, 18);
    if (!raw.startsWith(">")) return [];
    const q = raw.slice(1).trim().toLowerCase();
    if (!q) return list.slice(0, 22);
    const matched = list.filter(
      (c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)
    );
    const strong = matched.filter((c) => {
      const lbl = c.label.toLowerCase();
      return lbl === q || lbl.startsWith(q);
    });
    return [...strong, ...matched.filter((c) => !strong.includes(c))].slice(0, 24);
  });

  const qiaomuMatches = computed<QiaomuSource[]>(() => {
    const q = query().trim().toLowerCase();
    if (!q || isCommandOnlyMode() || isLinkMode()) return [];
    return qiaomuSources()
      .filter((s) => `${s.name} ${s.originalName ?? ""} ${s.divider} ${s.category}`.toLowerCase().includes(q))
      .slice(0, 8);
  });

  const bookMatches = computed<HackerBookEntry[]>(() => {
    const q = query().trim().toLowerCase();
    if (!q || isCommandOnlyMode() || isLinkMode()) return [];
    const entries = hbCatalog()?.entries ?? [];
    return entries
      .filter((b) => `${b.t} ${b.tz ?? ""} ${(b.a || []).join(" ")}`.toLowerCase().includes(q))
      .slice(0, 6);
  });

  async function runUnifiedSearch(rawQ: string) {
    const q = rawQ.trim();
    clearTimer();
    if (!q || q.startsWith(">") || looksLikeLink(q)) {
      clearSearchResults();
      return;
    }
    const seq = ++searchSeq;
    searchingLocal.set(true);
    searchingDiscover.set(true);
    mediaWarning.set(null);

    const localPromise = sipApi
      .hybridSearchKnowledge({ query: q, limit: 12 })
      .then((res) => {
        if (seq !== searchSeq) return;
        knowledgeHits.set(res.hits ?? []);
        knowledgeTotal.set(res.total ?? (res.hits ?? []).length);
      })
      .catch(() => {
        if (seq === searchSeq) {
          knowledgeHits.set([]);
          knowledgeTotal.set(0);
        }
      })
      .finally(() => {
        if (seq === searchSeq) searchingLocal.set(false);
      });

    const socialOn = sipSettings().showSocial !== false;
    const discoverPromise = Promise.all([
      sipApi.searchMedia(q).catch((e) => ({ results: [] as MediaSearchResult[], warning: String(e) })),
      sipApi.queryDiscovery("all", q, 30).catch(() => ({ items: [] as DiscoveryItem[], total: 0 })),
      socialOn
        ? sipApi.searchSocialPeople(q, "all").catch(() => ({ results: [] as SocialSearchPerson[] }))
        : Promise.resolve({ results: [] as SocialSearchPerson[] }),
    ])
      .then(([mRes, dRes, sRes]) => {
        if (seq !== searchSeq) return;
        const baseMedia = mRes.results ?? [];
        const seenUrls = new Set(baseMedia.map((r) => normDiscoverUrl(r.feedUrl)));
        const pickMedia: MediaSearchResult[] = dRes.items
          .filter((it) => it.kind === "media" && !seenUrls.has(normDiscoverUrl(it.url)))
          .map((it) => ({
            title: it.name,
            origTitle: it.name,
            author: it.subtitle,
            intro: it.description,
            cover: it.cover ?? null,
            feedUrl: it.url,
            source: it.isVideo ? "youtube" : "podcast",
            isVideo: it.isVideo,
            hasDeep: it.hasDeep,
            curated: true,
            subscribed: false,
          }));
        mediaResults.set([...baseMedia, ...pickMedia]);
        mediaWarning.set(mRes.warning ?? null);
        rssResults.set(dRes.items.filter((it) => it.kind === "rss"));
        socialResults.set(sRes.results ?? []);
      })
      .finally(() => {
        if (seq === searchSeq) searchingDiscover.set(false);
      });

    await Promise.all([localPromise, discoverPromise]);
  }

  effect(() => {
    if (!commandOpen()) return;
    const rawQ = query().trim();
    selectedCmdIdx.set(0);
    cmdNavigated.set(false);
    clearTimer();
    if (!rawQ || rawQ.startsWith(">") || looksLikeLink(rawQ)) {
      clearSearchResults();
      return;
    }
    searchTimer = setTimeout(() => {
      void runUnifiedSearch(rawQ);
    }, 220);
  });

  effect(() => {
    if (!commandOpen()) return;
    return keymap.bind(
      "escape",
      () => {
        if (previewTarget()) {
          previewTarget.set(null);
          return;
        }
        closeModal();
      },
      { when: "always" }
    );
  });

  effect(() => {
    if (!commandOpen() || isWideSearchMode()) return;
    return keymap.bind(
      {
        down: () => {
          const len = visibleCommands().length;
          if (len === 0) return;
          cmdNavigated.set(true);
          selectedCmdIdx.update((i) => (i + 1) % len);
        },
        up: () => {
          const len = visibleCommands().length;
          if (len === 0) return;
          cmdNavigated.set(true);
          selectedCmdIdx.update((i) => (i - 1 + len) % len);
        },
      },
      { when: "always", repeat: true }
    );
  });

  function runCommand(cmd: CommandAction) {
    closeModal();
    cmd.run();
  }

  function handleSubmit() {
    if (!isWideSearchMode()) {
      const list = visibleCommands();
      const target = list[selectedCmdIdx()] ?? list[0];
      if (target) runCommand(target);
      return;
    }
    if (isLinkMode()) {
      const raw = query().trim();
      const spec = buildLinkDirectSpec(raw, sipSettings().showSocial !== false);
      if (spec.isSinglePost) {
        closeModal();
        void openSingleUrlInReader(raw);
      } else {
        previewTarget.set(spec.previewTarget);
      }
      return;
    }
    void runUnifiedSearch(query());
  }

  function handleOpenLocalHit(h: BrainSearchHit) {
    closeModal();
    if (h.kind === "book") {
      void openBookReader(h.id);
    } else if (h.kind === "highlight") {
      void selectChannel({ mode: "highlights", label: "金句与海报" });
    } else if (h.kind === "episode") {
      void openEpisodeFromCommand(h.id);
    } else {
      void openArticleFromCommand(h.id, h.sourceKind);
    }
  }

  async function handleSubscribeSource(
    opts: {
      key: string;
      kind: "media" | "rss" | "social" | "qiaomu";
      url: string;
      label: string;
      group?: string;
      qiaomuSourceId?: string;
    },
    retried = false
  ) {
    if (subscribingKey()) return;
    subscribingKey.set(opts.key);
    try {
      if (opts.kind === "qiaomu" && opts.qiaomuSourceId) {
        await updateQiaomuSourceMeta(opts.qiaomuSourceId, { subscribed: true });
      } else if (opts.kind !== "qiaomu" && opts.url) {
        await subscribeSmart(opts.url, opts.kind, opts.group, false);
      }
    } catch (e) {
      const handled = await tryPromptSocialLogin(e, {
        url: opts.url,
        label: opts.label,
        retried,
        onRetry: () => handleSubscribeSource(opts, true),
      });
      if (handled) {
        closeModal();
        return;
      }
      notify(`订阅「${opts.label}」失败：${String(e)}`, "error");
    } finally {
      subscribingKey.set(null);
    }
  }

  function handleOpenSubscribedChannel(opts: {
    kind: "media" | "rss" | "social" | "qiaomu";
    url: string;
    qiaomuSourceId?: string;
    title: string;
  }) {
    closeModal();
    if (opts.kind === "qiaomu" && opts.qiaomuSourceId) {
      void selectChannel({ mode: "qiaomu", sourceId: opts.qiaomuSourceId, label: opts.title });
      return;
    }
    const k = normDiscoverUrl(opts.url);
    if (opts.kind === "media") {
      const show = mediaShows().find(
        (s) => normDiscoverUrl(s.feedUrl) === k || (s.link ? normDiscoverUrl(s.link) === k : false)
      );
      if (show) void selectChannel({ mode: "media", showId: show.id, label: show.title });
      return;
    }
    const feed = personalFeeds().find((f) => normDiscoverUrl(f.url) === k);
    if (feed) {
      void selectChannel({
        mode: feed.feedKind === "social" ? "social" : "personal",
        feedId: feed.id,
        label: feed.title,
      });
    }
  }

  async function handleLinkSubscribe(
    normalizedUrl: string,
    kind: "media" | "rss" | "social",
    retried = false
  ) {
    try {
      await subscribeSmart(normalizedUrl, kind, undefined, true);
      closeModal();
    } catch (e) {
      const handled = await tryPromptSocialLogin(e, {
        url: normalizedUrl,
        label: normalizedUrl,
        retried,
        onRetry: () => handleLinkSubscribe(normalizedUrl, kind, true),
      });
      if (handled) {
        closeModal();
        return;
      }
      notify(`订阅失败：${String(e)}`, "error");
    }
  }

  return (
    <Dialog
      open={commandOpen()}
      closeOnBackdropPress={false}
      onOpenChange={(e) => {
        if (!e.open) closeModal();
      }}
      animation="fade"
      backdropStyle={{ backgroundColor: "rgba(24, 19, 15, 0.42)" }}
      class="flex-1 items-center pt-12 px-4 relative"
    >
      <View
        testID="command-backdrop"
        onPress={closeModal}
        focusable={false}
        class="absolute inset-0"
      />
      <View
        onPress={() => {}}
        macos={SIP_BACKDROP.popover}
        class="w-full rounded-2xl bg-popover/95 border border-border overflow-hidden flex-col shadow-2xl"
        style={
          isWideSearchMode()
            ? { width: 920, maxWidth: "94%", height: 680, maxHeight: "86%" }
            : { width: 620, maxWidth: "92%", maxHeight: 540 }
        }
      >
        <If
          when={previewTarget()}
          else={
            <>
              {/* Top Search Input Row */}
              <View class="flex-row items-center gap-2.5 px-4 py-3 border-b border-border">
                <Ico
                  icon={isLinkMode() ? Link2 : Search}
                  size={16}
                  class={isLinkMode() ? "text-[#E96F1A]" : "text-muted-foreground"}
                />
                <Input
                  testID="command-input"
                  value={query()}
                  autoFocus
                  placeholder="搜站内文章/单集/书架、全网播客/博主/博客，粘贴链接，或输入 > 搜命令…"
                  onChange={(e) => query.set(e.value)}
                  onSubmit={handleSubmit}
                  class="flex-1 text-[14px] text-foreground"
                />
                <If when={searchingLocal() || searchingDiscover()}>
                  <SipSpinner size={13} color="#E96F1A" />
                </If>
                <If when={isWideSearchMode() && !isLinkMode()}>
                  <View
                    testID="command-submit-btn"
                    onPress={() => void runUnifiedSearch(query())}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-lg bg-primary px-3 py-1 hover:opacity-90 active:opacity-80"
                  >
                    <Text class="text-[12px] font-medium text-primary-foreground">搜索</Text>
                  </View>
                </If>
                <View
                  testID="command-clear-btn"
                  onPress={() => {
                    if (query().trim() !== "") {
                      query.set("");
                    } else {
                      closeModal();
                    }
                  }}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="p-1 rounded hover:bg-accent active:opacity-75"
                >
                  <Ico icon={X} size={14} class="text-muted-foreground" />
                </View>
              </View>

              {/* Body: Wide Discover-style Canvas OR Compact Command List */}
              <If
                when={isWideSearchMode()}
                else={
                  <Scroll class="flex-1" contentClass="p-2.5 gap-0.5">
                    <If when={isCommandOnlyMode()}>
                      <Text class="px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted-foreground">
                        命令面板
                      </Text>
                    </If>
                    <If
                      when={visibleCommands().length > 0}
                      else={
                        <View class="py-10 items-center">
                          <Text class="text-[13px] text-muted-foreground">没有匹配的命令</Text>
                        </View>
                      }
                    >
                      <Each of={visibleCommands()} key={(c) => c.id}>
                        {(cmd, idx) => {
                          const isSel = () =>
                            idx() === selectedCmdIdx() && (isCommandOnlyMode() || cmdNavigated());
                          return (
                            <View
                              testID={cmd().id}
                              onPress={() => runCommand(cmd())}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class={
                                isSel()
                                  ? "flex-row items-center justify-between gap-2.5 rounded-xl px-3 py-2 bg-accent"
                                  : "flex-row items-center justify-between gap-2.5 rounded-xl px-3 py-2 hover:bg-accent active:bg-muted"
                              }
                            >
                              <View class="flex-row items-center gap-2.5 flex-1 min-w-0 overflow-hidden">
                                <Ico icon={cmd().icon} size={14} class="text-muted-foreground" />
                                <Text class="line-clamp-1 text-[13px] text-foreground flex-1">
                                  {cmd().label}
                                </Text>
                              </View>
                              <View class="flex-row items-center gap-2" style={{ flexShrink: 0 }}>
                                <Text class="text-[11px] text-muted-foreground">{cmd().group}</Text>
                                <If when={Boolean(cmd().shortcut)}>
                                  <View class="rounded border border-[#DFDDD6] dark:border-[#33312C] bg-[#F5F3EE] dark:bg-[#24231F] px-1.5 py-0.5">
                                    <Text class="text-[10px] font-mono text-muted-foreground">
                                      {cmd().shortcut}
                                    </Text>
                                  </View>
                                </If>
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                    </If>
                  </Scroll>
                }
              >
                <CommandSearchCanvas
                  query={() => query()}
                  isLinkMode={() => isLinkMode()}
                  searchingLocal={() => searchingLocal()}
                  searchingDiscover={() => searchingDiscover()}
                  knowledgeHits={() => knowledgeHits()}
                  knowledgeTotal={() => knowledgeTotal()}
                  mediaResults={() => mediaResults()}
                  mediaWarning={() => mediaWarning()}
                  socialResults={() => socialResults()}
                  rssResults={() => rssResults()}
                  qiaomuMatches={() => qiaomuMatches()}
                  bookMatches={() => bookMatches()}
                  subscribingKey={() => subscribingKey()}
                  onOpenLocalHit={handleOpenLocalHit}
                  onPreviewTarget={(target) => previewTarget.set(target)}
                  onSubscribeSource={(opts) => void handleSubscribeSource(opts)}
                  onOpenSubscribedChannel={handleOpenSubscribedChannel}
                  onOpenBookDiscover={(bq) => {
                    closeModal();
                    openDiscoverBookFromCommand(bq);
                  }}
                  onOpenFullDiscover={(q) => {
                    closeModal();
                    openDiscoverPage(undefined, undefined, q);
                  }}
                  onLinkSingleRead={(raw) => {
                    closeModal();
                    void openSingleUrlInReader(raw);
                  }}
                  onLinkSubscribe={(url, kind) => void handleLinkSubscribe(url, kind)}
                />
              </If>

              {/* Footer Shortcut Legend */}
              <View class="flex-row items-center justify-between px-4 py-2 border-t border-border bg-muted">
                <View class="flex-row items-center gap-1.5">
                  <Ico icon={CommandIcon} size={11} class="text-muted-foreground" />
                  <Text class="text-[11px] text-muted-foreground">
                    {isWideSearchMode()
                      ? "↵ 立即搜索 · 点卡片预览/原地订阅 · > 切换命令面板"
                      : "↑↓ 选择命令 · ↵ 执行 · 直接输入关键词搜索全站与全网"}
                  </Text>
                </View>
                <Text class="text-[11px] text-muted-foreground">ESC 关闭</Text>
              </View>
            </>
          }
        >
          {(t) => (
            <PreviewDrawer
              target={t}
              backLabel="返回搜索结果"
              embedded
              onBack={() => previewTarget.set(null)}
              onOpenContent={closeModal}
            />
          )}
        </If>
      </View>
    </Dialog>
  );
}
