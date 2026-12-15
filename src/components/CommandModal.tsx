/**
 * [INPUT]: depends on nsh primitives (computed, effect, keymap, Scroll, signal, Text, View), Dialog/Input from "nsh/base", sipApi, appStore, bookStore, hackerBooks, discoverSearch, commandCatalog, SipArt (SipSpinner), SipButton, Icons, format utilities, tokens
 * [OUTPUT]: 0-Tab 全局 Spotlight 搜索与命令面板（站内全文与音视频单集 + 零延迟本地发现目录 + 延时全网发现流式追加 + 行内静默订阅 + 预览抽屉直达 + > 纯命令模式 + 智能链接直达 + ↑↓ 键盘导航）。exports CommandModal
 * [POS]: Readwise/Linear-style unified Spotlight launcher mounted inside SipShell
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
  openDiscoverPreviewFromCommand,
  openEpisodeFromCommand,
  openSingleUrlInReader,
  personalFeeds,
  qiaomuSources,
  searchLibraryFromCommand,
  selectChannel,
  sipSettings,
  subscribeSmart,
  tryPromptSocialLogin,
  updateQiaomuSourceMeta,
} from "../store/appStore";
import { openBookReader } from "../store/bookStore";
import type { BrainSearchHit, DiscoveryItem, MediaSearchResult, SocialSearchPerson } from "../types";
import {
  buildLinkDirectSpec,
  buildLocalDiscoverCandidates,
  mergeRemoteDiscoverCandidates,
  normDiscoverUrl,
  type DiscoverCandidate,
} from "../utils/discoverSearch";
import { looksLikeLink } from "../utils/format";
import { SIP_BACKDROP } from "../utils/tokens";
import { buildCommandCatalog, type CommandAction } from "./commandCatalog";
import { loadCatalog, type Catalog } from "./hackerBooks";
import {
  BookOpen,
  CommandIcon,
  Compass,
  Eye,
  FileText,
  FolderSync,
  Globe,
  Headphones,
  Highlighter,
  Ico,
  Link2,
  MessageCircle,
  Plus,
  Rss,
  Search,
  Tv,
  X,
} from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";

interface PaletteRow {
  id: string;
  kind: "command" | "hit" | "discover" | "action";
  label: string;
  meta: string;
  icon: string;
  shortcut?: string;
  cand?: DiscoverCandidate;
  run: () => void;
}

interface PaletteSection {
  id: string;
  title: string;
  status?: "busy" | "done";
  rows: PaletteRow[];
}

export function CommandModal() {
  const query = signal("");
  const knowledgeHits = signal<BrainSearchHit[]>([]);
  const knowledgeTotal = signal(0);
  const localDiscoveryItems = signal<DiscoveryItem[]>([]);
  const remoteMediaHits = signal<MediaSearchResult[]>([]);
  const remoteSocialHits = signal<SocialSearchPerson[]>([]);
  const hbCatalog = signal<Catalog | null>(null);
  const fastBusy = signal(false);
  const remoteBusy = signal(false);
  const remoteDone = signal(false);
  const subscribingId = signal<string | null>(null);
  const selectedIndex = signal(0);
  const selectedRowId = signal<string | null>(null);
  const userNavigated = signal(false);

  let searchSeq = 0;
  let fastTimer: ReturnType<typeof setTimeout> | null = null;
  let remoteTimer: ReturnType<typeof setTimeout> | null = null;

  function clearTimers() {
    if (fastTimer) {
      clearTimeout(fastTimer);
      fastTimer = null;
    }
    if (remoteTimer) {
      clearTimeout(remoteTimer);
      remoteTimer = null;
    }
  }

  function resetSearchState() {
    clearTimers();
    searchSeq++;
    knowledgeHits.set([]);
    knowledgeTotal.set(0);
    localDiscoveryItems.set([]);
    remoteMediaHits.set([]);
    remoteSocialHits.set([]);
    fastBusy.set(false);
    remoteBusy.set(false);
    remoteDone.set(false);
  }

  function resetSelection() {
    selectedIndex.set(0);
    selectedRowId.set(null);
    userNavigated.set(false);
  }

  function closeModal() {
    commandOpen.set(false);
    query.set("");
  }

  effect(() => {
    if (!commandOpen()) {
      query.set("");
      resetSearchState();
      resetSelection();
      subscribingId.set(null);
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

  effect(() => {
    if (!commandOpen()) return;
    const rawQ = query().trim();
    resetSelection();
    resetSearchState();
    if (!rawQ || rawQ.startsWith(">") || looksLikeLink(rawQ)) {
      return;
    }

    const qLow = rawQ.toLowerCase();
    const hasStrongCmd = allCommands().some((c) => {
      const lbl = c.label.toLowerCase();
      return lbl === qLow || lbl.startsWith(qLow);
    });

    const seq = ++searchSeq;
    fastBusy.set(true);
    fastTimer = setTimeout(() => {
      void Promise.all([
        sipApi.hybridSearchKnowledge({ query: rawQ, limit: 8 }).catch(() => ({ hits: [], total: 0 })),
        sipApi.queryDiscovery("all", rawQ, 16).catch(() => ({ items: [], total: 0 })),
      ]).then(([brainRes, discRes]) => {
        if (seq !== searchSeq) return;
        knowledgeHits.set(brainRes.hits ?? []);
        knowledgeTotal.set(brainRes.total ?? (brainRes.hits ?? []).length);
        localDiscoveryItems.set(discRes.items ?? []);
        fastBusy.set(false);
      });
    }, 150);

    if (rawQ.length >= 2 && !hasStrongCmd) {
      remoteBusy.set(true);
      remoteTimer = setTimeout(() => {
        const socialOn = sipSettings().showSocial !== false;
        void Promise.all([
          sipApi.searchMedia(rawQ).catch(() => ({ results: [] as MediaSearchResult[] })),
          socialOn
            ? sipApi.searchSocialPeople(rawQ, "all").catch(() => ({ results: [] as SocialSearchPerson[] }))
            : Promise.resolve({ results: [] as SocialSearchPerson[] }),
        ]).then(([mRes, sRes]) => {
          if (seq !== searchSeq) return;
          remoteMediaHits.set(mRes.results ?? []);
          remoteSocialHits.set(sRes.results ?? []);
          remoteBusy.set(false);
          remoteDone.set(true);
        });
      }, 400);
    }
  });

  function hitToRow(h: BrainSearchHit): PaletteRow {
    const icon =
      h.kind === "highlight"
        ? Highlighter
        : h.kind === "book"
          ? BookOpen
          : h.kind === "obsidian"
            ? FolderSync
            : h.kind === "episode"
              ? h.sourceKind === "youtube"
                ? Tv
                : Headphones
              : FileText;
    const meta =
      h.kind === "highlight"
        ? `金句${h.subtitle ? ` · ${h.subtitle}` : ""}`
        : h.kind === "book"
          ? `电子书架${h.subtitle ? ` · ${h.subtitle}` : ""}`
          : h.kind === "obsidian"
            ? `本地笔记${h.subtitle ? ` · ${h.subtitle}` : ""}`
            : h.kind === "episode"
              ? h.subtitle || "音视频单集"
              : h.subtitle || "文章";
    return {
      id: `hit-${h.kind}-${h.id}`,
      kind: "hit",
      label: h.title || h.snippet,
      meta,
      icon,
      run: () => {
        if (h.kind === "book") void openBookReader(h.id);
        else if (h.kind === "highlight") void selectChannel({ mode: "highlights", label: "金句与海报" });
        else if (h.kind === "episode") void openEpisodeFromCommand(h.id);
        else void openArticleFromCommand(h.id);
      },
    };
  }

  function openDiscoverCandidate(cand: DiscoverCandidate) {
    if (cand.kind === "book") {
      openDiscoverBookFromCommand(cand.bookQuery || cand.title);
      return;
    }
    if (cand.subscribed) {
      if (cand.kind === "qiaomu" && cand.qiaomuSourceId) {
        void selectChannel({ mode: "qiaomu", sourceId: cand.qiaomuSourceId, label: cand.title });
        return;
      }
      if (cand.kind === "media") {
        const k = normDiscoverUrl(cand.url);
        const show = mediaShows().find(
          (s) => normDiscoverUrl(s.feedUrl) === k || (s.link ? normDiscoverUrl(s.link) === k : false)
        );
        if (show) {
          void selectChannel({ mode: "media", showId: show.id, label: show.title });
          return;
        }
      } else {
        const k = normDiscoverUrl(cand.url);
        const feed = personalFeeds().find((f) => normDiscoverUrl(f.url) === k);
        if (feed) {
          void selectChannel({
            mode: feed.feedKind === "social" ? "social" : "personal",
            feedId: feed.id,
            label: feed.title,
          });
          return;
        }
      }
    }
    if (cand.previewTarget) {
      openDiscoverPreviewFromCommand(cand.previewTarget);
    } else {
      openDiscoverPage(undefined, undefined, cand.title);
    }
  }

  function discoverCandidateIcon(cand: DiscoverCandidate): string {
    if (cand.kind === "book") return BookOpen;
    if (cand.kind === "social") return MessageCircle;
    if (cand.kind === "media") return cand.isVideo ? Tv : Headphones;
    if (cand.subtitle.includes("独立博客")) return Globe;
    return Rss;
  }

  async function handleInlineSubscribe(cand: DiscoverCandidate, retried = false) {
    if (subscribingId()) return;
    subscribingId.set(cand.id);
    try {
      if (cand.kind === "qiaomu" && cand.qiaomuSourceId) {
        await updateQiaomuSourceMeta(cand.qiaomuSourceId, { subscribed: true });
      } else if (cand.subscribeKind && cand.subscribeKind !== "qiaomu" && cand.url) {
        await subscribeSmart(cand.url, cand.subscribeKind, cand.groupHint, false);
      }
    } catch (e) {
      const handled = await tryPromptSocialLogin(e, {
        url: cand.url,
        label: cand.title,
        retried,
        onRetry: () => handleInlineSubscribe(cand, true),
      });
      if (handled) {
        closeModal();
        return;
      }
      notify(`订阅「${cand.title}」失败：${String(e)}`, "error");
    } finally {
      subscribingId.set(null);
    }
  }

  async function handleLinkDirectSubscribe(url: string, kind: "media" | "rss" | "social", retried = false) {
    try {
      await subscribeSmart(url, kind, undefined, true);
    } catch (e) {
      const handled = await tryPromptSocialLogin(e, {
        url,
        label: url,
        retried,
        onRetry: () => handleLinkDirectSubscribe(url, kind, true),
      });
      if (!handled) notify(`订阅失败：${String(e)}`, "error");
    }
  }

  function cmdToRow(c: CommandAction): PaletteRow {
    return {
      id: c.id,
      kind: "command",
      label: c.label,
      meta: c.group,
      icon: c.icon,
      shortcut: c.shortcut,
      run: c.run,
    };
  }

  const sections = computed<PaletteSection[]>(() => {
    const rawQ = query().trim();
    const list = allCommands();

    if (!rawQ) {
      return [
        {
          id: "sec-default",
          title: "快捷导航与命令",
          rows: list.slice(0, 18).map(cmdToRow),
        },
      ];
    }

    if (rawQ.startsWith(">")) {
      const cmdQ = rawQ.slice(1).trim().toLowerCase();
      const matched = cmdQ
        ? list.filter((c) => c.label.toLowerCase().includes(cmdQ) || c.group.toLowerCase().includes(cmdQ))
        : list.slice(0, 20);
      const strong = cmdQ
        ? matched.filter((c) => {
            const lbl = c.label.toLowerCase();
            return lbl === cmdQ || lbl.startsWith(cmdQ);
          })
        : [];
      const ordered = [...strong, ...matched.filter((c) => !strong.includes(c))].slice(0, 24);
      return ordered.length > 0 ? [{ id: "sec-cmd-only", title: "命令面板", rows: ordered.map(cmdToRow) }] : [];
    }

    if (looksLikeLink(rawQ)) {
      const spec = buildLinkDirectSpec(rawQ, sipSettings().showSocial !== false);
      const rows: PaletteRow[] = [];
      if (spec.isSinglePost) {
        rows.push({
          id: "cmd-link-single",
          kind: "action",
          label: spec.singleLabel,
          meta: "精读",
          icon: BookOpen,
          shortcut: "↵",
          run: () => void openSingleUrlInReader(rawQ),
        });
      }
      rows.push(
        {
          id: "cmd-link-preview",
          kind: "action",
          label: spec.previewLabel,
          meta: "预览",
          icon: Eye,
          shortcut: spec.isSinglePost ? undefined : "↵",
          run: () => openDiscoverPreviewFromCommand(spec.previewTarget),
        },
        {
          id: "cmd-link-subscribe",
          kind: "action",
          label: spec.subscribeLabel,
          meta: "订阅",
          icon: Plus,
          run: () => void handleLinkDirectSubscribe(spec.normalizedUrl, spec.kind),
        }
      );
      return [{ id: "sec-link", title: "链接直达", rows }];
    }

    const qLow = rawQ.toLowerCase();
    const matchedCmds = list.filter(
      (c) => c.label.toLowerCase().includes(qLow) || c.group.toLowerCase().includes(qLow)
    );
    const strongCmds = matchedCmds.filter((c) => {
      const lbl = c.label.toLowerCase();
      return lbl === qLow || lbl.startsWith(qLow);
    });
    const otherCmds = matchedCmds.filter((c) => !strongCmds.includes(c));

    const localHitRows = knowledgeHits().slice(0, 5).map(hitToRow);
    const localFooterRow: PaletteRow = {
      id: "cmd-search-local",
      kind: "action",
      label:
        knowledgeTotal() > 0
          ? `查看全部站内匹配结果（${knowledgeTotal()}）…`
          : `搜索本地文章与笔记：「${rawQ}」`,
      meta: "站内搜索",
      icon: Search,
      shortcut: localHitRows.length === 0 ? "↵" : undefined,
      run: () => void searchLibraryFromCommand(rawQ),
    };
    const localSec: PaletteSection = {
      id: "sec-local",
      title: knowledgeTotal() > 0 ? `站内已有（${localHitRows.length} / ${knowledgeTotal()}）` : "站内已有",
      rows: [...localHitRows, localFooterRow],
    };

    const showSocial = sipSettings().showSocial !== false;
    const localCands = buildLocalDiscoverCandidates({
      query: rawQ,
      qiaomuSources: qiaomuSources(),
      discoveryItems: localDiscoveryItems(),
      hackerBooks: hbCatalog()?.entries ?? [],
      shows: mediaShows(),
      feeds: personalFeeds(),
      limit: 6,
    });
    const mergedCands = mergeRemoteDiscoverCandidates({
      local: localCands,
      mediaResults: remoteMediaHits(),
      socialResults: remoteSocialHits(),
      shows: mediaShows(),
      feeds: personalFeeds(),
      showSocial,
      maxTotal: 8,
    });
    const discoverRows: PaletteRow[] = mergedCands.map((cand) => ({
      id: `disc-${cand.id}`,
      kind: "discover",
      label: cand.title,
      meta: cand.subtitle,
      icon: discoverCandidateIcon(cand),
      cand,
      run: () => openDiscoverCandidate(cand),
    }));
    const discoverFooterRow: PaletteRow = {
      id: "cmd-search-discover",
      kind: "action",
      label: `在探索发现查看全部「${rawQ}」结果 →`,
      meta: "探索发现",
      icon: Compass,
      run: () => openDiscoverPage(undefined, undefined, rawQ),
    };
    const discoverStatus: "busy" | "done" | undefined = remoteBusy()
      ? "busy"
      : remoteDone() && rawQ.length >= 2 && strongCmds.length === 0
        ? "done"
        : undefined;
    const discoverSec: PaletteSection = {
      id: "sec-discover",
      title: "探索发现",
      status: discoverStatus,
      rows: [...discoverRows, discoverFooterRow],
    };

    const out: PaletteSection[] = [];
    if (strongCmds.length > 0) {
      out.push({
        id: "sec-strong-cmds",
        title: "快捷命令",
        rows: strongCmds.slice(0, 3).map(cmdToRow),
      });
      out.push(localSec, discoverSec);
    } else if (localHitRows.length <= 1 && discoverRows.length > 0) {
      out.push(discoverSec, localSec);
      if (otherCmds.length > 0) {
        out.push({
          id: "sec-other-cmds",
          title: "相关频道与命令",
          rows: otherCmds.slice(0, 3).map(cmdToRow),
        });
      }
    } else {
      out.push(localSec, discoverSec);
      if (otherCmds.length > 0) {
        out.push({
          id: "sec-other-cmds",
          title: "相关频道与命令",
          rows: otherCmds.slice(0, 3).map(cmdToRow),
        });
      }
    }
    return out;
  });

  const flatRows = computed<PaletteRow[]>(() => sections().flatMap((s) => s.rows));

  const resolvedSelectedIndex = computed(() => {
    const list = flatRows();
    if (list.length === 0) return 0;
    if (userNavigated()) {
      const targetId = selectedRowId();
      if (targetId) {
        const found = list.findIndex((r) => r.id === targetId);
        if (found >= 0) return found;
      }
      return Math.max(0, Math.min(selectedIndex(), list.length - 1));
    }
    return 0;
  });

  const activeRowId = computed(() => flatRows()[resolvedSelectedIndex()]?.id ?? null);

  function moveSelection(delta: number) {
    const list = flatRows();
    if (list.length === 0) return;
    userNavigated.set(true);
    const cur = resolvedSelectedIndex();
    const next = (cur + delta + list.length) % list.length;
    selectedIndex.set(next);
    selectedRowId.set(list[next]?.id ?? null);
  }

  effect(() => {
    if (!commandOpen()) return;
    return keymap.bind(
      {
        down: () => moveSelection(1),
        up: () => moveSelection(-1),
      },
      { when: "always", repeat: true }
    );
  });

  function runRow(row: PaletteRow) {
    closeModal();
    row.run();
  }

  function runSelected() {
    const list = flatRows();
    const target = list[resolvedSelectedIndex()] ?? list[0];
    if (target) runRow(target);
  }

  return (
    <Dialog
      open={commandOpen()}
      closeOnBackdropPress={false}
      onOpenChange={(e) => {
        if (!e.open) closeModal();
      }}
      animation="fade"
      backdropStyle={{ backgroundColor: "rgba(24, 19, 15, 0.40)" }}
      class="flex-1 items-center pt-16 px-4 relative"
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
        style={{ width: 640, maxWidth: "92%", maxHeight: 560 }}
      >
        {/* Top Input Row */}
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
            placeholder="搜索文章、单集、书架、新播客/博主，粘贴链接，或输入 > 搜命令…"
            onChange={(e) => query.set(e.value)}
            onSubmit={runSelected}
            class="flex-1 text-[14px] text-foreground"
          />
          <If when={fastBusy()}>
            <SipSpinner size={13} color="#E96F1A" />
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

        {/* Unified 0-Tab Result Sections */}
        <Scroll class="flex-1" contentClass="px-2.5 py-2 gap-3">
          <If
            when={flatRows().length > 0}
            else={
              <View class="py-10 items-center">
                <Text class="text-[13px] text-muted-foreground">
                  {isCommandOnlyMode() ? "没有匹配的命令" : "没有匹配的内容或命令"}
                </Text>
              </View>
            }
          >
            <Each of={sections()} key={(s) => s.id}>
              {(sec) => (
                <View class="flex-col gap-0.5">
                  <View class="flex-row items-center justify-between px-2.5 pt-1 pb-1">
                    <Text class="text-[11px] font-medium text-muted-foreground">
                      {sec().title}
                    </Text>
                    <If when={sec().status === "busy"}>
                      <View class="flex-row items-center gap-1.5">
                        <SipSpinner size={11} color="#E96F1A" />
                        <Text class="text-[11px] text-muted-foreground">搜全网中…</Text>
                      </View>
                    </If>
                    <If when={sec().status === "done"}>
                      <Text class="text-[11px] text-muted-foreground">已补全全网结果</Text>
                    </If>
                  </View>

                  <Each of={sec().rows} key={(r) => r.id}>
                    {(row) => {
                      const isSel = () =>
                        activeRowId() === row().id && (query().trim() !== "" || userNavigated());
                      return (
                        <If
                          when={row().kind === "discover" && row().cand}
                          else={
                            <View
                              testID={row().id}
                              onPress={() => runRow(row())}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class={
                                isSel()
                                  ? "flex-row items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 bg-accent"
                                  : "flex-row items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 hover:bg-accent active:bg-muted"
                              }
                            >
                              <View class="flex-row items-center gap-2.5 flex-1 min-w-0 overflow-hidden">
                                <Ico icon={row().icon} size={14} class="text-muted-foreground" />
                                <Text class="line-clamp-1 text-[13px] text-foreground flex-1">
                                  {row().label}
                                </Text>
                              </View>
                              <View class="flex-row items-center gap-2" style={{ flexShrink: 0 }}>
                                <Text class="text-[11px] text-muted-foreground">{row().meta}</Text>
                                <If when={Boolean(row().shortcut)}>
                                  <View class="rounded border border-[#DFDDD6] dark:border-[#33312C] bg-[#F5F3EE] dark:bg-[#24231F] px-1.5 py-0.5">
                                    <Text class="text-[10px] font-mono text-muted-foreground">
                                      {row().shortcut}
                                    </Text>
                                  </View>
                                </If>
                              </View>
                            </View>
                          }
                        >
                          <View
                            class={
                              isSel()
                                ? "flex-row items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 bg-accent"
                                : "flex-row items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 hover:bg-accent"
                            }
                          >
                            <View
                              testID={row().id}
                              onPress={() => runRow(row())}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="flex-1 min-w-0 flex-row items-center gap-2.5 overflow-hidden py-0.5"
                            >
                              <Ico icon={row().icon} size={14} class="text-muted-foreground" />
                              <View class="flex-1 min-w-0 flex-col">
                                <Text class="line-clamp-1 text-[13px] font-medium text-foreground">
                                  {row().label}
                                </Text>
                                <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                                  {row().meta}
                                </Text>
                              </View>
                            </View>

                            <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                              <If
                                when={row().cand!.kind === "book"}
                                else={
                                  <SipButton
                                    size="xs"
                                    variant="primary"
                                    icon={Plus}
                                    label="订阅"
                                    loading={() => subscribingId() === row().cand!.id}
                                    loadingLabel="订阅中…"
                                    done={() => row().cand!.subscribed}
                                    doneLabel="已订阅"
                                    testID={`cmd-discover-sub-${row().cand!.id}`}
                                    onPress={() => {
                                      const cand = row().cand!;
                                      if (cand.subscribed) {
                                        runRow(row());
                                      } else {
                                        void handleInlineSubscribe(cand);
                                      }
                                    }}
                                  />
                                }
                              >
                                <SipButton
                                  size="xs"
                                  variant="secondary"
                                  label="查看"
                                  testID={`cmd-discover-view-${row().cand!.id}`}
                                  onPress={() => runRow(row())}
                                />
                              </If>
                            </View>
                          </View>
                        </If>
                      );
                    }}
                  </Each>
                </View>
              )}
            </Each>
          </If>
        </Scroll>

        {/* Footer Shortcut Legend */}
        <View class="flex-row items-center justify-between px-4 py-2 border-t border-border bg-muted">
          <View class="flex-row items-center gap-1.5">
            <Ico icon={CommandIcon} size={11} class="text-muted-foreground" />
            <Text class="text-[11px] text-muted-foreground">
              {isLinkMode()
                ? "↑↓ 选择 · ↵ 执行"
                : "↑↓ 选择 · ↵ 打开/预览 · > 仅搜命令"}
            </Text>
          </View>
          <Text class="text-[11px] text-muted-foreground">ESC 关闭</Text>
        </View>
      </View>
    </Dialog>
  );
}
