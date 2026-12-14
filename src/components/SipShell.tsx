/**
 * [INPUT]: 自定义选文工具时屏蔽页面快捷键。 study 区分字幕搜索和弹窗。playback 在节目页接收快捷键。depends on nsh primitives (keymap), appStore, useFolderScan, FeedGroupDialog, LocalFolderDialog, SelectionTools, WordCard, WalkView, walk, Sidebar, StreamList, ArticleReader, MediaWorkspace, DiscoverView, HighlightsView, VocabView, SettingsView, CommandModal, PosterModal, OnboardingOverlay
 * [OUTPUT]: L 仅在媒体页快进。Toast 用底色区分错误。T 键在阅读与动态页循环切换双语模式。启动直接进入工作区。使用指南仅手动打开。exports SipShell borderless Readwise-style desktop workspace with global keyboard shortcuts and zero redundant top TitleBar
 * [POS]: Top-level UI shell orchestrating full-height 3-pane layout, Knowledge Studio views, global keymap, and modals
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { createMotion, keymap, openUrl, Text, View } from "nsh";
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
  lightboxActive,
  lightboxNavTick,
  mediaFullscreen,
  navigateStream,
  onboardingOpen,
  openSettingsPage,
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
import { FeedGroupDialog } from "./SettingsFeedsPanel";
import { groupDialogOpen } from "./FeedGroups";
import { LocalFolderDialog, dismissFolderDialog } from "./SettingsObsidianPanel";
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
    void bootstrapApp();
  }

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
    <View class="flex-1 bg-white dark:bg-[#111110] flex-row overflow-hidden">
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
                  backgroundColor: toast().tone === "error" ? "#991B1B" : "#181715",
                  borderColor:
                    toast().tone === "error"
                      ? "rgba(248, 113, 113, 0.35)"
                      : "rgba(255, 255, 255, 0.12)",
                },
              ]}
            >
              <Text class="text-[12px] font-medium text-[#FAF5EC] shrink leading-[18px]">{toast().text}</Text>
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
