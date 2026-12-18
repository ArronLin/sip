/**
 * [INPUT]: depends on nsh primitives (Text, View), briefingAudio store, sipTts, appStore (openArticleFromCommand), SIP_BACKDROP/SIP_ACCENT, Icons, SipSpinner, and SipTooltip
 * [OUTPUT]: exports BriefingMiniPlayer persistent floating dock for continuous Daily Briefing audio playback across views with one-click jump to the currently spoken article
 * [POS]: Mounted globally in SipShell so Daily Briefing voice playback continues seamlessly when switching pages or reading articles
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import {
  briefingAudioSegments,
  currentBriefingSegment,
  isBriefingAudioActive,
  isBriefingAudioPlaying,
  nextBriefingSegment,
  prevBriefingSegment,
  stopBriefingAudio,
  togglePauseBriefingAudio,
} from "../store/briefingAudio";
import { openArticleFromCommand } from "../store/appStore";
import { sipTts } from "../utils/ttsController";
import { SIP_ACCENT, SIP_BACKDROP } from "../utils/tokens";
import {
  BookOpen,
  Headphones,
  Ico,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipTooltip } from "./SipTooltip";

export function BriefingMiniPlayer(props: { walking: () => boolean }) {
  const total = () => briefingAudioSegments().length;
  const idx = () => Math.max(0, Math.min(sipTts.index(), Math.max(0, total() - 1)));
  const loading = () => sipTts.state() === "loading";

  function jumpToCurrentArticle() {
    const seg = currentBriefingSegment();
    if (!seg?.articleId) return;
    sipTts.pause();
    void openArticleFromCommand(seg.articleId);
  }

  return (
    <If when={isBriefingAudioActive()}>
      <View
        testID="briefing-mini-player"
        macos={SIP_BACKDROP.popover}
        style={{
          bottom: props.walking() ? 94 : 18,
          left: "50%",
          transform: [{ translateX: -220 }],
          width: 440,
          maxWidth: "88%",
        }}
        class="absolute z-40 rounded-2xl border border-border bg-popover/95 shadow-2xl px-3 py-2 flex-row items-center gap-2.5"
      >
        <View class="w-7 h-7 rounded-xl items-center justify-center bg-sip-dot/12">
          <If when={loading()} else={<Ico icon={Headphones} size={14} class={SIP_ACCENT.text} />}>
            <SipSpinner size={13} />
          </If>
        </View>

        <View class="flex-1 min-w-0 gap-0.5">
          <View class="flex-row items-center gap-1.5">
            <Text class={`text-[10px] font-semibold ${SIP_ACCENT.text}`}>今日早报</Text>
            <Text class="text-[10px] font-mono text-muted-foreground">
              {idx() + 1}/{Math.max(1, total())}
            </Text>
          </View>
          <Text class="text-[12px] font-medium text-foreground line-clamp-1">
            {currentBriefingSegment()?.label || "正在播报今日细品…"}
          </Text>
        </View>

        <View class="flex-row items-center gap-1">
          <If when={Boolean(currentBriefingSegment()?.articleId)}>
            <View
              testID="briefing-mini-jump"
              onPress={jumpToCurrentArticle}
              role="button"
              accessibilityLabel="跳进当前播报原文"
              tooltip={<SipTooltip label="暂停早报并精读此文" placement="top" />}
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-1 rounded-lg bg-secondary px-2 py-1 hover:bg-muted active:opacity-75"
            >
              <Ico icon={BookOpen} size={11} class="text-foreground" />
              <Text class="text-[11px] font-medium text-foreground">读原文</Text>
            </View>
          </If>

          <View
            onPress={prevBriefingSegment}
            role="button"
            accessibilityLabel="上一条"
            tooltip={<SipTooltip label="上一条" placement="top" />}
            style={{ cursor: idx() > 0 ? "pointer" : "default", opacity: idx() > 0 ? 1 : 0.35 }}
            class="w-7 h-7 rounded-lg items-center justify-center hover:bg-accent active:opacity-75"
          >
            <Ico icon={SkipBack} size={13} class="text-foreground" />
          </View>

          <View
            testID="briefing-mini-toggle"
            onPress={togglePauseBriefingAudio}
            role="button"
            accessibilityLabel={isBriefingAudioPlaying() ? "暂停早报" : "继续播报"}
            tooltip={<SipTooltip label={isBriefingAudioPlaying() ? "暂停" : "继续"} placement="top" />}
            style={{ cursor: "pointer" }}
            class="w-7 h-7 rounded-lg bg-primary items-center justify-center hover:opacity-90 active:opacity-75"
          >
            <Ico
              icon={isBriefingAudioPlaying() ? Pause : Play}
              size={13}
              class="text-primary-foreground"
            />
          </View>

          <View
            onPress={nextBriefingSegment}
            role="button"
            accessibilityLabel="下一条"
            tooltip={<SipTooltip label="下一条" placement="top" />}
            style={{
              cursor: idx() + 1 < total() ? "pointer" : "default",
              opacity: idx() + 1 < total() ? 1 : 0.35,
            }}
            class="w-7 h-7 rounded-lg items-center justify-center hover:bg-accent active:opacity-75"
          >
            <Ico icon={SkipForward} size={13} class="text-foreground" />
          </View>

          <View
            testID="briefing-mini-close"
            onPress={stopBriefingAudio}
            role="button"
            accessibilityLabel="停止早报"
            tooltip={<SipTooltip label="停止早报" placement="top" />}
            style={{ cursor: "pointer" }}
            class="w-7 h-7 rounded-lg items-center justify-center hover:bg-accent active:opacity-75"
          >
            <Ico icon={X} size={13} class="text-muted-foreground" />
          </View>
        </View>
      </View>
    </If>
  );
}
