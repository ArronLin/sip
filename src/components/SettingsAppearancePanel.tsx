/**
 * [INPUT]: SIP_ACCENT 与 SIP_THEMES 提供外观与主题预设。depends on nsh primitives (colorScheme, signal, Text, View), appStore (activeChannel, activeColorMode, activeThemeId, openKnowledgeHub, selectChannel, setAppColorMode, setAppTheme, sipSettings, updateSipTypography), SettingsSwitchRow, Icons
 * [OUTPUT]: exports SettingsAppearanceSection managing 5 four-character themes (5-column mini-window gallery with hover/active inspector strip), Light/Dark/System mode, 书房与侧栏栏目开关（收藏内 X 书签标签页、知识本金句/生词本/学习统计子标签页与动态开关）, and stream list density/thumbnail/summary display
 * [POS]: Mounted as Settings › 外观与界面 inside SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { colorScheme, signal, Text, View } from "nsh";
import {
  activeChannel,
  activeColorMode,
  activeThemeId,
  openKnowledgeHub,
  selectChannel,
  setAppColorMode,
  setAppTheme,
  sipSettings,
  updateSipTypography,
} from "../store/appStore";
import type { SipColorMode } from "../types";
import { getSipTheme, SIP_ACCENT, SIP_THEMES, type SipThemeId } from "../utils/tokens";
import { Check, Ico, LayoutList, Monitor, Moon, Palette, SlidersHorizontal, Sun } from "./Icons";
import { SettingsSwitchRow } from "./SettingsPrimitives";

export function SettingsAppearanceSection() {
  const s = sipSettings;
  const hoveredThemeId = signal<SipThemeId | null>(null);
  const inspectedTheme = () => getSipTheme(hoveredThemeId() ?? activeThemeId());
  const inspectedPalette = () => inspectedTheme()[colorScheme()];
  const isInspectingActive = () => inspectedTheme().id === activeThemeId();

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
          <View class="flex-row items-center gap-0.5 rounded-lg border border-border/60 bg-muted p-0.5">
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
                        ? "flex-row items-center gap-1.5 rounded-md bg-background border border-border/80 px-2.5 py-1 active:opacity-75"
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

        {/* 5-Column Mini-Window Theme Gallery */}
        <View class="flex-row gap-3">
          <Each of={SIP_THEMES}>
            {(t) => {
              const active = () => activeThemeId() === t().id;
              const hovered = () => hoveredThemeId() === t().id;
              const pal = () => t()[colorScheme()];
              return (
                <View
                  testID={`theme-card-${t().id}`}
                  onPress={() => void setAppTheme(t().id)}
                  onMouseEnter={() => hoveredThemeId.set(t().id)}
                  onMouseLeave={() => {
                    if (hoveredThemeId() === t().id) hoveredThemeId.set(null);
                  }}
                  role="button"
                  accessibilityLabel={t().name}
                  accessibilityState={{ selected: active() }}
                  style={{ cursor: "pointer" }}
                  class="flex-1 min-w-0 items-center gap-2 active:opacity-80"
                >
                  {/* Selection Ring Container (fixed 2px border prevents any hover/select jitter) */}
                  <View
                    class="w-full rounded-[13px] p-[2px]"
                    style={{
                      borderWidth: 2,
                      borderColor: active()
                        ? pal().accentDot
                        : hovered()
                          ? pal().border
                          : "transparent",
                    }}
                  >
                    {/* Mini Sip Window Preview */}
                    <View
                      class="w-full flex-row rounded-[9px] overflow-hidden"
                      style={{
                        height: 86,
                        backgroundColor: pal().paper,
                        borderWidth: 1,
                        borderColor: pal().border,
                      }}
                    >
                      {/* Mini Sidebar */}
                      <View
                        class="p-1.5 justify-between"
                        style={{
                          width: "35%",
                          backgroundColor: pal().list,
                          borderRightWidth: 1,
                          borderRightColor: pal().border,
                        }}
                      >
                        {/* Subtle Window Controls */}
                        <View class="flex-row items-center gap-[3px] px-0.5 pt-0.5">
                          <View
                            class="rounded-full"
                            style={{ width: 4, height: 4, backgroundColor: pal().border }}
                          />
                          <View
                            class="rounded-full"
                            style={{ width: 4, height: 4, backgroundColor: pal().border }}
                          />
                          <View
                            class="rounded-full"
                            style={{ width: 4, height: 4, backgroundColor: pal().border }}
                          />
                        </View>

                        {/* Sidebar Navigation Items */}
                        <View class="gap-1.5 pb-0.5">
                          <View
                            class="flex-row items-center gap-1 rounded-[4px] px-1"
                            style={{ height: 13, backgroundColor: pal().card }}
                          >
                            <View
                              class="rounded-full"
                              style={{ width: 4, height: 4, backgroundColor: pal().accentDot }}
                            />
                            <View
                              class="flex-1 rounded-full"
                              style={{ height: 3, backgroundColor: pal().ink, opacity: 0.7 }}
                            />
                          </View>
                          <View class="px-1">
                            <View
                              class="rounded-full"
                              style={{ width: "78%", height: 3, backgroundColor: pal().muted, opacity: 0.35 }}
                            />
                          </View>
                          <View class="px-1">
                            <View
                              class="rounded-full"
                              style={{ width: "62%", height: 3, backgroundColor: pal().muted, opacity: 0.28 }}
                            />
                          </View>
                        </View>
                      </View>

                      {/* Mini Reader Paper Pane */}
                      <View class="flex-1 p-2 justify-between" style={{ backgroundColor: pal().paper }}>
                        <View class="gap-1.5">
                          {/* Accent Eyebrow */}
                          <View
                            class="rounded-full"
                            style={{ width: "36%", height: 3.5, backgroundColor: pal().accentDot }}
                          />
                          {/* Title & Body Lines */}
                          <View
                            class="rounded-full"
                            style={{ width: "86%", height: 5, backgroundColor: pal().ink, opacity: 0.85 }}
                          />
                          <View class="gap-1 pt-0.5">
                            <View
                              class="rounded-full"
                              style={{ width: "94%", height: 3, backgroundColor: pal().muted, opacity: 0.38 }}
                            />
                            <View
                              class="rounded-full"
                              style={{ width: "72%", height: 3, backgroundColor: pal().muted, opacity: 0.3 }}
                            />
                          </View>
                        </View>

                        {/* Mini Accent Surface Card */}
                        <View
                          class="flex-row items-center gap-1.5 rounded-[5px] px-1.5"
                          style={{
                            height: 16,
                            backgroundColor: pal().card,
                            borderWidth: 0.5,
                            borderColor: pal().border,
                          }}
                        >
                          <View
                            class="rounded-full"
                            style={{ width: 4.5, height: 4.5, backgroundColor: pal().accentDot }}
                          />
                          <View
                            class="rounded-full"
                            style={{ width: "54%", height: 3, backgroundColor: pal().accentText, opacity: 0.78 }}
                          />
                        </View>
                      </View>

                      {/* Active Check Badge */}
                      <If when={active()}>
                        <View
                          class="items-center justify-center rounded-full"
                          style={{
                            position: "absolute",
                            top: 5,
                            right: 5,
                            width: 16,
                            height: 16,
                            backgroundColor: pal().accentDot,
                          }}
                        >
                          <Ico icon={Check} size={10} strokeWidth={2.5} class="text-primary-foreground" />
                        </View>
                      </If>
                    </View>
                  </View>

                  {/* Theme Name */}
                  <Text
                    class={
                      active()
                        ? "text-[12.5px] font-semibold text-foreground"
                        : "text-[12.5px] font-medium text-muted-foreground"
                    }
                  >
                    {t().name}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        {/* Active / Hovered Theme Inspector Strip (no text truncation) */}
        <View class="flex-row items-center justify-between gap-4 rounded-xl border border-border/70 bg-secondary/60 px-3.5 py-2.5">
          <View class="flex-1 min-w-0 gap-0.5">
            <View class="flex-row items-center gap-2">
              <Text class="text-[12.5px] font-semibold text-foreground">
                {inspectedTheme().name}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {inspectedTheme().subtitle}
              </Text>
              <Text
                class={
                  isInspectingActive()
                    ? `text-[10.5px] font-medium ${SIP_ACCENT.text}`
                    : "text-[10.5px] text-muted-foreground"
                }
              >
                {isInspectingActive()
                  ? "· 当前使用"
                  : inspectedTheme().isDefault
                    ? "· 默认主题 · 点击切换"
                    : "· 点击切换"}
              </Text>
            </View>
            <Text class="text-[11.5px] text-muted-foreground">
              {inspectedTheme().description}
            </Text>
          </View>

          {/* 4-Step Material Swatches */}
          <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
            <View
              class="rounded-full"
              style={{
                width: 14,
                height: 14,
                backgroundColor: inspectedPalette().paper,
                borderWidth: 1,
                borderColor: inspectedPalette().border,
              }}
            />
            <View
              class="rounded-full"
              style={{
                width: 14,
                height: 14,
                backgroundColor: inspectedPalette().list,
                borderWidth: 1,
                borderColor: inspectedPalette().border,
              }}
            />
            <View
              class="rounded-full"
              style={{
                width: 14,
                height: 14,
                backgroundColor: inspectedPalette().card,
                borderWidth: 1,
                borderColor: inspectedPalette().border,
              }}
            />
            <View
              class="rounded-full"
              style={{
                width: 14,
                height: 14,
                backgroundColor: inspectedPalette().accentDot,
              }}
            />
          </View>
        </View>
      </View>

      {/* Sidebar & Study Hub Modules Card */}
      <View class="rounded-xl border border-border bg-card p-5 gap-2">
        <View class="flex-row items-center gap-2 pb-1">
          <Ico icon={SlidersHorizontal} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">侧栏与书房栏目</Text>
          <Text class="text-[12px] text-muted-foreground">
            · 关闭后仍可通过 ⌘K 直达
          </Text>
        </View>

        <View class="border-t border-border/60">
          <SettingsSwitchRow
            testID="toggle-show-x-bookmarks"
            title="在「收藏」中显示「X 书签」"
            desc="在收藏页顶部提供 X 书签切换"
            checked={() => s().showXBookmarks !== false}
            onToggle={() => {
              const next = !(s().showXBookmarks !== false);
              void updateSipTypography({ showXBookmarks: next });
              if (!next && activeChannel().mode === "x_bookmarks") {
                void selectChannel({ mode: "bookmarks", label: "收藏" });
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-highlights"
            borderedTop
            title="「知识本」显示「金句」"
            desc="跨模态划线摘录与海报工坊"
            checked={() => s().showHighlights}
            onToggle={() => {
              const next = !s().showHighlights;
              void updateSipTypography({ showHighlights: next });
              if (!next && activeChannel().mode === "highlights") {
                if (s().showVocab || s().showStats !== false) {
                  void openKnowledgeHub();
                } else {
                  void selectChannel({ mode: "qiaomu", label: "精选栏目" });
                }
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-vocab"
            borderedTop
            title="「知识本」显示「生词本」标签页"
            desc="展示词卡收藏、间隔复习与侧栏待复习提醒"
            checked={() => s().showVocab}
            onToggle={() => {
              const next = !s().showVocab;
              void updateSipTypography({ showVocab: next });
              if (!next && activeChannel().mode === "vocab") {
                if (s().showHighlights || s().showStats !== false) {
                  void openKnowledgeHub();
                } else {
                  void selectChannel({ mode: "qiaomu", label: "精选栏目" });
                }
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-stats"
            borderedTop
            title="「知识本」显示「学习统计」标签页"
            desc="展示跨模态阅读时长、热力图与 AI 学习画像"
            checked={() => s().showStats !== false}
            onToggle={() => {
              const next = !(s().showStats !== false);
              void updateSipTypography({ showStats: next });
              if (!next && activeChannel().mode === "stats") {
                if (s().showHighlights || s().showVocab) {
                  void openKnowledgeHub();
                } else {
                  void selectChannel({ mode: "qiaomu", label: "精选栏目" });
                }
              }
            }}
          />
          <SettingsSwitchRow
            testID="toggle-show-social"
            borderedTop
            title="启用「动态」（X / 微博 / 即刻 / 知乎）"
            desc="在侧栏与探索发现展示实时社交动态信息流"
            checked={() => s().showSocial !== false}
            onToggle={() => {
              const next = !(s().showSocial !== false);
              void updateSipTypography({ showSocial: next });
              if (!next && activeChannel().mode === "social") {
                void selectChannel({ mode: "qiaomu", label: "精选栏目" });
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

        {/* Live Stream List Preview */}
        <View
          testID="settings-stream-list-preview"
          class="rounded-xl border border-border bg-sidebar/70 overflow-hidden"
        >
          <View class="px-3.5 py-2 border-b border-border/60">
            <Text class="text-[11px] font-medium text-muted-foreground">信息流列表示样</Text>
          </View>
          {[
            {
              source: "Simon Willison's Weblog",
              time: "1 小时前",
              title: "How sandboxes unlock faster AI agent workflows",
              summary: "A closer look at lightweight isolation, instant startup, and safe code execution.",
            },
            {
              source: "少数派",
              time: "3 小时前",
              title: "把阅读器打磨得顺手：排版、对比度与信息密度",
              summary: "好的列表应当在扫读效率与呼吸感之间找到恰当的平衡。",
            },
          ].map((item, idx) => (
            <View
              class={
                (idx > 0 ? "border-t border-border/60 " : "") +
                (s().listDensity === "compact"
                  ? "flex-row items-start justify-between gap-3 px-3.5 py-2"
                  : "flex-row items-start justify-between gap-3 px-3.5 py-3.5")
              }
            >
              <View class="flex-1 min-w-0 gap-1">
                <Text class="text-[11px] text-muted-foreground">{`${item.source} · ${item.time}`}</Text>
                <Text class="text-[13px] font-semibold text-foreground line-clamp-1">
                  {item.title}
                </Text>
                <If when={s().showSummary}>
                  <Text class="text-[12px] text-muted-foreground line-clamp-2">{item.summary}</Text>
                </If>
              </View>
              <If when={s().showThumbnails}>
                <View
                  class="rounded-lg border border-border/70 bg-muted items-center justify-center"
                  style={{ width: 52, height: 52, flexShrink: 0 }}
                >
                  <Text class="text-[10px] text-muted-foreground">图</Text>
                </View>
              </If>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
