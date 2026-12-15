/**
 * [INPUT]: Popup 在根层显示菜单。SIP_ACCENT 提供品牌橙。depends on ArtControls, nsh primitives (Dialog, effect, Image, Scroll, signal, Text, View), sipApi, appStore (cardDeckNavTick, companionPrefs, notify, activeChatProviderId, activeChatModel, previewSession), Icons, SipArt (SipSpinner), SipButton, SipEmptyState
 * [OUTPUT]: exports MediaCardDeckPanel unified full-width Joka-style 3:4 Xiaohongshu multi-slide workspace for Media Episodes, RSS Articles, Social Posts, and Preview Clips (with snapshot fallback, keyboard ←/→ paging, and full-screen Lightbox)
 * [POS]: Inline "卡片" tab inside both MediaCompanionPanel and ArticleReader right inspector
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Popup, popupAnchor } from "./Popup";
import { SIP_ACCENT } from "../utils/tokens";
import { cleanup, effect, Image, Scroll, signal, Text, View } from "nsh";
import { ArtFonts, DEFAULT_THEMES, type JokaThemeInfo } from "./ArtControls";
import { Dialog } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChatModel,
  activeChatProviderId,
  cardDeckNavTick,
  companionPrefs,
  escapeDismissTick,
  lightboxActive,
  lightboxNavTick,
  notify,
  openSettingsPage,
  previewSession,
  sipSettings,
} from "../store/appStore";
import type { RssArticle } from "../types";
import {
  ChevronDown,
  Download,
  Feather,
  FolderOpen,
  Ico,
  Maximize2,
  RefreshCw,
  Shuffle,
  X,
} from "./Icons";
import { SipAiCraftStage } from "./SipAiCraftStage";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipEmptyState } from "./SipEmptyState";

interface XhsSlideItem {
  kind: "cover" | "point" | "summary";
  kicker?: string;
  title: string;
  subtitle?: string;
  bullets: string[];
  quote?: string;
  timestamp?: string;
  imageUrl?: string;
}

interface CachedCardDeck {
  slides: XhsSlideItem[];
  images: string[];
  themeId: string;
  fontId: string;
  currentIdx: number;
  showTitle: string;
  episodeTitle: string;
  sourceLabel: string;
}

// Session-level LRU cache so switching tabs or revisiting articles/episodes opens cards in 0ms with zero spinner
const DECK_MEMORY_CACHE = new Map<string, CachedCardDeck>();

function rememberDeck(key: string, entry: CachedCardDeck) {
  if (DECK_MEMORY_CACHE.has(key)) DECK_MEMORY_CACHE.delete(key);
  DECK_MEMORY_CACHE.set(key, entry);
  if (DECK_MEMORY_CACHE.size > 24) {
    const oldest = DECK_MEMORY_CACHE.keys().next().value;
    if (oldest) DECK_MEMORY_CACHE.delete(oldest);
  }
}

export function MediaCardDeckPanel(props: {
  episodeId?: () => string;
  articleId?: () => string;
  article?: () => RssArticle | null;
  sourceKind?: "episode" | "article";
}) {
  const kind = () => props.sourceKind ?? (props.articleId ? "article" : "episode");
  const targetId = () => (kind() === "article" ? props.articleId?.() ?? "" : props.episodeId?.() ?? "");

  const slides = signal<XhsSlideItem[]>([]);
  const images = signal<string[]>([]);
  const themes = signal<JokaThemeInfo[]>(DEFAULT_THEMES);
  const activeTheme = signal<string>("magazine");
  const activeFont = signal<string>("auto");
  const currentIdx = signal(0);
  const showTitle = signal("");
  const episodeTitle = signal("");
  const sourceLabel = signal("");
  const lightboxOpen = signal(false);
  const moreStylesOpenAnchor = popupAnchor();
  const moreStylesOpen = signal(false);

  // Show 4 primary styles inline; if user picked one of the other 4, slot it into the 4th pill so active style is always visible!
  const visibleThemes = () => {
    const all = themes();
    if (all.length <= 4) return all;
    const primaryIds = ["magazine", "peach", "ink", "obsidian"];
    const primary = primaryIds
      .map((id) => all.find((t) => t.id === id))
      .filter((t): t is JokaThemeInfo => Boolean(t));
    const cur = activeTheme();
    if (!primary.some((t) => t.id === cur)) {
      const activeObj = all.find((t) => t.id === cur);
      if (activeObj && primary.length >= 4) {
        return [...primary.slice(0, 3), activeObj];
      }
    }
    return primary.slice(0, 4);
  };

  const generating = signal(false);
  const notGenerated = signal(false);
  const rendering = signal(false);
  const exporting = signal(false);
  const exportedDir = signal<string | null>(null);
  const errorMsg = signal<string | null>(null);

  let lastTargetKey: string | null = null;
  let loadSeq = 0;
  let lastNavN = cardDeckNavTick().n;
  let lastLightboxNavN = lightboxNavTick().n;
  let lastEscTick = escapeDismissTick();

  effect(() => {
    lightboxActive.set(lightboxOpen());
  });
  cleanup(() => lightboxActive.set(false));

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      if (lightboxOpen()) {
        lightboxOpen.set(false);
      } else if (moreStylesOpen()) {
        moreStylesOpen.set(false);
      }
    }
  });

  function syncMemoryCache() {
    const key = `${kind()}:${targetId()}`;
    if (!targetId() || slides().length === 0 || images().length === 0) return;
    rememberDeck(key, {
      slides: slides(),
      images: images(),
      themeId: activeTheme(),
      fontId: activeFont(),
      currentIdx: currentIdx(),
      showTitle: showTitle(),
      episodeTitle: episodeTitle(),
      sourceLabel: sourceLabel(),
    });
  }

  function stepSlide(dir: -1 | 1) {
    const total = images().length;
    if (total <= 1) return;
    currentIdx.set((currentIdx() + dir + total) % total);
    syncMemoryCache();
  }

  // Global keyboard ← / → paging (works both inline in Cards tab and in Lightbox!)
  effect(() => {
    const tick = cardDeckNavTick();
    if (tick.n !== lastNavN) {
      lastNavN = tick.n;
      stepSlide(tick.dir);
    }
  });
  effect(() => {
    const tick = lightboxNavTick();
    if (tick.n !== lastLightboxNavN) {
      lastLightboxNavN = tick.n;
      if (lightboxOpen()) {
        stepSlide(tick.dir);
      }
    }
  });

  async function renderDeck(
    list: XhsSlideItem[],
    themeId: string,
    fontId: string,
    sTitle: string,
    epTitle: string
  ) {
    if (list.length === 0) return;
    rendering.set(true);
    try {
      const res = await sipApi.renderXhsSlides({
        slides: list,
        themeId,
        fontId,
        showTitle: sTitle,
        episodeTitle: epTitle,
      });
      images.set(res.images);
      activeTheme.set(res.themeId);
      syncMemoryCache();
    } catch (e) {
      errorMsg.set(`渲染卡片失败：${String(e)}`);
    } finally {
      rendering.set(false);
    }
  }

  async function loadDeck(id: string, regenerate = false, fast = false, cacheOnly = false) {
    if (!id) return;
    const reqSeq = ++loadSeq;
    const currentKind = kind();
    if (!cacheOnly) {
      generating.set(true);
    }
    notGenerated.set(false);
    errorMsg.set(null);
    exportedDir.set(null);
    if (regenerate) {
      images.set([]);
    }
    try {
      const curArt = props.article?.();
      const articleSnap =
        currentKind === "article" &&
        curArt &&
        curArt.id === id &&
        (Boolean(previewSession()) || curArt.sourceId.startsWith("preview") || curArt.id.startsWith("clip:"))
          ? curArt
          : undefined;
      const res =
        currentKind === "article"
          ? await sipApi.generateArticleXhsSlides(
              id,
              regenerate,
              activeChatProviderId() || undefined,
              activeChatModel() || undefined,
              fast,
              cacheOnly,
              articleSnap
            )
          : await sipApi.generateXhsSlides(
              id,
              regenerate,
              activeChatProviderId() || undefined,
              activeChatModel() || undefined,
              fast,
              cacheOnly
            );
      if (reqSeq !== loadSeq || targetId() !== id) return;
      if (res.themes && res.themes.length > 0) {
        themes.set(res.themes);
      }
      if (res.notGenerated || res.slides.length === 0) {
        slides.set([]);
        images.set([]);
        showTitle.set(res.showTitle);
        episodeTitle.set(res.episodeTitle);
        notGenerated.set(true);
        return;
      }
      slides.set(res.slides);
      showTitle.set(res.showTitle);
      episodeTitle.set(res.episodeTitle);
      sourceLabel.set(res.source);
      currentIdx.set(0);
      await renderDeck(res.slides, activeTheme(), activeFont(), res.showTitle, res.episodeTitle);
    } catch (e) {
      if (reqSeq === loadSeq) {
        errorMsg.set(String(e));
      }
    } finally {
      if (reqSeq === loadSeq) {
        generating.set(false);
      }
    }
  }

  effect(() => {
    const id = targetId();
    const key = `${kind()}:${id}`;
    if (id && key !== lastTargetKey) {
      lastTargetKey = key;
      exportedDir.set(null);
      lightboxOpen.set(false);
      errorMsg.set(null);
      notGenerated.set(false);
      const cached = DECK_MEMORY_CACHE.get(key);
      if (cached && cached.images.length > 0) {
        slides.set(cached.slides);
        images.set(cached.images);
        activeTheme.set(cached.themeId);
        activeFont.set(cached.fontId);
        currentIdx.set(Math.min(cached.currentIdx, cached.images.length - 1));
        showTitle.set(cached.showTitle);
        episodeTitle.set(cached.episodeTitle);
        sourceLabel.set(cached.sourceLabel);
        return;
      }
      slides.set([]);
      images.set([]);
      currentIdx.set(0);
      const shouldAuto = Boolean(sipSettings().autoGenerateCards);
      void loadDeck(id, false, false, !shouldAuto);
    }
  });

  function switchTheme(themeId: string) {
    if (rendering()) return;
    moreStylesOpen.set(false);
    activeTheme.set(themeId);
    exportedDir.set(null);
    if (!generating() && slides().length > 0) {
      void renderDeck(slides(), themeId, activeFont(), showTitle(), episodeTitle());
    }
  }

  function switchFont(fontId: string) {
    if (rendering()) return;
    activeFont.set(fontId);
    exportedDir.set(null);
    if (!generating() && slides().length > 0) {
      void renderDeck(slides(), activeTheme(), fontId, showTitle(), episodeTitle());
    }
  }

  function shuffleStyle() {
    const list = themes();
    if (list.length <= 1 || rendering() || generating()) return;
    const candidates = list.filter((t) => t.id !== activeTheme());
    const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? list[0];
    switchTheme(pick.id);
    notify(`已随机切换为「${pick.name}」`);
  }

  async function exportAll() {
    if (exporting() || slides().length === 0) return;
    exporting.set(true);
    try {
      const res = await sipApi.exportXhsSlides({
        slides: slides(),
        themeId: activeTheme(),
        fontId: activeFont(),
        showTitle: showTitle(),
        episodeTitle: episodeTitle(),
        exportDir: companionPrefs().cardExportDir || undefined,
      });
      exportedDir.set(res.dir);
      notify(`已导出全部 ${res.count} 张高清卡片`);
    } catch (e) {
      notify(`导出失败：${String(e)}`, "error");
    } finally {
      exporting.set(false);
    }
  }

  return (
    <View class="flex-1 flex-col overflow-hidden bg-muted">
      {/* Compact Inline Toolbar: Count + Shuffle + Regenerate + 8 Joka Themes + 4 CJK Fonts */}
      <View class="px-3.5 py-2.5 border-b border-border bg-white dark:bg-[#161513] gap-2">
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
            <Text class="text-[12px] font-semibold text-foreground">
              {images().length > 0 ? `${currentIdx() + 1} / ${images().length} 张` : "金句图文卡片"}
            </Text>
            <If when={sourceLabel() !== ""}>
              <Text class="line-clamp-1 text-[10.5px] text-muted-foreground">{`· ${sourceLabel()}`}</Text>
            </If>
          </View>
          <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
            <SipButton
              label="随机"
              icon={Shuffle}
              size="xs"
              variant="secondary"
              disabled={() => generating() || rendering() || slides().length === 0}
              onPress={shuffleStyle}
            />
            <SipButton
              label="重绘"
              loadingLabel="生成中…"
              icon={RefreshCw}
              size="xs"
              variant="secondary"
              loading={generating}
              onPress={() => void loadDeck(targetId(), true, false)}
            />
          </View>
        </View>

        {/* Compact 4 Primary Templates + "更多" Popover (Zero Clutter!) */}
        <View class="relative">
          <View class="flex-row flex-wrap items-center gap-1">
            <Each of={visibleThemes()}>
              {(t) => {
                const selected = () => activeTheme() === t().id;
                return (
                  <View
                    onPress={() => switchTheme(t().id)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      selected()
                        ? "flex-row items-center gap-1 rounded-md bg-primary border border-transparent px-2 py-0.5 active:opacity-75"
                        : "flex-row items-center gap-1 rounded-md border border-border bg-card hover:bg-accent px-2 py-0.5 active:opacity-75"
                    }
                  >
                    <View
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        backgroundColor: t().accent,
                      }}
                    />
                    <Text
                      class={
                        selected()
                          ? "text-[10.5px] font-medium text-primary-foreground"
                          : "text-[10.5px] text-muted-foreground"
                      }
                    >
                      {t().name}
                    </Text>
                  </View>
                );
              }}
            </Each>
            <View ref={moreStylesOpenAnchor.ref}
              onPress={() => moreStylesOpen.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                moreStylesOpen()
                  ? "flex-row items-center gap-0.5 rounded-md bg-[#EAE7DF] dark:bg-[#2A2825] border border-border px-2 py-0.5 active:opacity-75"
                  : "flex-row items-center gap-0.5 rounded-md border border-dashed border-[#D8D4CC] dark:border-[#35332F] hover:bg-accent px-2 py-0.5 active:opacity-75"
              }
            >
              <Text class="text-[10.5px] text-muted-foreground">更多</Text>
              <Ico icon={ChevronDown} size={10} class="text-muted-foreground" />
            </View>
          </View>

          <If when={moreStylesOpen()}>
            <Popup anchor={moreStylesOpenAnchor} close={()=>moreStylesOpen.set(false)}>
              <View style={{width:286}}
                class="rounded-xl border border-border bg-card p-2.5 shadow-xl gap-2"
              >
                <View class="flex-row items-center justify-between">
                  <Text class="text-[10.5px] font-medium text-muted-foreground">全部 8 套风格</Text>
                  <View
                    onPress={() => moreStylesOpen.set(false)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="p-0.5 rounded hover:bg-accent"
                  >
                    <Ico icon={X} size={11} class="text-muted-foreground" />
                  </View>
                </View>
                <View class="flex-row flex-wrap gap-1.5">
                  <Each of={themes()}>
                    {(t) => {
                      const selected = () => activeTheme() === t().id;
                      return (
                        <View
                          onPress={() => switchTheme(t().id)}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            selected()
                              ? "flex-row items-center gap-1.5 rounded-lg bg-primary border border-transparent px-2.5 py-1 active:opacity-75"
                              : "flex-row items-center gap-1.5 rounded-lg border border-border bg-muted hover:bg-accent px-2.5 py-1 active:opacity-75"
                          }
                        >
                          <View
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: t().accent,
                            }}
                          />
                          <Text
                            class={
                              selected()
                                ? "text-[11px] font-medium text-primary-foreground"
                                : "text-[11px] text-[#3F3D39] dark:text-[#D0CCC3]"
                            }
                          >
                            {t().name}
                          </Text>
                          <Text
                            class={
                              selected()
                                ? "text-[9.5px] text-white/65 dark:text-[#181715]/60"
                                : "text-[9.5px] text-[#9A958E]"
                            }
                          >
                            {t().tag}
                          </Text>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </View>
            </Popup>
          </If>
        </View>

        <ArtFonts value={activeFont} change={switchFont} />
      </View>

      {/* Main Full-Width 3:4 Card Stage (Zero side arrows stealing width; ←/→ keys page, click opens Lightbox!) */}
      <Scroll class="flex-1" contentClass="px-3.5 py-3.5 items-center gap-3">
        <If
          when={Boolean(errorMsg())}
          else={
            <If
              when={generating() || (rendering() && images().length === 0)}
              else={
                <If
                  when={images().length > 0}
                  else={
                    <View class="w-full py-6 items-center">
                      <SipEmptyState
                        compact
                        kind="cards"
                        title="小红书图文卡片"
                        hint={notGenerated() ? "尚未生成，点击按需提炼整篇要点" : "正在检查缓存…"}
                      >
                        <SipButton
                          label="生成图文卡片"
                          icon={Feather}
                          size="sm"
                          variant="primary"
                          onPress={() => void loadDeck(targetId(), false, false, false)}
                        />
                        <SipButton
                          label="自动生成设置"
                          size="sm"
                          variant="ghost"
                          onPress={() => openSettingsPage("ai")}
                        />
                      </SipEmptyState>
                    </View>
                  }
                >
                  <View class="w-full items-center gap-3">
                  {/* Full-width 3:4 High-DPI Rendered Card (click anywhere on card to open Full-Screen Lightbox) */}
                  <View
                    onPress={() => lightboxOpen.set(true)}
                    role="button"
                    style={{ width: "100%", aspectRatio: 3 / 4, cursor: "pointer" }}
                    class="rounded-2xl overflow-hidden border border-black/10 shadow-lg relative bg-white"
                  >
                    <If when={Boolean(images()[currentIdx()])}>
                      <Image
                        src={images()[currentIdx()]}
                        class="w-full h-full object-cover"
                      />
                    </If>

                    {/* Subtle top-right Lightbox hint pill */}
                    <View
                      class="absolute right-2.5 top-2.5 flex-row items-center gap-1 rounded-full px-2 py-1"
                      style={{ backgroundColor: "rgba(24,23,21,0.56)" }}
                    >
                      <Ico icon={Maximize2} size={11} class="text-white" />
                      <Text class="text-[10px] font-medium text-white">全屏</Text>
                    </View>

                    <If when={rendering()}>
                      <View
                        class="absolute inset-0 items-center justify-center gap-2"
                        style={{ backgroundColor: "rgba(255,255,255,0.68)" }}
                      >
                        <SipSpinner size={22} color={SIP_ACCENT.mark} trackColor="rgba(233,111,26,0.2)" />
                        <Text class="text-[11.5px] font-medium text-foreground">渲染新风格…</Text>
                      </View>
                    </If>
                  </View>

                  {/* Compact Page Pills + Keyboard Hint */}
                  <View class="w-full items-center gap-1.5">
                    <View class="flex-row flex-wrap items-center justify-center gap-1 px-1">
                      <Each of={images()}>
                        {(_img, idx) => (
                          <View
                            onPress={() => currentIdx.set(idx())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class={
                              currentIdx() === idx()
                                ? "rounded-full bg-[#B74C09] px-2 py-0.5"
                                : "rounded-full bg-[#E5E2DA] dark:bg-[#2B2926] hover:bg-[#D4D0C7] px-1.5 py-0.5"
                            }
                          >
                            <Text
                              class={
                                currentIdx() === idx()
                                  ? "text-[10.5px] font-mono font-medium text-white"
                                  : "text-[10.5px] font-mono text-muted-foreground"
                              }
                            >
                              {idx() + 1}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                    <Text class="text-[10.5px] text-[#9A958E]">
                      按 ← / → 键翻页 · 点击卡片全屏查看
                    </Text>
                  </View>
                </View>
                </If>
              }
            >
              <View class="w-full items-center justify-center py-6 px-1">
                <SipAiCraftStage
                  kind="cards"
                  modelLabel={activeChatModel() || activeChatProviderId() || "AI 引擎"}
                />
              </View>
            </If>
          }
        >
          <View class="items-center justify-center py-16 gap-3 px-4">
            <Text class="text-[12.5px] text-red-700 dark:text-red-300 text-center">
              {errorMsg()}
            </Text>
            <SipButton
              label="重新尝试"
              size="sm"
              variant="secondary"
              onPress={() => void loadDeck(targetId(), false, false)}
            />
          </View>
        </If>
      </Scroll>

      {/* Clean Minimal Export Footer (export path lives quietly in Settings!) */}
      <View class="px-3.5 py-2.5 border-t border-border bg-white dark:bg-[#161513] flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-1.5">
          <If when={Boolean(exportedDir())}>
            <SipButton
              label="打开文件夹"
              icon={FolderOpen}
              size="xs"
              variant="secondary"
              onPress={() => sipApi.openSystemPath(exportedDir()!)}
            />
          </If>
        </View>
        <SipButton
          label={() => `导出全部 ${images().length || 0} 张`}
          loadingLabel="导出高清 PNG…"
          doneLabel={`已导出 ${images().length} 张`}
          icon={Download}
          size="sm"
          variant="primary"
          loading={exporting}
          done={() => Boolean(exportedDir())}
          disabled={() => images().length === 0 || generating() || rendering()}
          onPress={exportAll}
        />
      </View>

      {/* Full-Screen Immersive Lightbox Dialog (Esc or clicking outside card/controls closes; ← / → flips cards) */}
      <Dialog
        open={lightboxOpen() && images().length > 0}
        onOpenChange={(e) => {
          if (!e.open) lightboxOpen.set(false);
        }}
        animation="fade"
        backdropStyle={{ backgroundColor: "rgba(10, 10, 10, 0.92)" }}
        class="flex-1 relative"
      >
        {/* Full-screen click catcher behind interactive surfaces so any blank area dismisses Lightbox */}
        <View
          onPress={() => lightboxOpen.set(false)}
          focusable={false}
          class="absolute inset-0"
        />

        <View
          class="flex-1 flex-col justify-between p-6"
          style={{ pointerEvents: "box-none" }}
        >
          {/* Top Lightbox Header Bar */}
          <View
            class="w-full flex-row items-center justify-between gap-4"
            style={{ pointerEvents: "box-none" }}
          >
            <View
              class="flex-row items-center gap-3 min-w-0"
              style={{ maxWidth: "60%", pointerEvents: "auto" }}
              onPress={() => {}}
              focusable={false}
            >
              <Text class="line-clamp-1 text-[14px] font-medium text-white">
                {episodeTitle() || "卡片全屏预览"}
              </Text>
              <View class="rounded-full bg-white/14 px-2.5 py-0.5" style={{ flexShrink: 0 }}>
                <Text class="text-[11.5px] font-mono text-white/90">
                  {`${currentIdx() + 1} / ${images().length}`}
                </Text>
              </View>
            </View>

            <View
              class="flex-row items-center gap-2"
              style={{ pointerEvents: "auto" }}
              onPress={() => {}}
              focusable={false}
            >
              <View
                onPress={() => {
                  if (!rendering()) shuffleStyle();
                }}
                role="button"
                style={{ cursor: rendering() ? "default" : "pointer" }}
                class={
                  rendering()
                    ? "flex-row items-center gap-1.5 rounded-lg bg-white/10 border border-white/15 px-2.5 py-1 opacity-50"
                    : "flex-row items-center gap-1.5 rounded-lg bg-white/14 hover:bg-white/22 border border-white/20 active:opacity-75 px-2.5 py-1"
                }
              >
                <Ico icon={Shuffle} size={12} class="text-white" />
                <Text class="text-[11.5px] font-medium text-white">随机风格</Text>
              </View>
              <SipButton
                label={() => `导出全部 ${images().length} 张`}
                loadingLabel="导出中…"
                doneLabel="已导出"
                icon={Download}
                size="xs"
                variant="secondary"
                loading={exporting}
                done={() => Boolean(exportedDir())}
                onPress={exportAll}
              />
              <View
                onPress={() => lightboxOpen.set(false)}
                role="button"
                style={{ cursor: "pointer" }}
                class="w-8 h-8 rounded-full bg-white/14 hover:bg-white/24 active:opacity-75 items-center justify-center"
              >
                <Ico icon={X} size={16} class="text-white" />
              </View>
            </View>
          </View>

          {/* Center Full-HD Card Stage (blank space around card closes Lightbox) */}
          <View
            class="flex-1 w-full items-center justify-center py-4 min-h-0"
            style={{ pointerEvents: "box-none" }}
          >
            <View
              onPress={() => {}}
              focusable={false}
              class="rounded-2xl overflow-hidden shadow-2xl border border-white/12 relative bg-black"
              style={{ height: "100%", aspectRatio: 3 / 4, maxWidth: "100%", pointerEvents: "auto" }}
            >
              <If when={Boolean(images()[currentIdx()])}>
                <Image
                  src={images()[currentIdx()]}
                  class="w-full h-full object-contain"
                />
              </If>
              <If when={rendering()}>
                <View
                  class="absolute inset-0 items-center justify-center gap-2"
                  style={{ backgroundColor: "rgba(18,18,16,0.56)" }}
                >
                  <SipSpinner size={26} color="#F59E0B" trackColor="rgba(255,255,255,0.22)" />
                  <Text class="text-[12px] font-medium text-white">正在切换风格…</Text>
                </View>
              </If>
            </View>
          </View>

          {/* Bottom Compact Lightbox Strip: Templates + Page Pills + Shortcut Hint */}
          <View class="w-full items-center gap-2.5" style={{ pointerEvents: "box-none" }}>
            <View
              class="flex-row flex-wrap items-center justify-center gap-1.5"
              style={{ pointerEvents: "auto" }}
              onPress={() => {}}
              focusable={false}
            >
              <Each of={themes()}>
                {(t) => {
                  const selected = () => activeTheme() === t().id;
                  return (
                    <View
                      onPress={() => switchTheme(t().id)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        selected()
                          ? "flex-row items-center gap-1 rounded-full bg-white px-2.5 py-1 active:opacity-75"
                          : "flex-row items-center gap-1 rounded-full bg-white/12 hover:bg-white/20 px-2.5 py-1 active:opacity-75"
                      }
                    >
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: t().accent,
                        }}
                      />
                      <Text
                        class={
                          selected()
                            ? "text-[11px] font-medium text-foreground"
                            : "text-[11px] text-white/85"
                        }
                      >
                        {t().name}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>

            <View
              class="flex-row flex-wrap items-center justify-center gap-1"
              style={{ pointerEvents: "auto" }}
              onPress={() => {}}
              focusable={false}
            >
              <Each of={images()}>
                {(_img, idx) => (
                  <View
                    onPress={() => currentIdx.set(idx())}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      currentIdx() === idx()
                        ? "rounded-full bg-[#B74C09] px-2.5 py-0.5"
                        : "rounded-full bg-white/14 hover:bg-white/24 px-2 py-0.5"
                    }
                  >
                    <Text class="text-[11px] font-mono text-white">{idx() + 1}</Text>
                  </View>
                )}
              </Each>
            </View>

            <Text class="text-[11px] text-white/55" style={{ pointerEvents: "none" }}>
              ← / → 切换卡片 · 点击空白处或 Esc 退出全屏
            </Text>
          </View>
        </View>
      </Dialog>
    </View>
  );
}
