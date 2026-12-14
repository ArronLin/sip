/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives (Scroll, Text, View), appStore (settingsSection, reloadSettings, scanLocalAgents, sidebarVisible), WeReadSettings, SettingsAiPanel, SettingsMediaTtsPanel, SettingsAboutPanel, Icons
 * [OUTPUT]: exports SettingsView standalone full-page settings center inspired by SubCast (Reading & Subtitles, AI & Local Agents, Audio ASR Models, TTS Read-Aloud, Network & General, About/QR/Updater)
 * [POS]: Full-width Studio View inside SipShell when activeChannel().mode === "settings"
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { Scroll, Text, View } from "nsh";
import {
  settingsSection,
  sidebarVisible,
} from "../store/appStore";
import type { SettingsSectionId } from "../types";
import {
  BookMarked,
  BookOpen,
  Bookmark,
  Cpu,
  Folder,
  Globe,
  Ico,
  Info,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Terminal,
  Volume2,
} from "./Icons";
import { SettingsAboutSection, SettingsGeneralSection } from "./SettingsAboutPanel";
import { SettingsAiPanel } from "./SettingsAiPanel";
import { SettingsBooksSection } from "./SettingsBooksPanel";
import { SettingsFeedsSection } from "./SettingsFeedsPanel";
import { SettingsObsidianSection } from "./SettingsObsidianPanel";
import { SettingsBrainMcpSection } from "./SettingsBrainMcpPanel";
import { WeReadSettings } from "./WeReadSettings";
import { XBookmarksSettings } from "./XBookmarksSettings";
import {
  SettingsAsrSection,
  SettingsReadingSection,
  SettingsTtsSection,
} from "./SettingsMediaTtsPanel";

const NAV_ITEMS: { id: SettingsSectionId; label: string; icon: string; groupTitle?: string }[] = [
  { id: "reading", label: "阅读与字幕", icon: SlidersHorizontal, groupTitle: "阅读与体验" },
  { id: "feeds", label: "订阅与社交源", icon: Folder, groupTitle: "内容源与连接" },
  { id: "books", label: "书籍与云同步", icon: BookOpen },
  { id: "weread", label: "微信读书", icon: BookMarked },
  { id: "x_bookmarks", label: "X 书签", icon: Bookmark },
  { id: "ai", label: "AI 模型与 Agent", icon: Cpu, groupTitle: "AI 与语音引擎" },
  { id: "asr", label: "语音识别模型", icon: Mic },
  { id: "tts", label: "朗读与音色", icon: Volume2 },
  { id: "mcp", label: "连接 AI 助手（MCP）", icon: Terminal },
  { id: "general", label: "网络与通用", icon: Globe, groupTitle: "系统" },
  { id: "about", label: "关于与更新", icon: Info },
];

export function SettingsView() {
  const currentMeta = () => NAV_ITEMS.find((n) => n.id === settingsSection()) ?? NAV_ITEMS[0];

  return (
    <View class="flex-1 bg-white dark:bg-[#111110] flex-col overflow-hidden">
      {/* Top Drag-Safe Page Header */}
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center justify-between px-6 border-b border-[#EFECE7] dark:border-[#232220] bg-white dark:bg-[#111110]"
        style={{ height: 48, paddingLeft: sidebarVisible() ? 24 : 84 }}
      >
        <View class="flex-row items-center gap-2.5">
          <View
            onPress={() => sidebarVisible.update((v) => !v)}
            role="button"
            class="p-1.5 rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B]"
          >
            <Ico
              icon={sidebarVisible() ? PanelLeftClose : PanelLeftOpen}
              size={15}
              class="text-[#75716B] dark:text-[#96928B]"
            />
          </View>
          <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">设置</Text>
          <Text class="text-[12px] text-[#94908A]">· {currentMeta().label}</Text>
        </View>
      </View>

      {/* SubCast-Style 2-Column Settings Body: Grouped Progressive Rail + Clean White Canvas */}
      <View class="flex-1 flex-row overflow-hidden">
        {/* Left Category Rail */}
        <Scroll
          class="border-r border-[#EFECE7] dark:border-[#232220] bg-[#FAF9F7] dark:bg-[#141413]"
          contentClass="p-3 gap-0.5 pb-8"
          style={{ width: 204, flexShrink: 0 }}
        >
          <Each of={NAV_ITEMS}>
            {(item) => {
              const active = () => settingsSection() === item().id;
              return (
                <View>
                  <If when={Boolean(item().groupTitle)}>
                    <Text
                      class="px-3 pb-1 text-[10.5px] font-semibold tracking-wider text-[#9A968E] dark:text-[#78746C]"
                      style={{ paddingTop: item().id === "reading" ? 2 : 12 }}
                    >
                      {item().groupTitle}
                    </Text>
                  </If>
                  <View
                    testID={`settings-nav-${item().id}`}
                    onPress={() => settingsSection.set(item().id)}
                    role="button"
                    style={{ height: 34, cursor: "pointer" }}
                    class={
                      active()
                        ? "flex-row items-center gap-2.5 rounded-lg bg-white dark:bg-[#232220] border border-[#E6E4DF] dark:border-[#302E2B] px-3 active:opacity-80"
                        : "flex-row items-center gap-2.5 rounded-lg border border-transparent px-3 hover:bg-[#F1EFEA] dark:hover:bg-[#1C1B19] active:opacity-80"
                    }
                  >
                    <Ico
                      icon={item().icon}
                      size={14}
                      class={
                        active()
                          ? SIP_ACCENT.text
                          : "text-[#75716B] dark:text-[#8E8A84]"
                      }
                    />
                    <Text
                      class={
                        active()
                          ? "text-[13px] font-medium text-[#181715] dark:text-[#F5F4F0]"
                          : "text-[13px] font-medium text-[#55524C] dark:text-[#B5B1AA]"
                      }
                    >
                      {item().label}
                    </Text>
                  </View>
                </View>
              );
            }}
          </Each>
        </Scroll>

        {/* Right Scrollable Settings Content */}
        <Scroll class="flex-1 bg-[#FCFBFA] dark:bg-[#111110]" contentClass="px-8 py-6 items-center">
          <View class="w-full gap-5" style={{ maxWidth: 760 }}>
            <If when={settingsSection() === "reading"}>
              <SettingsReadingSection />
            </If>
            <If when={settingsSection() === "feeds"}>
              <SettingsObsidianSection />
              <SettingsFeedsSection />
            </If>
            <If when={settingsSection() === "weread"}>
              <WeReadSettings />
            </If>
            <If when={settingsSection() === "x_bookmarks"}>
              <XBookmarksSettings />
            </If>
            <If when={settingsSection() === "mcp"}>
              <SettingsBrainMcpSection />
            </If>
            <If when={settingsSection() === "books"}>
              <SettingsBooksSection />
            </If>
            <If when={settingsSection() === "ai"}>
              <SettingsAiPanel />
            </If>
            <If when={settingsSection() === "asr"}>
              <SettingsAsrSection />
            </If>
            <If when={settingsSection() === "tts"}>
              <SettingsTtsSection />
            </If>
            <If when={settingsSection() === "general"}>
              <SettingsGeneralSection />
            </If>
            <If when={settingsSection() === "about"}>
              <SettingsAboutSection />
            </If>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
