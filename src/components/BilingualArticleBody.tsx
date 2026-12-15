/**
 * [INPUT]: depends on colorScheme/computed/signal/Text/View from "nsh", TextView/TextViewProps from "nsh/base", HighlightItem/BilingualDisplayMode/BilingualOrder/BilingualStyle from "../types", extractTranslatableBlocks from "../utils/bilingual", applyHighlightsToDocument from "../utils/textHighlights", and prepareDocumentImages/openDocumentImageLightbox from "../utils/articleImages"
 * [OUTPUT]: exports BilingualArticleBody component rendering publication-grade line-by-line/paragraph-by-paragraph bilingual blocks with 4 selectable styles (subtle/tint/paper/blur), zero left vertical bars, and unified document-wide image Lightbox support
 * [POS]: Replaces box-wall blockquote bilingual rendering inside ArticleReader while preserving TextView selection, lookup, links, inline image Lightbox zoom, and persistent colored highlights
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { colorScheme, computed, effect, signal, Text, View } from "nsh";
import { TextView, type TextViewProps } from "nsh/base";
import type {
  BilingualDisplayMode,
  BilingualOrder,
  BilingualStyle,
  HighlightItem,
} from "../types";
import {
  type ArticleImageItem,
  openDocumentImageLightbox,
  prepareDocumentImages,
} from "../utils/articleImages";
import { extractTranslatableBlocks, type TranslatableBlock } from "../utils/bilingual";
import { applyHighlightsToDocument } from "../utils/textHighlights";
import { activeThemePalette } from "../utils/tokens";

export interface BilingualArticleBodyProps {
  rawHtml: () => string;
  baseUrl?: () => string | null;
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

export function BilingualArticleBody(props: BilingualArticleBodyProps) {
  const revealedMap = signal<Record<number, boolean>>({});

  // Reset per-paragraph blur reveal state when switching articles
  effect(() => {
    const _src = props.rawHtml();
    revealedMap.set({});
  });

  const preparedState = computed(() => {
    const rawBlocks = extractTranslatableBlocks(props.rawHtml()).blocks;
    const base = props.baseUrl?.() ?? null;
    const allImages: ArticleImageItem[] = [];
    const seen = new Set<string>();
    const items = rawBlocks.map((blk) => {
      const parsed = TextView.parseHtml(blk.rawHtml);
      const prepared = prepareDocumentImages(parsed, { baseUrl: base });
      for (const img of prepared.images) {
        if (!seen.has(img.src)) {
          seen.add(img.src);
          allImages.push(img);
        }
      }
      return { blk, preparedDoc: prepared.doc };
    });
    return { items, allImages };
  });

  const blockItems = () => preparedState().items;
  const allImages = () => preparedState().allImages;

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
          class="rounded-lg bg-secondary hover:bg-accent px-3 py-1.5 active:opacity-75"
        >
          <Text class="text-[12px] text-muted-foreground">
            点击显现中文对照
          </Text>
        </View>
      );
    }

    const pal = activeThemePalette(colorScheme());
    const inkColor = primaryZh
      ? pal.ink
      : style === "tint"
        ? pal.accentText
        : pal.muted;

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
        <View class="rounded-xl bg-secondary px-3.5 py-2.5">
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
      <Each of={blockItems()}>
        {(item, index) => {
          const i = typeof index === "function" ? index() : index;
          const blk = () => item().blk;
          const zh = () => props.translations()[blk().plainText]?.trim() ?? "";
          const showOrig = () =>
            props.mode() !== "zh" || !blk().translatable || !zh();
          const showZh = () =>
            props.mode() !== "orig" && blk().translatable && Boolean(zh());
          const quietOrig = () =>
            props.mode() === "bilingual" && isZhFirst() && Boolean(zh());
          const blockDoc = () => {
            const hl = props.highlights();
            const doc = item().preparedDoc;
            return hl.length > 0 ? applyHighlightsToDocument(doc, hl) : doc;
          };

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
                    document={blockDoc()}
                    selectable
                    links="open"
                    contextMenu={props.contextMenu()}
                    onSelectionChange={props.onSelectionChange}
                    onContextMenuSelect={props.onContextMenuSelect}
                    onImagePress={({ image }) =>
                      openDocumentImageLightbox(allImages(), image.src, props.baseUrl?.())
                    }
                    styles={props.textStyles()}
                    class="text-foreground"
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
