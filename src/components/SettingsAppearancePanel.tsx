/**
 * [INPUT]: SIP_ACCENT 与 SIP_THEMES 提供外观与主题预设。depends on nsh primitives (colorScheme, Text, View), appStore (activeChannel, activeColorMode, activeThemeId, selectChannel, setAppColorMode, setAppTheme, sipSettings, updateSipTypography), SettingsSwitchRow, Icons
 * [OUTPUT]: exports SettingsAppearanceSection managing 5 four-character themes, Light/Dark/System mode, 5 sidebar module visibility switches, and stream list density/thumbnail/summary display
 * [POS]: Mounted as Settings › 外观与界面 inside SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { colorScheme, Text, View } from "nsh";
import {
  activeChannel,
  activeColorMode,
  activeThemeId,
  selectChannel,
  setAppColorMode,
  setAppTheme,
  sipSettings,
  updateSipTypography,
} from "../store/appStore";
import type { SipColorMode } from "../types";
import { getSipTheme, SIP_ACCENT, SIP_THEMES } from "../utils/tokens";
import { Ico, LayoutList, Monitor, Moon, Palette, SlidersHorizontal, Sun } from "./Icons";
import { SettingsSwitchRow } from "./SettingsPrimitives";

export function SettingsAppearanceSection() {
  const s = sipSettings;

  return (
    <View class="gap-5">
      {/* Appearance & Theme Card */}
      <View
        testID="settings-appearance-card"
        class="rounded-2xl border border-border bg-card p-5 gap-4"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-3">
          <View class="flex-row items-center gap-2">
            <Ico icon={Palette} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">外观与主题</Text>
            <Text testID="appearance-status-text" class="text-[11.5px] text-muted-foreground">
              {`· ${getSipTheme(activeThemeId()).name} · ${
                activeColorMode() === "dark"
                  ? "深色"
                  : activeColorMode() === "light"
                    ? "浅色"
                    : `跟随系统（${colorScheme() === "dark" ? "深色" : "浅色"}）`
              }`}
            </Text>
          </View>
          <View class="flex-row items-center gap-1 rounded-lg bg-muted p-0.5">
            <Each
              of={[
                { id: "system" as SipColorMode, label: "跟随系统", icon: Monitor },
                { id: "light" as SipColorMode, label: "浅色", icon: Sun },
                { id: "dark" as SipColorMode, label: "深色", icon: Moon },
              ]}
            >
              {(m) => {
                const active = () => activeColorMode() === m().id;
                return (
                  <View
                    testID={`appearance-mode-${m().id}`}
                    onPress={() => void setAppColorMode(m().id)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      active()
                        ? "flex-row items-center gap-1.5 rounded-md bg-background border border-border px-2.5 py-1 active:opacity-75"
                        : "flex-row items-center gap-1.5 rounded-md border border-transparent px-2.5 py-1 hover:bg-accent active:opacity-75"
                    }
                  >
                    <Ico
                      icon={m().icon}
                      size={12}
                      class={active() ? "text-foreground" : "text-muted-foreground"}
                    />
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-foreground"
                          : "text-[11.5px] text-muted-foreground"
                      }
                    >
                      {m().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>

        <View class="flex-row flex-wrap gap-2.5">
          <Each of={SIP_THEMES}>
            {(t) => {
              const active = () => activeThemeId() === t().id;
              const pal = () => t()[colorScheme()];
              return (
                <View
                  testID={`theme-card-${t().id}`}
                  onPress={() => void setAppTheme(t().id)}
                  role="button"
                  style={{ width: 224, cursor: "pointer" }}
                  class={
                    active()
                      ? "rounded-xl border border-sip-dot bg-card p-3 gap-2 active:opacity-80"
                      : "rounded-xl border border-border bg-background hover:bg-secondary p-3 gap-2 active:opacity-80"
                  }
                >
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-1">
                      <View
                        class="w-3.5 h-3.5 rounded-full border"
                        style={{ backgroundColor: pal().paper, borderColor: pal().border }}
                      />
                      <View
                        class="w-3.5 h-3.5 rounded-full border"
                        style={{ backgroundColor: pal().list, borderColor: pal().border }}
                      />
                      <View
                        class="w-3.5 h-3.5 rounded-full"
                        style={{ backgroundColor: pal().border }}
                      />
                      <View
                        class="w-3.5 h-3.5 rounded-full"
                        style={{ backgroundColor: pal().accentDot }}
                      />
                    </View>
                    <Text
                      class={
                        active()
                          ? `text-[10.5px] font-medium ${SIP_ACCENT.text}`
                          : t().isDefault
                            ? "text-[10px] font-medium text-muted-foreground"
                            : "text-[10px] text-transparent"
                      }
                    >
                      {active() ? "✓ 使用中" : t().isDefault ? "默认" : " "}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <View class="flex-row items-center gap-1.5">
                      <Text class="text-[13px] font-semibold text-foreground">{t().name}</Text>
                      <Text class="text-[10.5px] text-muted-foreground">{t().subtitle}</Text>
                    </View>
                    <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                      {t().description}
                    </Text>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      {/* Sidebar Modules Card */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
        <View class="flex-row items-center gap-2">
          <Ico icon={SlidersHorizontal} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">侧栏功能模块</Text>
          <Text class="text-[12px] text-muted-foreground">
            · 关闭后仍可通过 ⌘K 命令面板直达
          </Text>
        </View>

        <View class="rounded-xl border border-border bg-sidebar overflow-hidden">
          <SettingsSwitchRow
            testID="toggle-show-highlights"
            title="显示「金句」"
            desc="在侧栏展示划线笔记库与海报工坊入口"
            checked={() => s().showHighlights}
            onToggle={() => {
              const next = !s().showHighlights;
              void updateSipTypography({ showHighlights: next });
              if (!next && activeChannel().mode === "highlights") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-vocab"
            borderedTop
            title="显示「生词本」"
            desc="在侧栏展示词卡收藏与间隔复习入口"
            checked={() => s().showVocab}
            onToggle={() => {
              const next = !s().showVocab;
              void updateSipTypography({ showVocab: next });
              if (!next && activeChannel().mode === "vocab") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-x-bookmarks"
            borderedTop
            title="显示「X 书签」"
            desc="在侧栏展示 X 书签与外链文章归档"
            checked={() => s().showXBookmarks !== false}
            onToggle={() => {
              const next = !(s().showXBookmarks !== false);
              void updateSipTypography({ showXBookmarks: next });
              if (!next && activeChannel().mode === "x_bookmarks") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-stats"
            borderedTop
            title="显示「学习统计」"
            desc="在侧栏展示跨模态阅读时长与热力图工作台"
            checked={() => s().showStats !== false}
            onToggle={() => {
              const next = !(s().showStats !== false);
              void updateSipTypography({ showStats: next });
              if (!next && activeChannel().mode === "stats") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-social"
            borderedTop
            title="启用「动态」（X / 微博 / 即刻 / RSSHub）"
            desc="在侧栏与探索发现展示实时社交动态信息流"
            checked={() => s().showSocial !== false}
            onToggle={() => {
              const next = !(s().showSocial !== false);
              void updateSipTypography({ showSocial: next });
              if (!next && activeChannel().mode === "social") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
        </View>
      </View>

      {/* Stream List Appearance Card */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
        <View class="flex-row items-center gap-2">
          <Ico icon={LayoutList} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">信息流列表样式</Text>
        </View>

        <View class="rounded-xl border border-border bg-sidebar overflow-hidden">
          <SettingsSwitchRow
            title="列表显示缩略图"
            desc="在文章与动态条目右侧展示封面或首图"
            checked={() => s().showThumbnails}
            onToggle={() => void updateSipTypography({ showThumbnails: !s().showThumbnails })}
          />
          <SettingsSwitchRow
            borderedTop
            title="列表显示摘要"
            desc="在标题下方预览两行正文摘要"
            checked={() => s().showSummary}
            onToggle={() => void updateSipTypography({ showSummary: !s().showSummary })}
          />
          <SettingsSwitchRow
            borderedTop
            title="紧凑列表密度"
            desc="减小条目间距，一屏容纳更多文章"
            checked={() => s().listDensity === "compact"}
            onToggle={() =>
              void updateSipTypography({
                listDensity: s().listDensity === "compact" ? "comfortable" : "compact",
              })
            }
          />
        </View>
      </View>
    </View>
  );
}
