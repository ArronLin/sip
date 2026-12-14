/**
 * [INPUT]: depends on colorScheme/signal/Text/View from "nsh", TextView/TextViewProps from "nsh/base", HighlightItem/BilingualDisplayMode/BilingualOrder/BilingualStyle from "../types", extractTranslatableBlocks from "../utils/bilingual", and applyHighlightsToDocument from "../utils/textHighlights"
 * [OUTPUT]: exports BilingualArticleBody component rendering publication-grade line-by-line/paragraph-by-paragraph bilingual blocks with 4 selectable styles (subtle/tint/paper/blur) and zero left vertical bars
 * [POS]: Replaces box-wall blockquote bilingual rendering inside ArticleReader while preserving TextView selection, lookup, links, and persistent colored highlights
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { colorScheme, effect, signal, Text, View } from "nsh";
import { TextView, type TextViewProps } from "nsh/base";
import type {
  BilingualDisplayMode,
  BilingualOrder,
  BilingualStyle,
  HighlightItem,
} from "../types";
import { extractTranslatableBlocks, type TranslatableBlock } from "../utils/bilingual";
import { applyHighlightsToDocument } from "../utils/textHighlights";

export interface BilingualArticleBodyProps {
  rawHtml: () => string;
  translations: () => Record<string, string>;
  mode: () => BilingualDisplayMode;
  order: () => BilingualOrder;
  style: () => BilingualStyle;
  busy: () => boolean;
  fontFamily: () => string;
  fontSize: () => number;
  lineHeight: () => number;
  highlights: () => HighlightItem[];
  textStyles: () => TextViewProps["styles"];
  contextMenu: () => TextViewProps["contextMenu"];
  onSelectionChange: TextViewProps["onSelectionChange"];
  onContextMenuSelect: TextViewProps["onContextMenuSelect"];
}

function buildSingleBlockDoc(rawHtml: string, highlights: HighlightItem[]) {
  const parsed = TextView.parseHtml(rawHtml);
  return highlights.length > 0 ? applyHighlightsToDocument(parsed, highlights) : parsed;
}

export function BilingualArticleBody(props: BilingualArticleBodyProps) {
  const revealedMap = signal<Record<number, boolean>>({});

  // Reset per-paragraph blur reveal state when switching articles
  effect(() => {
    const _src = props.rawHtml();
    revealedMap.set({});
  });

  const blocks = () => extractTranslatableBlocks(props.rawHtml()).blocks;

  const isZhFirst = () => props.order() === "zh-first";
  const zhFont = () => {
    const fam = props.fontFamily();
    return fam && fam !== "System" ? fam : "LXGW WenKai";
  };

  function toggleReveal(idx: number) {
    revealedMap.update((prev) => ({ ...prev, [idx]: !prev[idx] }));
  }

  function renderChineseBlock(blk: TranslatableBlock, zh: string, idx: number) {
    const style = props.style();
    const dark = colorScheme() === "dark";
    const baseSize = props.fontSize();
    const primaryZh = isZhFirst() || props.mode() === "zh";
    const zhFs = primaryZh ? baseSize : Math.max(13, Math.round(baseSize * 0.94));
    const zhLh = Math.round(zhFs * Math.min(1.88, Math.max(1.55, props.lineHeight() - 0.1)));

    if (style === "blur" && props.mode() === "bilingual" && !revealedMap()[idx]) {
      return (
        <View
          testID="bilingual-blur-reveal"
          onPress={() => toggleReveal(idx)}
          role="button"
          style={{ cursor: "pointer", alignSelf: "flex-start" }}
          class="rounded-lg bg-[#F3F0E9] dark:bg-[#1F1E1A] hover:bg-[#EAE5DC] dark:hover:bg-[#292723] px-3 py-1.5 active:opacity-75"
        >
          <Text class="text-[12px] text-[#7A756C] dark:text-[#9E998E]">
            点击显现中文对照
          </Text>
        </View>
      );
    }

    const inkColor = primaryZh
      ? dark ? "#EFECE6" : "#181715"
      : style === "tint"
        ? dark ? "#D4A87E" : "#7A5230"
        : dark ? "#A9A398" : "#5D5850";

    const innerText = (
      <Text
        class={style === "blur" ? "active:opacity-75" : ""}
        style={{
          fontFamily: zhFont(),
          fontSize: zhFs,
          lineHeight: zhLh,
          color: inkColor,
        }}
      >
        {zh}
      </Text>
    );

    if (style === "paper") {
      return (
        <View
          onPress={style === "paper" ? undefined : undefined}
          class="rounded-xl bg-[#F8F5EF] dark:bg-[#1B1A17] px-3.5 py-2.5"
        >
          {innerText}
        </View>
      );
    }

    if (style === "blur" && props.mode() === "bilingual") {
      return (
        <View
          onPress={() => toggleReveal(idx)}
          role="button"
          style={{ cursor: "pointer" }}
        >
          {innerText}
        </View>
      );
    }

    return innerText;
  }

  return (
    <View testID="bilingual-article-body" class="flex-col" style={{ gap: 18 }}>
      <Each of={blocks()}>
        {(blk, index) => {
          const i = typeof index === "function" ? index() : index;
          const zh = () => props.translations()[blk().plainText]?.trim() ?? "";
          const showOrig = () =>
            props.mode() !== "zh" || !blk().translatable || !zh();
          const showZh = () =>
            props.mode() !== "orig" && blk().translatable && Boolean(zh());
          const quietOrig = () =>
            props.mode() === "bilingual" && isZhFirst() && Boolean(zh());

          return (
            <View class="flex-col" style={{ gap: 5 }}>
              <If
                when={showZh() && isZhFirst()}
              >
                {renderChineseBlock(blk(), zh(), i)}
              </If>

              <If when={showOrig()}>
                <View style={quietOrig() ? { opacity: 0.72 } : undefined}>
                  <TextView
                    document={buildSingleBlockDoc(blk().rawHtml, props.highlights())}
                    selectable
                    links="open"
                    contextMenu={props.contextMenu()}
                    onSelectionChange={props.onSelectionChange}
                    onContextMenuSelect={props.onContextMenuSelect}
                    styles={props.textStyles()}
                    class="text-[#272522] dark:text-[#EAE6DD]"
                  />
                </View>
              </If>

              <If
                when={showZh() && !isZhFirst()}
              >
                {renderChineseBlock(blk(), zh(), i)}
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
