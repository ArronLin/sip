/**
 * [INPUT]: depends on nsh primitives (View, Text, Image, If, Each), types (BriefingQuickItem), SIP_ACCENT, Icons
 * [OUTPUT]: exports BriefingQuickSection rendering Section 02 "速览摘要" with crisp rounded-2xl 2-column magazine dispatch cards and compact TOC micro-thumb list mode
 * [POS]: Modular quick-briefings section inside DailyBriefingPanel keeping clean card surface separation and <= 800 lines per file
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Image, Text, View } from "nsh";
import type { BriefingQuickItem } from "../types";
import { SIP_ACCENT } from "../utils/tokens";
import { BookOpen, Check, ChevronDown, ChevronRight, EyeOff, Ico } from "./Icons";

const ROMAN = ["I", "II", "III", "IV", "V"];

export interface GroupedBriefs {
  group: string;
  items: Array<{ item: BriefingQuickItem; index: number }>;
}

interface BriefingQuickSectionProps {
  groups: () => GroupedBriefs[];
  totalCount: () => number;
  doneCount: () => number;
  mode: () => "scan" | "detail";
  onModeChange: (next: "scan" | "detail") => void;
  unreadOnly: () => boolean;
  onToggleUnreadOnly: () => void;
  expandedIds: () => Record<string, boolean>;
  onToggleExpand: (id: string) => void;
  mutedIds: () => Record<string, boolean>;
  promotedIds: () => Record<string, boolean>;
  serifFamily: () => string;
  visibleImage: (url?: string | null) => string | null;
  onImageLoad: (url: string, e: { size?: { width?: number; height?: number } }) => void;
  onImageError: (url: string) => void;
  onOpenBrief: (item: BriefingQuickItem) => void;
  onToggleRead: (item: BriefingQuickItem) => void;
  onMute: (item: BriefingQuickItem) => void;
  onMarkAllRead: () => void;
}

export function BriefingQuickSection(props: BriefingQuickSectionProps) {
  function renderBriefActions(item: BriefingQuickItem) {
    const isMuted = () => Boolean(props.mutedIds()[item.id]);
    const isPromoted = () => Boolean(props.promotedIds()[item.id]);
    return (
      <View class="flex-row items-center gap-1">
        <View
          onPress={() => props.onMute(item)}
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-secondary active:opacity-75"
        >
          <Ico icon={EyeOff} size={11.5} class="text-muted-foreground" />
          <Text class="text-[11px] text-muted-foreground">{isMuted() ? "已降权" : "少推"}</Text>
        </View>
        <View
          onPress={() => props.onToggleRead(item)}
          role="button"
          style={{ cursor: "pointer" }}
          class="rounded-lg px-2 py-1 hover:bg-secondary active:opacity-75"
        >
          <Text
            class={
              item.isRead
                ? "text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                : "text-[11px] text-muted-foreground"
            }
          >
            {item.isRead ? "✓ 已阅" : "已阅"}
          </Text>
        </View>
        <View
          onPress={() => props.onOpenBrief(item)}
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-row items-center gap-1 rounded-lg bg-secondary px-2.5 py-1 hover:bg-muted active:opacity-75"
        >
          <Ico icon={BookOpen} size={11.5} class="text-foreground" />
          <Text class="text-[11px] font-medium text-foreground">
            {isPromoted() ? "✓ 已打开" : "展开精读"}
          </Text>
        </View>
      </View>
    );
  }

  function renderDispatchCard(entry: { item: BriefingQuickItem; index: number }) {
    const item = entry.item;
    const isMuted = () => Boolean(props.mutedIds()[item.id]);
    const briefImg = () => props.visibleImage(item.image);
    return (
      <View
        style={{ flex: 1, minWidth: 290 }}
        class={
          isMuted()
            ? "min-w-0 rounded-2xl border border-border bg-card overflow-hidden justify-between opacity-45"
            : item.isRead
              ? "min-w-0 rounded-2xl border border-border bg-card overflow-hidden justify-between opacity-68"
              : "min-w-0 rounded-2xl border border-border bg-card overflow-hidden justify-between"
        }
      >
        <View
          onPress={() => props.onOpenBrief(item)}
          role="button"
          accessibilityLabel={`展开精读：${item.headline}`}
          style={{ cursor: "pointer" }}
          class="flex-1 p-5 pb-3.5 gap-2.5 hover:bg-secondary/22 active:opacity-90"
        >
          <View class="flex-row items-center justify-between gap-2">
            <View class="flex-row items-center gap-2 flex-1 min-w-0">
              <Text class={`text-[11px] font-mono font-semibold ${SIP_ACCENT.text}`}>
                {String(entry.index).padStart(2, "0")}
              </Text>
              <Text class="text-[11px] text-muted-foreground line-clamp-1 flex-1">
                {item.sources.slice(0, 2).join(" · ")}
              </Text>
            </View>
            <If when={item.mergedCount > 1}>
              <View class="rounded-full bg-secondary px-2 py-0.5">
                <Text class="text-[10px] font-mono text-muted-foreground">{item.mergedCount} 源交叉</Text>
              </View>
            </If>
          </View>

          <View class="flex-row items-start gap-3.5">
            <View class="flex-1 min-w-0 gap-1.5">
              <View class="gap-0.5">
                <Text
                  style={{ fontFamily: props.serifFamily() }}
                  class="text-[15.5px] leading-[22.5px] font-semibold text-foreground"
                >
                  {item.headline}
                </Text>
                <If when={Boolean(item.headlineOrig && item.headlineOrig !== item.headline)}>
                  <Text class="text-[11px] leading-[16px] text-muted-foreground/75 line-clamp-1">
                    {item.headlineOrig}
                  </Text>
                </If>
              </View>
              <Text class="text-[12.5px] leading-[19.5px] text-muted-foreground line-clamp-3">
                {item.summary}
              </Text>
            </View>

            <If when={Boolean(briefImg())}>
              <View
                style={{ width: 104, height: 74, flexShrink: 0 }}
                class="rounded-xl overflow-hidden border border-border/75 bg-muted/60"
              >
                <Image
                  src={briefImg()!}
                  fadeDuration={140}
                  onLoad={(e) => props.onImageLoad(briefImg()!, e)}
                  onError={() => props.onImageError(briefImg()!)}
                  style={{ width: 104, height: 74, objectFit: "cover" }}
                />
              </View>
            </If>
          </View>
        </View>

        <View class="px-5 pb-3 pt-0.5">
          <View class="flex-row items-center justify-between gap-2 pt-2 border-t border-border/60">
            <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
              <If when={item.isRead}>
                <Ico icon={Check} size={12} class="text-emerald-600 dark:text-emerald-400" />
              </If>
              <Text class="text-[11px] text-muted-foreground line-clamp-1">
                {item.sources[0] || ""}
              </Text>
            </View>
            {renderBriefActions(item)}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View class="gap-4 pt-1">
      <View class="flex-row items-center justify-between flex-wrap gap-3">
        <View class="flex-row items-baseline gap-2.5">
          <Text class={`text-[11px] font-mono tracking-wider ${SIP_ACCENT.text}`}>02</Text>
          <Text class="text-[14.5px] font-semibold text-foreground">速览摘要</Text>
          <Text class="text-[12px] text-muted-foreground">{props.totalCount()} 条</Text>
        </View>

        <View class="flex-row items-center gap-2">
          <View
            onPress={props.onToggleUnreadOnly}
            role="button"
            style={{ cursor: "pointer" }}
            class={
              props.unreadOnly()
                ? "rounded-lg bg-sip-dot/12 px-2.5 py-1.5 active:opacity-75"
                : "rounded-lg px-2.5 py-1.5 hover:bg-secondary active:opacity-75"
            }
          >
            <Text
              class={
                props.unreadOnly()
                  ? `text-[11.5px] font-medium ${SIP_ACCENT.text}`
                  : "text-[11.5px] text-muted-foreground"
              }
            >
              仅看未读
            </Text>
          </View>

          <View class="flex-row items-center rounded-lg bg-secondary border border-border p-0.5">
            <View
              onPress={() => props.onModeChange("detail")}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                props.mode() === "detail"
                  ? "rounded-md bg-card px-2.5 py-1"
                  : "rounded-md px-2.5 py-1 hover:bg-muted/60 active:opacity-75"
              }
            >
              <Text
                class={
                  props.mode() === "detail"
                    ? "text-[11.5px] font-medium text-foreground"
                    : "text-[11.5px] text-muted-foreground"
                }
              >
                杂志短波
              </Text>
            </View>
            <View
              onPress={() => props.onModeChange("scan")}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                props.mode() === "scan"
                  ? "rounded-md bg-card px-2.5 py-1"
                  : "rounded-md px-2.5 py-1 hover:bg-muted/60 active:opacity-75"
              }
            >
              <Text
                class={
                  props.mode() === "scan"
                    ? "text-[11.5px] font-medium text-foreground"
                    : "text-[11.5px] text-muted-foreground"
                }
              >
                极简目录
              </Text>
            </View>
          </View>

          <View
            onPress={props.onMarkAllRead}
            role="button"
            style={{ cursor: "pointer" }}
            class="rounded-lg px-2.5 py-1.5 hover:bg-secondary active:opacity-75"
          >
            <Text class="text-[11.5px] font-medium text-muted-foreground">
              {props.doneCount() === props.totalCount() ? "✓ 速览已全阅" : "全部已阅"}
            </Text>
          </View>
        </View>
      </View>

      <View class="gap-5">
        <Each of={props.groups()}>
          {(grp, gIdx) => (
            <View class="gap-2.5">
              <View class="flex-row items-center gap-2.5 px-0.5">
                <Text class="text-[11px] font-mono text-muted-foreground">
                  {ROMAN[gIdx()] || String(gIdx() + 1)}.
                </Text>
                <Text class="text-[12px] font-semibold tracking-wide text-foreground/85">
                  {grp().group}
                </Text>
                <View style={{ height: 1 }} class="flex-1 bg-border/70" />
                <Text class="text-[10.5px] font-mono text-muted-foreground">
                  {grp().items.length} 条
                </Text>
              </View>

              <If
                when={props.mode() === "detail"}
                else={
                  <View class="rounded-2xl border border-border bg-card overflow-hidden">
                    <Each of={grp().items}>
                      {(entry, rowIdx) => {
                        const item = () => entry().item;
                        const isExpanded = () => Boolean(props.expandedIds()[item().id]);
                        const isMuted = () => Boolean(props.mutedIds()[item().id]);
                        const briefImg = () => props.visibleImage(item().image);
                        return (
                          <View
                            class={
                              rowIdx() > 0
                                ? `border-t border-border/75 ${isMuted() ? "opacity-45" : ""}`
                                : isMuted()
                                  ? "opacity-45"
                                  : ""
                            }
                          >
                            <View
                              onPress={() => props.onToggleExpand(item().id)}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="flex-row items-center gap-3 px-4 py-3 hover:bg-secondary/45 active:opacity-80"
                            >
                              <Text class="text-[11.5px] font-mono text-muted-foreground" style={{ width: 22 }}>
                                {String(entry().index).padStart(2, "0")}
                              </Text>

                              <View class="flex-1 min-w-0 gap-0.5">
                                <Text
                                  class={
                                    item().isRead
                                      ? "text-[13.5px] leading-[20px] text-muted-foreground"
                                      : "text-[13.5px] leading-[20px] font-medium text-foreground"
                                  }
                                >
                                  {item().headline}
                                </Text>
                                <If when={Boolean(item().headlineOrig && item().headlineOrig !== item().headline)}>
                                  <Text class="text-[11.5px] leading-[16px] text-muted-foreground/75 line-clamp-1">
                                    {item().headlineOrig}
                                  </Text>
                                </If>
                              </View>

                              <View class="flex-row items-center gap-2.5">
                                <If when={!isExpanded() && Boolean(briefImg())}>
                                  <View
                                    style={{ width: 48, height: 32, flexShrink: 0 }}
                                    class="rounded-md overflow-hidden border border-border/70 bg-muted/60"
                                  >
                                    <Image
                                      src={briefImg()!}
                                      fadeDuration={120}
                                      onLoad={(e) => props.onImageLoad(briefImg()!, e)}
                                      onError={() => props.onImageError(briefImg()!)}
                                      style={{ width: 48, height: 32, objectFit: "cover" }}
                                    />
                                  </View>
                                </If>
                                <If when={item().mergedCount > 1}>
                                  <View class="rounded bg-secondary px-1.5 py-0.5">
                                    <Text class="text-[10.5px] text-muted-foreground">
                                      {item().mergedCount} 源交叉
                                    </Text>
                                  </View>
                                </If>
                                <Text class="text-[11.5px] text-muted-foreground">
                                  {item().sources[0] || ""}
                                </Text>
                                <If when={item().isRead}>
                                  <Ico icon={Check} size={13} class="text-emerald-600 dark:text-emerald-400" />
                                </If>
                                <Ico
                                  icon={isExpanded() ? ChevronDown : ChevronRight}
                                  size={14}
                                  class="text-muted-foreground"
                                />
                              </View>
                            </View>

                            <If when={isExpanded()}>
                              <View class="px-4 pb-3.5 pt-0.5 gap-2.5" style={{ paddingLeft: 50 }}>
                                <View
                                  onPress={() => props.onOpenBrief(item())}
                                  role="button"
                                  style={{ cursor: "pointer" }}
                                  class="flex-row items-start gap-4 rounded-xl p-1 -m-1 hover:bg-secondary/35 active:opacity-85"
                                >
                                  <Text class="flex-1 text-[12.5px] leading-[20px] text-muted-foreground">
                                    {item().summary}
                                  </Text>
                                  <If when={Boolean(briefImg())}>
                                    <View
                                      style={{ width: 108, height: 72, flexShrink: 0 }}
                                      class="rounded-lg overflow-hidden border border-border/75 bg-muted/60"
                                    >
                                      <Image
                                        src={briefImg()!}
                                        fadeDuration={140}
                                        onLoad={(e) => props.onImageLoad(briefImg()!, e)}
                                        onError={() => props.onImageError(briefImg()!)}
                                        style={{ width: 108, height: 72, objectFit: "cover" }}
                                      />
                                    </View>
                                  </If>
                                </View>
                                <View class="flex-row items-center justify-between flex-wrap gap-2">
                                  <View class="flex-row items-center flex-wrap gap-1.5">
                                    <Each of={item().sources}>
                                      {(src) => (
                                        <View class="rounded-md bg-secondary px-2 py-0.5">
                                          <Text class="text-[11px] text-secondary-foreground">{src()}</Text>
                                        </View>
                                      )}
                                    </Each>
                                  </View>
                                  {renderBriefActions(item())}
                                </View>
                              </View>
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                }
              >
                <View class="flex-row flex-wrap gap-3.5">
                  <Each of={grp().items}>{(entry) => renderDispatchCard(entry())}</Each>
                </View>
              </If>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
