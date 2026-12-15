/**
 * [INPUT]: 精读 Markdown、当前单集和朗读设置。复用共享 sipTts 控制器、ttsText 清洗分句与指纹续播、以及 TtsTransportBar 零抖动控制条。
 * [OUTPUT]: DeepReader 逐句朗读、按句拖动跳句、暂停态安全跳转、变速、可搜索音色与最近使用、跟随开关。readSentences 提取可朗读文本，resumeLine 恢复持久化进度。
 * [POS]: 仅在精读面板朗读时挂载。切换节目或回到原声时安全停止当前朗读并持久化进度。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, List, type ListRef, Text, View } from "nsh";
import { companionPrefs } from "../store/appStore";
import { resolveFontFamily } from "../utils/fonts";
import { SIP_ACCENT } from "../utils/tokens";
import { resolveActiveTtsProfile } from "../utils/ttsCatalog";
import { sipTts } from "../utils/ttsController";
import {
  chunkingForEngine,
  cleanMarkdownForSpeech,
  getSavedTtsIndex,
  speechFingerprint,
  splitSpeechSentences,
} from "../utils/ttsText";
import { TtsTransportBar } from "./TtsTransportBar";
import { wordCardVisible } from "./WordCard";

export function readSentences(markdown: string): string[] {
  const cleaned = cleanMarkdownForSpeech(markdown);
  const { maxLength, clauses } = chunkingForEngine(resolveActiveTtsProfile().engine);
  return splitSpeechSentences(cleaned, { maxLength, clauses });
}

export function resumeLine(id: string, lines: string[]): number {
  if (!lines.length) return 0;
  const fp = speechFingerprint(lines.join("\n"));
  return getSavedTtsIndex(`deep:${id}`, fp, lines.length);
}

export function DeepReader(p: { id: string; lines: string[]; close: () => void }) {
  const ownerId = `deep:${p.id}`;
  const lines = p.lines;
  const fp = speechFingerprint(lines.join("\n"));
  const startIndex = resumeLine(p.id, lines);
  let list: ListRef | undefined;

  function scrollToSentence(idx: number) {
    list?.scrollToIndex({ index: idx, viewPosition: 0.35, animated: true });
  }

  function startSession(idx: number) {
    sipTts.start({
      ownerId,
      items: lines.map((text) => ({ text })),
      index: idx,
      progressKey: ownerId,
      fingerprint: fp,
      callbacks: {
        onSegment: (_, i) => {
          if (sipTts.follow()) scrollToSentence(i);
        },
      },
    });
  }

  const timer = setTimeout(() => startSession(startIndex), 0);
  cleanup(() => {
    clearTimeout(timer);
    sipTts.stop(ownerId);
  });

  effect(() => {
    if (wordCardVisible() && sipTts.isOwner(ownerId)) {
      sipTts.pause();
    }
  });

  const activeIndex = () => (sipTts.isOwner(ownerId) ? sipTts.index() : startIndex);

  return (
    <View class="flex-1" testID="read-panel">
      <TtsTransportBar
        compact
        onClose={() => {
          sipTts.stop(ownerId);
          p.close();
        }}
        onLocate={() => scrollToSentence(activeIndex())}
        onRestart={() => sipTts.playIndex(0)}
        statusHint="点任意一句开始朗读"
      />
      <List
        ref={(r: ListRef) => {
          list = r;
        }}
        class="flex-1"
        each={lines}
        estimatedItemSize={78}
        keyExtractor={(_, i) => String(i)}
        initialScrollIndex={startIndex}
      >
        {(line, i) => (
          <View
            testID={"read-line-" + i()}
            style={{ cursor: "pointer" }}
            class="px-4 py-0.5"
            role="button"
            onPress={() => {
              if (sipTts.isOwner(ownerId)) {
                sipTts.playIndex(i());
              } else {
                startSession(i());
              }
            }}
          >
            <View
              class={
                activeIndex() === i()
                  ? "rounded-lg px-3 py-2 bg-sip-dot/12"
                  : "rounded-lg px-3 py-2 hover:bg-accent active:opacity-80"
              }
            >
              <Text
                class={activeIndex() === i() ? `${SIP_ACCENT.text} font-medium` : "text-foreground"}
                style={{
                  fontSize: companionPrefs().readFontSize,
                  fontFamily: resolveFontFamily(companionPrefs().readFont),
                  lineHeight: Math.round(
                    companionPrefs().readFontSize * companionPrefs().readLineHeight
                  ),
                }}
              >
                {line()}
              </Text>
            </View>
          </View>
        )}
      </List>
    </View>
  );
}
