/**
 * [INPUT]: 字体注册表、宿主传入的排版值、双语排印偏好和更新函数。
 * [OUTPUT]: ReadingType 提供五种字体、六项基础排版控制以及可选的「双语排印」（顺序与 4 套译文样式）。
 * [POS]: 文章与书摘共用 Popup 内的排版面板。各自负责保存和恢复设置。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import { FONT_OPTIONS } from "../utils/fonts";
import type { BilingualOrder, BilingualStyle, SipSettings } from "../types";
import type { CompanionTypographyPrefs } from "../store/appStore";

type TypePrefs = Pick<SipSettings, "fontFamily" | "fontSize" | "lineHeight" | "maxWidth">;
type SpacingPrefs = Pick<CompanionTypographyPrefs, "articlePaper" | "articleParaSpacing" | "articleLetterSpacing">;
export type BilingualPrefs = { bilingualOrder?: BilingualOrder; bilingualStyle?: BilingualStyle };
export type ReadingPrefs = TypePrefs & SpacingPrefs;
export function ReadingType(p: {
  title: string;
  hint: string;
  type: () => TypePrefs;
  spacing: () => SpacingPrefs;
  onType: (v: Partial<TypePrefs>) => void;
  onSpacing: (v: Partial<SpacingPrefs>) => void;
  bilingual?: () => BilingualPrefs;
  onBilingual?: (v: Partial<BilingualPrefs>) => void;
  reset: () => void;
}) {
  return (
    <View
      class="rounded-2xl border border-black/[0.08] dark:border-white/[0.10] bg-white dark:bg-[#1C1B18] p-4 gap-3.5 shadow-lg"
      style={{ width: 296 }}
    >
      <View class="flex-row items-center justify-between pb-1 border-b border-[#F0EEEA] dark:border-[#262420]">
        <View class="flex-row items-center gap-1.5">
          <Text class="text-[12px] font-semibold text-[#181715] dark:text-[#F5F4F0]">{p.title}</Text>
          <Text class="text-[10px] text-[#8E8A84]">{p.hint}</Text>
        </View>
        <View
          onPress={() => void p.reset()}
          role="button"
          style={{ cursor: "pointer" }}
          class="rounded-md px-1.5 py-0.5 hover:bg-[#F2F1ED] dark:hover:bg-[#252420] active:opacity-75"
        >
          <Text class="text-[10.5px] text-[#AF490C] dark:text-[#FFA45C]">恢复默认</Text>
        </View>
      </View>
      <View class="gap-1.5">
        <Text class="text-[11px] font-medium text-[#8A867E]">阅读字体</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={FONT_OPTIONS}>
            {(f) => (
              <View
                onPress={() => void p.onType({ fontFamily: f().id })}
                role="button"
                class={
                  p.type().fontFamily === f().id
                    ? "rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-2.5 py-1"
                    : "rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] px-2.5 py-1"
                }
              >
                <Text
                  class={
                    p.type().fontFamily === f().id
                      ? "text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]"
                      : "text-[12px] text-[#4A4741] dark:text-[#B5B0A6]"
                  }
                >
                  {f().label}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </View>

      <View class="flex-row items-center justify-between">
        <Text class="text-[11px] font-medium text-[#8A867E]">字号</Text>
        <View class="flex-row items-center gap-2">
          <View
            onPress={() => void p.onType({ fontSize: Math.max(14, p.type().fontSize - 1) })}
            role="button"
            class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] px-2.5 py-0.5"
          >
            <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A-</Text>
          </View>
          <Text class="text-[12px] font-mono text-[#1C1B18] dark:text-[#F0EDE6]">{p.type().fontSize}px</Text>
          <View
            onPress={() => void p.onType({ fontSize: Math.min(26, p.type().fontSize + 1) })}
            role="button"
            class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] px-2.5 py-0.5"
          >
            <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A+</Text>
          </View>
        </View>
      </View>

      <View class="flex-row items-center justify-between">
        <Text class="text-[11px] font-medium text-[#8A867E]">行距</Text>
        <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
          <Each
            of={[
              { v: 1.65, label: "紧凑" },
              { v: 1.85, label: "舒适" },
              { v: 2.1, label: "宽松" },
            ]}
          >
            {(lh) => (
              <View
                onPress={() => void p.onType({ lineHeight: lh().v })}
                role="button"
                class={
                  Math.abs(p.type().lineHeight - lh().v) < 0.05
                    ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                    : "rounded-md px-2.5 py-0.5"
                }
              >
                <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{lh().label}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>

      <View class="flex-row items-center justify-between">
        <Text class="text-[11px] font-medium text-[#8A867E]">段距</Text>
        <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
          <Each
            of={[
              { v: 0.65, label: "紧凑" },
              { v: 1.0, label: "适中" },
              { v: 1.45, label: "宽裕" },
            ]}
          >
            {(opt) => (
              <View
                onPress={() => void p.onSpacing({ articleParaSpacing: opt().v })}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  Math.abs(p.spacing().articleParaSpacing - opt().v) < 0.1
                    ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                    : "rounded-md px-2.5 py-0.5"
                }
              >
                <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{opt().label}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>

      <View class="flex-row items-center justify-between">
        <Text class="text-[11px] font-medium text-[#8A867E]">字距</Text>
        <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
          <Each
            of={[
              { v: 0, label: "标准" },
              { v: 0.4, label: "微松" },
              { v: 0.9, label: "舒展" },
            ]}
          >
            {(opt) => (
              <View
                onPress={() => void p.onSpacing({ articleLetterSpacing: opt().v })}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  Math.abs(p.spacing().articleLetterSpacing - opt().v) < 0.15
                    ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                    : "rounded-md px-2.5 py-0.5"
                }
              >
                <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{opt().label}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>

      <View class="flex-row items-center justify-between">
        <Text class="text-[11px] font-medium text-[#8A867E]">纸面</Text>
        <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
          <Each
            of={[
              { id: "default" as const, label: "纯白" },
              { id: "paper" as const, label: "暖纸" },
              { id: "mist" as const, label: "浅灰" },
            ]}
          >
            {(opt) => (
              <View
                onPress={() => void p.onSpacing({ articlePaper: opt().id })}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  p.spacing().articlePaper === opt().id
                    ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                    : "rounded-md px-2.5 py-0.5"
                }
              >
                <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{opt().label}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>

      <View class="flex-row items-center justify-between">
        <Text class="text-[11px] font-medium text-[#8A867E]">版心宽度</Text>
        <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
          <Each
            of={[
              { w: 620, label: "窄" },
              { w: 740, label: "标准" },
              { w: 860, label: "宽" },
            ]}
          >
            {(opt) => (
              <View
                onPress={() => void p.onType({ maxWidth: opt().w })}
                role="button"
                class={
                  p.type().maxWidth === opt().w
                    ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                    : "rounded-md px-2.5 py-0.5"
                }
              >
                <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{opt().label}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>

      <If when={Boolean(p.bilingual && p.onBilingual)}>
        <View class="pt-2.5 mt-0.5 border-t border-[#F0EEEA] dark:border-[#262420] gap-2.5">
          <View class="flex-row items-center justify-between">
            <Text class="text-[11px] font-medium text-[#8A867E]">双语顺序</Text>
            <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
              <Each
                of={[
                  { id: "orig-first" as BilingualOrder, label: "原文在上" },
                  { id: "zh-first" as BilingualOrder, label: "中文在上" },
                ]}
              >
                {(opt) => {
                  const active = () => (p.bilingual!().bilingualOrder ?? "orig-first") === opt().id;
                  return (
                    <View
                      testID={`aa-bilingual-order-${opt().id}`}
                      onPress={() => void p.onBilingual!({ bilingualOrder: opt().id })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        active()
                          ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                          : "rounded-md px-2.5 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{opt().label}</Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>

          <View class="flex-row items-center justify-between">
            <Text class="text-[11px] font-medium text-[#8A867E]">译文样式</Text>
            <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
              <Each
                of={[
                  { id: "subtle" as BilingualStyle, label: "纯排" },
                  { id: "tint" as BilingualStyle, label: "批注" },
                  { id: "paper" as BilingualStyle, label: "微底" },
                  { id: "blur" as BilingualStyle, label: "遮罩" },
                ]}
              >
                {(opt) => {
                  const active = () => (p.bilingual!().bilingualStyle ?? "subtle") === opt().id;
                  return (
                    <View
                      testID={`aa-bilingual-style-${opt().id}`}
                      onPress={() => void p.onBilingual!({ bilingualStyle: opt().id })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        active()
                          ? "rounded-md bg-white dark:bg-[#171614] px-2 py-0.5"
                          : "rounded-md px-2 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{opt().label}</Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
