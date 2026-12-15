/**
 * [INPUT]: Popup/popupAnchor for root-level popovers, BrandIcon/EffortBars/sortEffortLevels from BrandIcon, SipTooltip for rail labels, SIP_ACCENT, nsh primitives (computed, effect, Scroll, signal, Text, View), Input from "nsh/base", escapeDismissTick from appStore, Icons
 * [OUTPUT]: exports MagpiePickerOption, MagpieModelPickerPanel (two-column icon-rail + grouped searchable model picker with favorites and custom model id entry), MagpieEffortPicker (compact effort pill + 4-bar level selector), favoriteModels helpers
 * [POS]: Shared yetone/magpie-inspired model & effort picker engine reused by ChatModelPicker, AgentModelSelector, and SettingsAiScenarios
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, effect, Scroll, signal, Text, View, type JSX } from "nsh";
import { Input } from "nsh/base";
import { escapeDismissTick } from "../store/appStore";
import { SIP_ACCENT } from "../utils/tokens";
import {
  BrandIcon,
  EffortBars,
  sortEffortLevels,
  type BrandId,
} from "./BrandIcon";
import {
  Check,
  ChevronDown,
  Ico,
  LayoutGrid,
  Search,
  Star,
  X,
} from "./Icons";
import { Popup, popupAnchor } from "./Popup";
import { SipTooltip } from "./SipTooltip";

export interface MagpiePickerOption {
  /** Unique key across the picker, e.g. `${providerId}::${model}` */
  id: string;
  providerId: string;
  model: string;
  /** Primary display label, e.g. "DeepSeek V4 Pro" or "gpt-5.4" */
  label: string;
  /** Muted secondary subtitle, e.g. "DeepSeek · via OpenRouter" */
  note?: string;
  /** Section & rail group name, e.g. "DeepSeek" / "Codex" / "OpenAI" */
  group: string;
  /** Icon brand for the left rail group button */
  groupIconBrand?: BrandId | null;
  /** Icon brand for this specific model row */
  iconBrand?: BrandId | null;
  /** Pinned default row (e.g. "Default · what Codex ships with") */
  isDefault?: boolean;
  /** Shows a subtle emerald FREE badge */
  isFree?: boolean;
  isAgent?: boolean;
}

const FAV_STORAGE_KEY = "sip.favoriteModels.v1";

interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getLocalStorage(): SimpleStorage | undefined {
  return (globalThis as { localStorage?: SimpleStorage }).localStorage;
}

function loadFavorites(): string[] {
  try {
    const raw = getLocalStorage()?.getItem(FAV_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === "string" && x.length > 0);
    }
  } catch {
    // ignore storage errors in headless tests
  }
  return [];
}

function persistFavorites(ids: string[]) {
  try {
    getLocalStorage()?.setItem(FAV_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

export const favoriteModelIds = signal<string[]>(loadFavorites());

export function isFavoriteModel(id: string): boolean {
  return favoriteModelIds().includes(id);
}

export function toggleFavoriteModel(id: string) {
  if (!id) return;
  const cur = favoriteModelIds();
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
  favoriteModelIds.set(next);
  persistFavorites(next);
}

export function isNamedFreeModel(id: string, label?: string): boolean {
  return [id, label ?? ""].some((s) => /(^|[^a-z])free($|[^a-z])/i.test(s));
}

interface GroupedEntry {
  kind: "header" | "item";
  key: string;
  header?: string;
  option?: MagpiePickerOption;
}

export function MagpieModelPickerPanel(props: {
  options: () => MagpiePickerOption[];
  selectedId: () => string;
  onSelect: (opt: MagpiePickerOption) => void;
  allowCustomModelId?: boolean;
  onPickCustomModelId?: (rawId: string) => void;
  placeholder?: string;
  width?: number;
  maxHeight?: number;
  searchTestID?: string;
  headerRight?: () => JSX.Element;
  footer?: () => JSX.Element;
}) {
  const query = signal("");
  const activeGroup = signal<string>("all"); // "all" | "favorites" | groupName

  const groups = computed(() => {
    const seen = new Map<string, { name: string; brand: BrandId | null; providerId: string }>();
    for (const o of props.options()) {
      if (!o.group || o.isDefault) continue;
      if (!seen.has(o.group)) {
        seen.set(o.group, {
          name: o.group,
          brand: o.groupIconBrand ?? o.iconBrand ?? null,
          providerId: o.providerId,
        });
      }
    }
    return Array.from(seen.values());
  });

  const showRail = computed(() => groups().length > 1 || favoriteModelIds().length > 0);

  const filteredOptions = computed(() => {
    const all = props.options();
    const q = query().trim().toLowerCase();
    const grp = activeGroup();
    const favs = favoriteModelIds();

    let list = all;
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      list = all.filter((o) => {
        const hay = `${o.label} ${o.model} ${o.providerId} ${o.group} ${o.note ?? ""}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    } else if (grp === "favorites") {
      list = all.filter((o) => favs.includes(o.id));
    } else if (grp !== "all") {
      list = all.filter((o) => o.group === grp);
    }

    // Lift currently selected item to top (below pinned default) when browsing "all" without query
    if (!q && grp === "all") {
      const selId = props.selectedId();
      const selIdx = list.findIndex((o) => o.id === selId && !o.isDefault);
      if (selIdx > 0) {
        const copy = [...list];
        const [picked] = copy.splice(selIdx, 1);
        const firstNonDefault = copy.findIndex((o) => !o.isDefault);
        const insertAt = firstNonDefault < 0 ? copy.length : firstNonDefault;
        copy.splice(insertAt, 0, { ...picked!, group: "" });
        return copy;
      }
    }

    return list;
  });

  const entries = computed<GroupedEntry[]>(() => {
    const list = filteredOptions();
    const q = query().trim();
    const grp = activeGroup();
    const out: GroupedEntry[] = [];
    let lastGroup = "";
    for (const o of list) {
      if (!q && grp === "all" && o.group && o.group !== lastGroup && !o.isDefault) {
        out.push({ kind: "header", key: `hdr:${o.group}`, header: o.group });
        lastGroup = o.group;
      }
      out.push({ kind: "item", key: `opt:${o.id}:${o.group}`, option: o });
    }
    return out;
  });

  const canUseCustom = computed(() => {
    if (!props.allowCustomModelId || !props.onPickCustomModelId) return false;
    const raw = query().trim();
    if (!raw) return false;
    return !props.options().some(
      (o) => o.model.toLowerCase() === raw.toLowerCase() || o.label.toLowerCase() === raw.toLowerCase()
    );
  });

  const panelWidth = () => props.width ?? 420;
  const listMaxHeight = () => Math.max(180, (props.maxHeight ?? 390) - 84);

  return (
    <View
      class="rounded-xl border border-border bg-card overflow-hidden flex-col"
      style={{ width: panelWidth(), maxHeight: props.maxHeight ?? 390 }}
    >
      {/* Top Search Bar (Magpie-style: Filter, or type any model id…) */}
      <View class="flex-row items-center gap-2 px-3 py-2 border-b border-border bg-card">
        <Ico icon={Search} size={13} class="text-muted-foreground" />
        <View class="flex-1 min-w-0">
          <Input
            testID={props.searchTestID}
            value={query()}
            placeholder={
              props.placeholder ??
              (props.allowCustomModelId ? "筛选模型，或输入任意模型 ID…" : "筛选模型、厂商或 Agent…")
            }
            onChange={(e) => query.set(e.value)}
            class="text-[12px] text-foreground"
          />
        </View>
        <If when={query().length > 0}>
          <View
            onPress={() => query.set("")}
            role="button"
            style={{ cursor: "pointer" }}
            class="rounded p-0.5 hover:bg-muted active:opacity-75"
          >
            <Ico icon={X} size={12} class="text-muted-foreground" />
          </View>
        </If>
        <If when={Boolean(props.headerRight)}>{props.headerRight?.()}</If>
      </View>

      {/* Two-Column Body: Left Icon Rail + Right Grouped Model List */}
      <View class="flex-row">
        <If when={showRail()}>
          <View
            class="border-r border-border bg-sidebar/60 py-1.5"
            style={{ width: 40, flexShrink: 0 }}
          >
            <Scroll style={{ maxHeight: listMaxHeight() }} contentClass="items-center gap-1 px-1">
              {/* All Models */}
              <View
                onPress={() => {
                  activeGroup.set("all");
                  query.set("");
                }}
                role="button"
                tooltip={<SipTooltip label="全部模型" placement="right" />}
                style={{ cursor: "pointer", width: 28, height: 28 }}
                class={
                  activeGroup() === "all" && !query().trim()
                    ? "items-center justify-center rounded-lg bg-primary/12 dark:bg-primary/20"
                    : "items-center justify-center rounded-lg hover:bg-accent active:opacity-75"
                }
              >
                <Ico
                  icon={LayoutGrid}
                  size={14}
                  class={
                    activeGroup() === "all" && !query().trim()
                      ? "text-foreground"
                      : "text-muted-foreground"
                  }
                />
              </View>

              {/* Favorites */}
              <View
                onPress={() => {
                  activeGroup.set("favorites");
                  query.set("");
                }}
                role="button"
                tooltip={<SipTooltip label="收藏模型" placement="right" />}
                style={{ cursor: "pointer", width: 28, height: 28 }}
                class={
                  activeGroup() === "favorites" && !query().trim()
                    ? "items-center justify-center rounded-lg bg-amber-500/15"
                    : "items-center justify-center rounded-lg hover:bg-accent active:opacity-75"
                }
              >
                <Ico
                  icon={Star}
                  size={14}
                  class={
                    activeGroup() === "favorites" && !query().trim()
                      ? "text-amber-500"
                      : "text-muted-foreground"
                  }
                />
              </View>

              <If when={groups().length > 0}>
                <View class="my-0.5 bg-border" style={{ width: 18, height: 1 }} />
              </If>

              {/* Vendor / Agent Icon Rail */}
              <Each of={groups()}>
                {(g) => {
                  const isActive = () => activeGroup() === g().name && !query().trim();
                  return (
                    <View
                      onPress={() => {
                        activeGroup.set(g().name);
                        query.set("");
                      }}
                      role="button"
                      tooltip={<SipTooltip label={g().name} placement="right" />}
                      style={{ cursor: "pointer", width: 28, height: 28 }}
                      class={
                        isActive()
                          ? "items-center justify-center rounded-lg bg-primary/12 dark:bg-primary/20"
                          : "items-center justify-center rounded-lg hover:bg-accent active:opacity-75"
                      }
                    >
                      <BrandIcon
                        brand={g().brand}
                        providerId={g().providerId}
                        preferProvider
                        size={16}
                      />
                    </View>
                  );
                }}
              </Each>
            </Scroll>
          </View>
        </If>

        {/* Right Model List */}
        <View class="flex-1 min-w-0">
          <Scroll style={{ maxHeight: listMaxHeight() }} contentClass="p-1.5 gap-0.5">
            {/* Custom Model ID Quick-Pick Row */}
            <If when={canUseCustom()}>
              <View
                onPress={() => props.onPickCustomModelId?.(query().trim())}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-sidebar/60 hover:bg-accent px-2.5 py-2 mb-1 active:opacity-75"
              >
                <View class="flex-1 min-w-0">
                  <Text class="line-clamp-1 text-[12px] font-medium text-foreground">
                    使用自定义模型 ID：{query().trim()}
                  </Text>
                  <Text class="text-[10.5px] text-muted-foreground">
                    直接写入该模型 ID，无需等待远端目录
                  </Text>
                </View>
                <Text class="text-[10.5px] font-medium text-sip-accent">选用</Text>
              </View>
            </If>

            <If
              when={entries().length > 0}
              else={
                <View class="py-8 px-3 items-center gap-1">
                  <Text class="text-[12px] text-muted-foreground text-center">
                    {activeGroup() === "favorites" && !query().trim()
                      ? "还没有收藏的模型"
                      : `没有匹配「${query().trim() || activeGroup()}」的模型`}
                  </Text>
                  <If when={activeGroup() === "favorites" && !query().trim()}>
                    <Text class="text-[11px] text-muted-foreground/80 text-center">
                      点击任意模型右侧的星标即可加入收藏
                    </Text>
                  </If>
                </View>
              }
            >
              <Each of={entries()}>
                {(entry) => (
                  <If
                    when={entry().kind === "header"}
                    else={(() => {
                      const opt = () => entry().option!;
                      const selected = () => props.selectedId() === opt().id;
                      const fav = () => isFavoriteModel(opt().id);
                      return (
                        <View
                          class={
                            selected()
                              ? "flex-row items-center justify-between gap-1 rounded-lg bg-primary/10 dark:bg-primary/18 px-2 py-1.5"
                              : "flex-row items-center justify-between gap-1 rounded-lg hover:bg-accent px-2 py-1.5"
                          }
                        >
                          <View
                            onPress={() => props.onSelect(opt())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-2 flex-1 min-w-0 active:opacity-80"
                          >
                            <BrandIcon
                              brand={opt().iconBrand}
                              providerId={opt().providerId}
                              modelId={opt().model}
                              preferProvider={Boolean(opt().isDefault)}
                              size={15}
                            />
                            <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                              <Text
                                class={
                                  selected()
                                    ? "line-clamp-1 text-[12px] font-medium text-foreground"
                                    : "line-clamp-1 text-[12px] text-foreground"
                                }
                              >
                                {opt().label}
                              </Text>
                              <If when={Boolean(opt().isFree)}>
                                <View class="rounded bg-emerald-500/12 px-1 py-[1px]" style={{ flexShrink: 0 }}>
                                  <Text class="text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                                    FREE
                                  </Text>
                                </View>
                              </If>
                              <If when={Boolean(opt().note)}>
                                <Text class="line-clamp-1 text-[11px] text-muted-foreground flex-1 min-w-0">
                                  {opt().note}
                                </Text>
                              </If>
                            </View>
                          </View>

                          <View class="flex-row items-center gap-1" style={{ flexShrink: 0 }}>
                            <If when={!opt().isDefault}>
                              <View
                                onPress={() => toggleFavoriteModel(opt().id)}
                                role="button"
                                style={{ cursor: "pointer", width: 20, height: 20 }}
                                class="items-center justify-center rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] active:opacity-75"
                              >
                                <Ico
                                  icon={Star}
                                  size={11}
                                  class={
                                    fav()
                                      ? "text-amber-500"
                                      : "text-muted-foreground/35 hover:text-muted-foreground"
                                  }
                                />
                              </View>
                            </If>
                            <View
                              onPress={() => props.onSelect(opt())}
                              role="button"
                              style={{ cursor: "pointer", width: 14 }}
                              class="items-center justify-center"
                            >
                              <If when={selected()}>
                                <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                              </If>
                            </View>
                          </View>
                        </View>
                      );
                    })()}
                  >
                    <View class="px-2.5 pt-2 pb-0.5">
                      <Text class="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                        {entry().header}
                      </Text>
                    </View>
                  </If>
                )}
              </Each>
            </If>
          </Scroll>
        </View>
      </View>

      <If when={Boolean(props.footer)}>{props.footer?.()}</If>
    </View>
  );
}

// ── Magpie-Style Compact Effort Dropdown Pill ────────────────────────────────

export function MagpieEffortPicker(props: {
  levels: () => readonly string[];
  value: () => string;
  onChange: (next: string) => void;
  label?: string;
  above?: boolean;
  compact?: boolean;
  iconOnly?: boolean;
  testIDPrefix?: string;
}) {
  const anchor = popupAnchor();
  const open = signal(false);
  let lastEsc = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEsc) {
      lastEsc = t;
      open.set(false);
    }
  });

  const sortedLevels = computed(() => sortEffortLevels(props.levels()));
  const currentLabel = () => props.value().trim() || "default";

  return (
    <If when={sortedLevels().length > 0}>
      <View class="relative" style={{ flexShrink: 0 }}>
        <View
          ref={anchor.ref}
          testID={props.testIDPrefix ? `${props.testIDPrefix}-trigger` : undefined}
          onPress={() => open.update((v) => !v)}
          role="button"
          tooltip={
            props.iconOnly ? (
              <SipTooltip label={`推理强度：${currentLabel()}`} placement={props.above ? "top" : "bottom"} />
            ) : undefined
          }
          style={
            props.iconOnly
              ? { cursor: "pointer", width: 26, height: 26 }
              : { cursor: "pointer" }
          }
          class={
            props.iconOnly
              ? open()
                ? "items-center justify-center rounded-lg bg-accent"
                : "items-center justify-center rounded-lg hover:bg-accent active:opacity-75"
              : props.compact
                ? "flex-row items-center gap-1 rounded-lg border border-border/70 bg-card/70 hover:bg-accent px-2 py-1 active:opacity-75"
                : "flex-row items-center gap-1.5 rounded-lg border border-border bg-card hover:bg-accent px-2.5 py-1 active:opacity-75"
          }
        >
          <EffortBars effort={props.value} levels={sortedLevels} />
          <If when={!props.iconOnly}>
            <If when={!props.compact}>
              <Text class="text-[11px] text-muted-foreground">{props.label ?? "effort"}</Text>
            </If>
            <Text class="text-[11.5px] font-medium text-foreground">{currentLabel()}</Text>
            <Ico icon={ChevronDown} size={11} class="text-muted-foreground" />
          </If>
        </View>

        <If when={open()}>
          <Popup anchor={anchor} close={() => open.set(false)} above={props.above}>
            <View
              class="rounded-xl border border-border bg-card p-1.5 gap-0.5"
              style={{ width: 176 }}
            >
              <View
                testID={props.testIDPrefix ? `${props.testIDPrefix}-default` : undefined}
                onPress={() => {
                  props.onChange("");
                  open.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  !props.value()
                    ? "flex-row items-center justify-between gap-2 rounded-lg bg-primary/10 dark:bg-primary/18 px-2.5 py-1.5"
                    : "flex-row items-center justify-between gap-2 rounded-lg hover:bg-accent px-2.5 py-1.5 active:opacity-75"
                }
              >
                <View class="flex-row items-center gap-2">
                  <EffortBars effort={() => ""} levels={sortedLevels} />
                  <Text class="text-[12px] text-foreground">默认 (default)</Text>
                </View>
                <If when={!props.value()}>
                  <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                </If>
              </View>

              <Each of={sortedLevels()}>
                {(lvl) => {
                  const active = () => props.value() === lvl();
                  return (
                    <View
                      testID={props.testIDPrefix ? `${props.testIDPrefix}-${lvl()}` : undefined}
                      onPress={() => {
                        props.onChange(active() ? "" : lvl());
                        open.set(false);
                      }}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        active()
                          ? "flex-row items-center justify-between gap-2 rounded-lg bg-primary/10 dark:bg-primary/18 px-2.5 py-1.5"
                          : "flex-row items-center justify-between gap-2 rounded-lg hover:bg-accent px-2.5 py-1.5 active:opacity-75"
                      }
                    >
                      <View class="flex-row items-center gap-2">
                        <EffortBars effort={lvl} levels={sortedLevels} />
                        <Text class="text-[12px] font-mono text-foreground">{lvl()}</Text>
                      </View>
                      <If when={active()}>
                        <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Popup>
        </If>
      </View>
    </If>
  );
}
