/**
 * [INPUT]: 自定义选文工具时屏蔽页面快捷键。 study 区分字幕搜索和弹窗。playback 在节目页接收快捷键。depends on nsh primitives (keymap), appStore, useFolderScan, FeedGroupDialog, LocalFolderDialog, SelectionTools, WordCard, WalkView, walk, Sidebar, StreamList, ArticleReader, MediaWorkspace, DiscoverView, HighlightsView, VocabView, SettingsView, CommandModal, PosterModal, OnboardingOverlay
 * [OUTPUT]: L 仅在媒体页快进。Toast 用底色区分错误。T 键在阅读与动态页循环切换双语模式。启动直接进入工作区。使用指南仅手动打开。exports SipShell borderless Readwise-style desktop workspace with global keyboard shortcuts and zero redundant top TitleBar
 * [POS]: Top-level UI shell orchestrating full-height 3-pane layout, Knowledge Studio views, global keymap, and modals
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, colorScheme, createMotion, effect, keymap, lifecycle, openUrl, signal, Text, View } from "nsh";
import { activeThemePalette } from "../utils/tokens";
import { classifyClipboardUrl, type ClassifiedClipboardUrl } from "../utils/format";
import { configuringTools } from "../store/selection";
import { finding,pane } from "../store/study";
import { playerAction, type PlayerAction } from "../store/playback";
import {
  activeArticle,
  activeChannel,
  archiveAndAdvance,
  articleReadAloudTick,
  articleVersion,
  bootstrapApp,
  cardDeckNavTick,
  commandOpen,
  escapeDismissTick,
  inspectorTab,
  inspectorVisible,
  initSavedAppearance,
  lightboxActive,
  lightboxNavTick,
  mediaFullscreen,
  navigateStream,
  onboardingOpen,
  openSettingsPage,
  openSingleUrlInReader,
  pendingDiscoverPreview,
  posterDraft,
  searchOpen,
  selectChannel,
  settingsOpen,
  settingsSection,
  sidebarCollapsed,
  sidebarVisible,
  sidebarWidth,
  sipSettings,
  socialLoginPrompt,
  streamWidth,
  subscribeSmart,
  toastMessage,
  toggleArticleBookmark,
  toggleArticleRead,
  updateSipTypography,
} from "../store/appStore";
import { bilingualToggleTick } from "../utils/bilingual";
import { walk } from "../store/walk";
import { isFromWalk, WalkView } from "./WalkView";
import { ArticleReader } from "./ArticleReader";
import { BookMetaScraperModal } from "./BookMetaScraperModal";
import { BookReaderWorkspace } from "./BookReaderWorkspace";
import { BookshelfView } from "./BookshelfView";
import { CalibreImportModal, KindleSendModal } from "./CalibreKindleModals";
import { WebDavBrowserModal } from "./WebDavBrowserModal";
import { CommandModal } from "./CommandModal";
import { DiscoverView } from "./DiscoverView";
import { ForYouView } from "./ForYouView";
import { HighlightsView } from "./HighlightsView";
import { MediaWorkspace } from "./MediaWorkspace";
import { OnboardingOverlay } from "./OnboardingOverlay";
import { XBookmarkDeleteDialog } from "./XBookmarkDeleteDialog";
import { useFolderScan } from "./WatchFolders";
import { useWebDavSync } from "./WebDavSettings";
import { PosterModal, type PosterOptions } from "./PosterModal";
import { SettingsView } from "./SettingsView";
import { SubscriptionActionDialog } from "./FeedGroups";
import { FeedGroupDialog } from "./SettingsFeedsPanel";
import { groupDialogOpen } from "./FeedGroups";
import { LocalFolderDialog, dismissFolderDialog } from "./SettingsObsidianPanel";
import { PlatformIcon } from "./PlatformIcon";
import { SelectionTranslation, closeTranslation, translatingSelection } from "./SelectionTools";
import { WordCard, closeWordCard, wordCardVisible } from "./WordCard";
import { Sidebar } from "./Sidebar";
import { SocialLoginDialog } from "./SocialLoginDialog";
import { SocialStreamView } from "./SocialStreamView";
import { Splitter } from "./Splitter";
import { StatsView } from "./StatsView";
import { StreamList } from "./StreamList";
import { VocabView } from "./VocabView";

let booted = false;

export function SipShell(props: PosterOptions = {}) {
  useFolderScan();
  useWebDavSync();
  if (!booted) {
    booted = true;
    void initSavedAppearance();
    void bootstrapApp();
  }

  const magicClip = signal<ClassifiedClipboardUrl | null>(null);
  let lastMagicClipUrl = "";
  let magicClipTimer: ReturnType<typeof setTimeout> | null = null;
  let prevLifecycle = lifecycle();

  function showMagicClip(hit: ClassifiedClipboardUrl) {
    if (magicClipTimer) clearTimeout(magicClipTimer);
    magicClip.set(hit);
    magicClipTimer = setTimeout(() => {
      magicClip.set(null);
    }, 9000);
  }

  function routeClipboardHit(hit: ClassifiedClipboardUrl, subscribe = false) {
    magicClip.set(null);
    if (hit.kind === "single_post" || hit.kind === "article") {
      void openSingleUrlInReader(hit.url);
      return;
    }
    if (hit.kind === "media") {
      if (subscribe) {
        void subscribeSmart(hit.url, "media");
      } else {
        pendingDiscoverPreview.set({ kind: "media", input: hit.url, title: hit.url });
        void selectChannel({ mode: "discover", label: "探索发现" });
      }
      return;
    }
    if (subscribe) {
      void subscribeSmart(hit.url, "social");
    } else {
      pendingDiscoverPreview.set({ kind: "social", input: hit.url, title: hit.url });
      void selectChannel({ mode: "discover", tab: "social", label: "探索发现" });
    }
  }

  effect(() => {
    const state = lifecycle();
    const becameActive = state === "active" && prevLifecycle !== "active";
    prevLifecycle = state;
    if (!becameActive) return;
    void Clipboard.readText()
      .then((text) => {
        const clean = text.trim();
        if (!clean || clean === lastMagicClipUrl) return;
        const hit = classifyClipboardUrl(clean);
        if (!hit) return;
        lastMagicClipUrl = clean;
        showMagicClip(hit);
      })
      .catch(() => {});
  });

  const fromWalk = isFromWalk;
  const walking = () => activeChannel().mode === "walk";
  function media(action:PlayerAction){
    if(activeChannel().mode!=="media")return false;
    if(!configuringTools() && !translatingSelection() && !wordCardVisible() && !commandOpen() && !posterDraft() &&
       !settingsOpen() && !searchOpen() && !groupDialogOpen() && !onboardingOpen() && !lightboxActive())playerAction(action);
    return true;
  }
  // Global Readwise-style keyboard shortcuts (safely ignored while editing inputs)
  keymap.bind("mod+f",()=>{if(!pane())media("find");},{when:"notEditing"});
  keymap.bind(
    "mod+v",
    () => {
      if (lightboxActive() || commandOpen() || settingsOpen() || onboardingOpen()) return;
      void Clipboard.readText()
        .then((text) => {
          const hit = classifyClipboardUrl(text);
          if (hit) {
            lastMagicClipUrl = hit.url;
            routeClipboardHit(hit, false);
          }
        })
        .catch(() => {});
    },
    { when: "notEditing" }
  );
  keymap.bind("mod+k", () => commandOpen.update((v) => !v), { when: "always" });
  keymap.bind(
    "mod+,",
    () => {
      commandOpen.set(false);
      openSettingsPage(settingsSection());
    },
    { when: "always" }
  );
  keymap.bind(
    "escape",
    () => {
      if (configuringTools()) { configuringTools.set(false); return; }
      if (magicClip()) { magicClip.set(null); return; }
      if (socialLoginPrompt()) { socialLoginPrompt.set(null); return; }
      if (closeTranslation() || closeWordCard() || dismissFolderDialog()) return;
      if (groupDialogOpen()) { groupDialogOpen.set(false); return; }
      if (onboardingOpen()) {
        onboardingOpen.set(false);
        return;
      }
      if (commandOpen()) {
        commandOpen.set(false);
        return;
      }
      if (posterDraft()) {
        posterDraft.set(null);
        return;
      }
      if (settingsOpen()) {
        settingsOpen.set(false);
        return;
      }
      if (searchOpen()) {
        searchOpen.set(false);
        return;
      }
      if (pane()) { pane.set(null); return; }
      if (finding()) { finding.set(false); return; }
      if (lightboxActive()) {
        escapeDismissTick.update((n) => n + 1);
        return;
      }
      if (fromWalk() && !mediaFullscreen()) {
        void selectChannel({ mode: "walk", label: "随机漫步" });
        return;
      }
      escapeDismissTick.update((n) => n + 1);
      if (mediaFullscreen()) playerAction("exit");
    },
    { when: "always" }
  );
  keymap.bind(
    {
      j: () => {
        if (lightboxActive()) return;
        if (!media("back")) navigateStream(1);
      },
      k: () => {
        if (lightboxActive()) return;
        if (!media("toggle")) navigateStream(-1);
      },
      down: () => {
        if (lightboxActive()) return;
        if (!media("next")) navigateStream(1);
      },
      up: () => {
        if (lightboxActive()) return;
        if (!media("previous")) navigateStream(-1);
      },
      "shift+left": () => {
        if (!lightboxActive()) media("shortBack");
      },
      "shift+right": () => {
        if (!lightboxActive()) media("shortForward");
      },
      "=": () => {
        if (!lightboxActive()) media("louder");
      },
      "-": () => {
        if (!lightboxActive()) media("quieter");
      },
      "mod+=": () => {
        if (!lightboxActive()) media("larger");
      },
      "mod+-": () => {
        if (!lightboxActive()) media("smaller");
      },
      "shift+.": () => {
        if (!lightboxActive()) media("faster");
      },
      "shift+,": () => {
        if (!lightboxActive()) media("slower");
      },
      n: () => {
        if (!lightboxActive()) navigateStream(1);
      },
      p: () => {
        if (!lightboxActive()) navigateStream(-1);
      },
      left: () => {
        if (lightboxActive()) {
          lightboxNavTick.update((s) => ({ dir: -1, n: s.n + 1 }));
          return;
        }
        if (!media("back")) {
          cardDeckNavTick.update((s) => ({ dir: -1, n: s.n + 1 }));
        }
      },
      right: () => {
        if (lightboxActive()) {
          lightboxNavTick.update((s) => ({ dir: 1, n: s.n + 1 }));
          return;
        }
        if (!media("forward")) {
          cardDeckNavTick.update((s) => ({ dir: 1, n: s.n + 1 }));
        }
      },
    },
    { when: "notEditing", repeat: true, overFocused: "pointer" }
  );
  keymap.bind(
    {
      "[": () => {
        if (lightboxActive()) return;
        if (!sidebarVisible()) {
          sidebarVisible.set(true);
          sidebarCollapsed.set(false);
        } else {
          sidebarCollapsed.update((v) => !v);
        }
      },
      "]": () => {
        if (!lightboxActive()) inspectorVisible.update((v) => !v);
      },
      "/": () => {
        if (!lightboxActive()) searchOpen.set(true);
      },
      e: () => {
        if (!lightboxActive() && !walking() && !fromWalk()) void archiveAndAdvance();
      },
      s: () => {
        if (lightboxActive() || walking()) return;
        const art = activeArticle();
        if (art) void toggleArticleBookmark(art);
      },
      b: () => {
        if (lightboxActive() || walking()) return;
        const art = activeArticle();
        if (art) void toggleArticleBookmark(art);
      },
      f: () => {
        if (!lightboxActive()) media("full");
      },
      c: () => {
        if (!lightboxActive()) media("captions");
      },
      l: () => {
        if (lightboxActive()) {
          lightboxNavTick.update((s) => ({ dir: 1, n: s.n + 1 }));
          return;
        }
        media("forward");
      },
      m: () => {
        if (lightboxActive() || media("mute") || walking()) return;
        const art = activeArticle();
        if (art) void toggleArticleRead(art);
      },
      o: () => {
        if (lightboxActive() || walking()) return;
        const art = activeArticle();
        if (art?.link) void openUrl(art.link);
      },
      r: () => {
        if (lightboxActive() || walking()) return;
        if (activeChannel().mode !== "media" && activeArticle()) {
          articleReadAloudTick.update((n) => n + 1);
        }
      },
      t: () => {
        if (lightboxActive() || walking()) return;
        if (activeChannel().mode !== "media" && activeArticle()) {
          bilingualToggleTick.update((n) => n + 1);
        }
      },
      "1": () => {
        if (lightboxActive() || walking()) return;
        if (activeArticle()?.rewriteBody) articleVersion.set("rewrite");
      },
      "2": () => {
        if (lightboxActive() || walking()) return;
        if (activeArticle()?.translationMd) articleVersion.set("translation");
      },
      "3": () => {
        if (lightboxActive() || walking()) return;
        if (activeArticle()) articleVersion.set("original");
      },
      h: () => {
        if (lightboxActive()) {
          lightboxNavTick.update((s) => ({ dir: -1, n: s.n + 1 }));
          return;
        }
        if (walking()) return;
        inspectorTab.set("notes");
        inspectorVisible.set(true);
      },
      space: () => {
        if (
          lightboxActive() ||
          configuringTools() ||
          translatingSelection() ||
          wordCardVisible() ||
          commandOpen() ||
          posterDraft() ||
          settingsOpen() ||
          searchOpen() ||
          groupDialogOpen() ||
          onboardingOpen() ||
          socialLoginPrompt()
        )
          return;
        if (walking()) {
          void walk.next();
          return;
        }
        if (activeChannel().mode === "media") {
          media("toggle");
        }
      },
    },
    { when: "notEditing", overFocused: "pointer" }
  );

  const isStudioMode = () => {
    const m = activeChannel().mode;
    return (
      m === "discover" ||
      m === "recommend" ||
      m === "walk" || fromWalk() ||
      m === "stats" ||
      (m === "social" && sipSettings().socialViewMode === "cards") ||
      m === "highlights" ||
      m === "vocab" ||
      m === "settings" ||
      m === "books" ||
      m === "book-reader"
    );
  };

  return (
    <View class="flex-1 bg-background flex-row overflow-hidden">
      {/* Left Warm Editorial Navigation Rail + Draggable Splitter (hidden in Cinema Fullscreen) */}
      <If when={sidebarVisible() && !mediaFullscreen()}>
        <Sidebar />
        <If when={!sidebarCollapsed()}>
          <Splitter
            testID="splitter-sidebar"
            value={sidebarWidth}
            min={184}
            max={320}
            defaultValue={226}
            edge="right"
            onChange={(w) => sidebarWidth.set(w)}
            onCommit={(w) => void updateSipTypography({ sidebarWidth: w })}
          />
        </If>
      </If>

      {/* Main Content Area: Either Full-Width Knowledge Studio OR StreamList + Draggable Splitter + Reader/Media */}
      <If
        when={isStudioMode()}
        else={
          <View class="flex-1 min-w-0 flex-row overflow-hidden">
            <If when={!mediaFullscreen()}>
              <StreamList />
              <Splitter
                testID="splitter-stream"
                value={streamWidth}
                min={250}
                max={460}
                defaultValue={320}
                edge="right"
                onChange={(w) => streamWidth.set(w)}
                onCommit={(w) => void updateSipTypography({ streamWidth: w })}
              />
            </If>
            <If when={activeChannel().mode === "media"} else={<ArticleReader />}>
              <MediaWorkspace />
            </If>
          </View>
        }
      >
        <If when={activeChannel().mode === "discover"}>
          <DiscoverView />
        </If>
        <If when={walking()}><WalkView /></If>
        <If when={fromWalk()}>
          <If when={activeChannel().mode === "media"} else={<ArticleReader />}>
            <MediaWorkspace />
          </If>
        </If>
        <If when={activeChannel().mode === "recommend"}>
          <ForYouView />
        </If>
        <If when={activeChannel().mode === "stats"}>
          <StatsView />
        </If>
        <If when={activeChannel().mode === "social"}>
          <SocialStreamView />
        </If>
        <If when={activeChannel().mode === "settings"}>
          <SettingsView />
        </If>
        <If when={activeChannel().mode === "highlights"}>
          <HighlightsView />
        </If>
        <If when={activeChannel().mode === "vocab"}>
          <VocabView />
        </If>
        <If when={activeChannel().mode === "books"}>
          <BookshelfView />
        </If>
        <If when={activeChannel().mode === "book-reader"}>
          <BookReaderWorkspace />
        </If>
      </If>

      {/* Global Overlays & Modals */}
      <WordCard />
      <SelectionTranslation />
      <LocalFolderDialog />
      <FeedGroupDialog />
      <SubscriptionActionDialog />
      <CommandModal />
      <PosterModal renderPoster={props.renderPoster} />
      <CalibreImportModal />
      <KindleSendModal />
      <WebDavBrowserModal />
      <BookMetaScraperModal />
      <XBookmarkDeleteDialog />
      <OnboardingOverlay />
      <SocialLoginDialog
        platform={() => socialLoginPrompt()?.platform ?? null}
        reason={() => socialLoginPrompt()?.reason ?? null}
        onClose={() => socialLoginPrompt.set(null)}
        onSuccess={() => {
          const cb = socialLoginPrompt()?.onSuccess;
          socialLoginPrompt.set(null);
          if (cb) void cb();
        }}
      />

      {/* Magic Clipboard Smart Floating Capsule (appears silently when returning to Sip with a supported URL) */}
      <If when={magicClip()}>
        {(clip) => {
          const motion = createMotion({ enter: "fadeInUp", duration: 220 });
          const isPost = () => clip().kind === "single_post" || clip().kind === "article";
          return (
            <View
              testID="clipboard-magic-capsule"
              style={[
                motion.style,
                {
                  position: "absolute",
                  bottom: toastMessage() ? 66 : walking() ? 98 : 20,
                  right: 20,
                  maxWidth: 440,
                },
              ]}
              class="rounded-xl border border-border bg-card px-3.5 py-2.5 flex-row items-center gap-2.5 shadow-xl"
            >
              <If when={Boolean(clip().platform)}>
                <PlatformIcon platform={clip().platform!} size={15} variant="badge" />
              </If>
              <View class="flex-1 min-w-0">
                <Text class="text-[12px] font-medium text-foreground line-clamp-1">
                  {`检测到${clip().label}`}
                </Text>
                <Text class="text-[11px] text-muted-foreground line-clamp-1">
                  {clip().url.replace(/^https?:\/\//, "")}
                </Text>
              </View>
              <If
                when={isPost()}
                else={
                  <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                    <View
                      onPress={() => routeClipboardHit(clip(), false)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-lg border border-border bg-background hover:bg-accent px-2.5 py-1 active:opacity-75"
                    >
                      <Text class="text-[11.5px] font-medium text-foreground">预览</Text>
                    </View>
                    <View
                      onPress={() => routeClipboardHit(clip(), true)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-lg bg-primary px-2.5 py-1 hover:opacity-90 active:opacity-75"
                    >
                      <Text class="text-[11.5px] font-medium text-primary-foreground">+ 订阅</Text>
                    </View>
                  </View>
                }
              >
                <View
                  onPress={() => routeClipboardHit(clip(), false)}
                  role="button"
                  style={{ cursor: "pointer", flexShrink: 0 }}
                  class="rounded-lg bg-primary px-2.5 py-1 hover:opacity-90 active:opacity-75"
                >
                  <Text class="text-[11.5px] font-medium text-primary-foreground">立即精读</Text>
                </View>
              </If>
              <View
                onPress={() => magicClip.set(null)}
                role="button"
                style={{ cursor: "pointer", flexShrink: 0 }}
                class="p-1 rounded-md hover:bg-accent"
              >
                <Text class="text-[12px] text-muted-foreground">✕</Text>
              </View>
            </View>
          );
        }}
      </If>

      {/* Warm Espresso Floating Toast with Smooth Spring Entrance */}
      <If when={toastMessage()}>
        {(toast) => {
          const motion = createMotion({ enter: "fadeInUp", duration: 220 });
          return (
            <View
              class="absolute right-5 rounded-xl px-4 py-2.5 border flex-row items-center gap-2 shadow-xl"
              style={[
                motion.style,
                {
                  bottom: walking() ? 98 : 20,
                  maxWidth: "70%",
                  pointerEvents: toast().action ? "auto" : "none",
                  backgroundColor: toast().tone === "error" ? "#991B1B" : activeThemePalette(colorScheme()).btnBg,
                  borderColor:
                    toast().tone === "error"
                      ? "rgba(248, 113, 113, 0.35)"
                      : activeThemePalette(colorScheme()).border,
                },
              ]}
            >
              <Text
                class="text-[12px] font-medium shrink leading-[18px]"
                style={{ color: toast().tone === "error" ? "#FFFFFF" : activeThemePalette(colorScheme()).btnFg }}
              >
                {toast().text}
              </Text>
              <If when={Boolean(toast().action)}>
                <View
                  onPress={() => toast().action?.onPress()}
                  role="button"
                  class="ml-1 rounded-md bg-white/15 hover:bg-white/25 px-2.5 py-1"
                >
                  <Text class="text-[11.5px] font-semibold text-white">
                    {toast().action?.label}
                  </Text>
                </View>
              </If>
            </View>
          );
        }}
      </If>
    </View>
  );
}
