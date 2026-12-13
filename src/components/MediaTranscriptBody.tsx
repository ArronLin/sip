/**
 * [INPUT]: List 回收字幕行。study 共享查找、校准、跟读与循环。restoreTranscript 交换两版字幕。TranscriptionControls 提供换引擎重转和任务操作。recognition 读取模型、语言和可用引擎。SelectionTools 控制选段操作。WordCard 保存字幕原句、译文和起止时间。SIP_ACCENT 提供品牌橙。使用 Clipboard、signal、Text、View, appStore, types, utils/format, Icons, SipPixelFriend
 * [OUTPUT]: exports MediaTranscriptBody reusable synced bilingual transcript view with progressive-disclosure transcription & quote actions
 * [POS]: Shared transcript view mounted inside MediaCompanionPanel (side mode) or directly below player (below mode)
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { EngineDialog, TranscriptionProgress } from "./TranscriptionControls";
import { recognition } from "../store/transcription";
import { translateSelection, translateTool, posterTool } from "./SelectionTools";
import { LookupSentence,englishTerm, openWordCard, wordCardsEnabled } from "./WordCard";
import { SIP_ACCENT } from "../utils/tokens";
import { Clipboard, computed, List, signal, Text, View,effect,untracked,type ListRef } from "nsh";
import {Input} from "nsh/base";
import {finding,findTick,playbackTime,loopLine,shadowMode,matches,pane,editLine,missing} from "../store/study";
import {Search,ChevronUp,ChevronDown,X} from "./Icons";
import {
  activeTasks,
  mediaAiJob,
  restoreTranscript,
  companionPrefs,
  notify,
  openSettingsPage,
  openPosterForQuote,
  retranslateEpisodeLine,
  saveHighlight,
  sipSettings,
  startEpisodeTranscribe,
  translateActiveEpisode,
  unifiedSettings,
} from "../store/appStore";
import type { EpisodeDetail } from "../types";
import { resolveFontFamily } from "../utils/fonts";
import { formatClock } from "../utils/format";
import {
  Copy,
  Cpu,
  Feather,
  Highlighter,
  Ico,
  ImageIcon,
  Languages,
  RefreshCw,
} from "./Icons";
import { SipPixelFriend } from "./SipPixelFriend";
import { SipButton } from "./SipButton";

export interface MediaTranscriptBodyProps {
  detail: () => EpisodeDetail;
  activeSegmentIndex: () => number;
  autoFetchingSub: () => boolean;
  enginePickerOpen: () => boolean;
  setEnginePickerOpen: (v: boolean) => void;
  onSeek: (sec: number) => void;
  embedded?: boolean;
}

export function MediaTranscriptBody(props: MediaTranscriptBodyProps) {
  // 点操作按钮会先清空系统选区。保留明确可见的选段，直到用户切换或改用整句。
  const excerpt = signal<{episode:string;index:number;text:string}|null>(null);
  const selectedLineIdx = signal<number | null>(null);
  const current = computed(() => recognition(unifiedSettings()));
  const retranslatingIdx = signal<number | null>(null);
  const startingTranscribe = signal(false);
  const restoring = signal(false);
  const changing = () => Boolean(translateTask() || retranslatingIdx() !== null ||
    mediaAiJob()?.episodeId === props.detail().episode.id || startingTranscribe() || restoring());

  async function restore() {
    const {episode, previousTranscript} = props.detail();
    if (!previousTranscript || changing() || transcribeTask()) return;
    restoring.set(true);
    try {
      if (await restoreTranscript(episode.id, previousTranscript)) {
        selectedLineIdx.set(null);
        excerpt.set(null);
      }
    } finally { restoring.set(false); }
  }

  const activeFontFamily = computed(() => resolveFontFamily(companionPrefs().subtitleFont));
  const subMode = computed(() => sipSettings().subtitleMode || "bilingual");
  const zhFirst = computed(() => (sipSettings().subtitleOrder || "zh-first") === "zh-first");
  const subFontSize = computed(() => sipSettings().subtitleFontSize || 15);

  const translateTask = computed(() => {
    const id = props.detail().episode.id;
    return activeTasks().find((t) => t.id === `translate:${id}` && !t.done) ?? null;
  });

  const transcribeTask = computed(() => {
    const id = props.detail().episode.id;
    return activeTasks().find((t) => t.id === `transcribe:${id}` && !t.done) ?? null;
  });

  const hasZhTranslation = computed(() => {
    const zh = props.detail().zh;
    return Boolean(zh && zh.some((line) => Boolean(line && line.trim())));
  });

  const zhEngineLabel = computed(() => {
    const eng = props.detail().zhEngine;
    if (eng === "shared") return "SubCast 社区共享双语";
    if (eng === "llm") return "AI 语境精翻";
    if (eng === "google") return "免费极速翻译";
    if (eng === "youtube") return "YouTube 官方中字";
    if (hasZhTranslation()) return "中英双语字幕";
    return "暂无中文对照";
  });

  async function start(skipShared:boolean,choice?:string,languageOverride?:string) {
    if(startingTranscribe()||transcribeTask())return;
    const selected=recognition(unifiedSettings(),choice);
    const {engine,model}=selected;
    const language=languageOverride||selected.language;
    if(choice && selected.unavailable){openSettingsPage("asr");return;}
    if(engine==="local" && !selected.installed){ openSettingsPage("asr"); return; }
    startingTranscribe.set(true);
    try {
      await startEpisodeTranscribe(props.detail().episode.id,{engine,model,language},skipShared);
    } finally {startingTranscribe.set(false);}
  }

  let list:ListRef|undefined;
  const query=signal(""),hit=signal(0),follow=signal(true);
  const results=computed(()=>matches(props.detail().transcript?.segments??[],props.detail().zh,query()));
  const lacks=computed(()=>hasZhTranslation()?missing(props.detail()).length:0);
  const timeAt=(v:number)=>playbackTime(v,props.detail().study);
  const target=()=>finding()&&query().trim()?results()[hit()]:-1;
  function focusLine(i:number){
    if(i>=0 && i<(props.detail().transcript?.segments.length??0))list?.scrollToIndex({index:i,animated:false,viewPosition:0.38});
  }
  function step(dir:number){
    const count=results().length;
    if(count){hit.set((hit()+dir+count)%count);focusLine(results()[hit()]);}
  }
  effect(()=>{
    const tick=findTick();
    if(tick && finding())untracked(()=>{query.set("");hit.set(0);});
    if(!finding()){query.set("");hit.set(0);}
  });
  effect(()=>{
    const i=props.activeSegmentIndex(),j=target();
    if(j!==undefined&&j>=0)untracked(()=>focusLine(j));
    else if(!finding() && follow() && i>=0)focusLine(i);
  });
  let key="";
  effect(()=>{
    const d=props.detail(),next=d.episode.id+":"+d.study?.revision;
    if(next===key)return;
    key=next;query.set("");hit.set(0);selectedLineIdx.set(null);excerpt.set(null);loopLine.set(null);follow.set(true);
  });
  function renderSegments() {
    const det = props.detail;
    return (
      <List class="flex-1" testID="subtitle-list" contentClass="px-2 py-2 gap-1" ref={r=>{list=r;}}
        each={det().transcript?.segments??[]} estimatedItemSize={86} keyExtractor={(_,i)=>String(i)}
        onScrollDragStart={()=>follow.set(false)} onWheel={()=>follow.set(false)}>
          {(seg, idx) => {
            const zhLine = () => det().zh?.[idx()] ?? null;
            const isPlayingLine = () => props.activeSegmentIndex() === idx();
            const isFocused = () => selectedLineIdx() === idx();
            const term = () => {
              const saved = excerpt();
              return saved?.episode===det().episode.id && saved.index===idx() && seg().text.includes(saved.text)
                ? saved.text : "";
            };
            const quote = () => term() || seg().text;
            const paired = () => quote() === seg().text ? zhLine() : null;
            const source = () => ({
              sentence:seg().text, sentenceZh:zhLine()||undefined,
              episodeId:det().episode.id,episodeTitle:det().episode.title,
              showTitle:det().show?.title||det().episode.showTitle||"",
              start:seg().start,end:seg().end,
            });
            const lookup=()=>openWordCard(source(),englishTerm(term()));
            const timeStr = () => formatClock(timeAt(seg().start));
            return (
              <View
                class={
                  target()===idx() ? "rounded-xl bg-[#FFF1C7] dark:bg-[#494029] px-3 py-2 gap-2" : isPlayingLine()
                    ? "rounded-xl bg-[#FFF3E6] dark:bg-[#322315] px-3 py-2.5 border border-[#F7D5AF] dark:border-[#653916] gap-2"
                    : isFocused()
                      ? "rounded-xl bg-[#FAF9F7] dark:bg-[#1E1D1B] border border-[#ECEAE5] dark:border-[#2C2A27] px-3 py-2.5 gap-2"
                      : "rounded-xl border border-transparent px-3 py-2 hover:bg-[#FAF9F7] dark:hover:bg-[#1B1A18] gap-1"
                }
              >
                <View class="flex-row gap-2.5 items-start">
                  <View role="button" testID={`subtitle-line-${idx()}`} accessibilityLabel={"从 "+timeStr()+" 播放"}
                    class="py-1 hover:bg-black/[0.04] rounded" onPress={()=>{
                      excerpt.set(null);selectedLineIdx.set(idx());props.onSeek(timeAt(seg().start));
                    }}>
                  <Text
                    class="text-[11px] font-mono text-[#AF490C] dark:text-[#FFA45C] pt-1"
                    style={{ width: seg().start>=3600?56:40 }}
                  >
                    {timeStr()}
                  </Text>
                  </View>
                  <View class="flex-1 gap-1">
                    <If when={Boolean(seg().speaker)}>
                      <Text class="text-[11px] font-semibold text-[#8A867E]">
                        {seg().speaker}
                      </Text>
                    </If>

                    <If when={zhFirst() && subMode() !== "en" && Boolean(zhLine())}>
                      <Text
                        class="text-[#1C1B18] dark:text-[#F5F2EB]"
                        style={{
                          fontSize: subFontSize(),
                          lineHeight: Math.round(
                            subFontSize() * companionPrefs().subtitleLineHeight
                          ),
                          fontFamily: activeFontFamily(),
                        }}
                      >
                        {zhLine()}
                      </Text>
                    </If>

                    <If when={subMode() !== "zh" || !zhLine()}>
                      <If when={wordCardsEnabled() && /[A-Za-z]/.test(seg().text)}
                        else={<View selectable onPress={()=>selectedLineIdx.set(idx())} onSelectionChange={e=>{
                        if(e.dragging){follow.set(false);return;}
                        const text=e.text.trim();
                        if(text) {
                          excerpt.set({episode:det().episode.id,index:idx(),text});
                          selectedLineIdx.set(idx());
                        }
                      }}>
                      <Text
                        class={
                          zhFirst() && Boolean(zhLine())
                            ? "text-[#7A766E] dark:text-[#969087]"
                            : "text-[#1C1B18] dark:text-[#F5F2EB]"
                        }
                        style={{
                          fontSize:
                            zhFirst() && Boolean(zhLine())
                              ? Math.max(12, subFontSize() - 2)
                              : subFontSize(),
                          lineHeight: Math.round(
                            (zhFirst() && Boolean(zhLine())
                              ? Math.max(12, subFontSize() - 2)
                              : subFontSize()) * 1.55
                          ),
                        }}
                      >
                        {seg().text}
                      </Text>
                      </View>}>
                        <LookupSentence testID={"subtitle-words-"+idx()} text={seg().text} source={source()}
                          family={activeFontFamily()} fontSize={zhFirst()&&!!zhLine()?Math.max(12,subFontSize()-2):subFontSize()}
                          onSelecting={()=>follow.set(false)} onSelected={text=>{excerpt.set({episode:det().episode.id,index:idx(),text});selectedLineIdx.set(idx());}}/>
                      </If>
                    </If>

                    <If when={!zhFirst() && subMode() !== "en" && Boolean(zhLine())}>
                      <Text
                        class="text-[#66625B] dark:text-[#B5B0A6]"
                        style={{
                          fontSize: subFontSize(),
                          lineHeight: Math.round(
                            subFontSize() * companionPrefs().subtitleLineHeight
                          ),
                          fontFamily: activeFontFamily(),
                        }}
                      >
                        {zhLine()}
                      </Text>
                    </If>
                  </View>
                </View>

                <If when={isFocused() && !!term() && term()!==seg().text}>
                  <View class="flex-row items-center gap-2">
                    <Text class="flex-1 min-w-0 text-[11px] line-clamp-1 text-[#706B65] dark:text-[#BEB8AF]">选中「{term()}」</Text>
                    <View role="button" testID={`subtitle-whole-${idx()}`} style={{cursor:"pointer"}}
                      class="px-2 py-1 rounded-md hover:bg-black/[0.04]" onPress={()=>excerpt.set(null)}>
                      <Text class="text-[11px] text-[#AF490C] dark:text-[#FFA45C]">改用整句</Text>
                    </View>
                  </View>
                </If>
                <If when={isFocused()}>
                  <View class="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                    <SipButton size="xs" testID={"loop-"+idx()} label={()=>loopLine()===idx()?"取消循环":"单句循环"}
                      onPress={()=>{if(loopLine()===idx()){loopLine.set(null);return;}shadowMode.set(false);loopLine.set(idx());props.onSeek(timeAt(seg().start));}}/>
                    <SipButton size="xs" label="校订" testID={"edit-"+idx()} onPress={()=>{editLine.set(idx());pane.set("校订");}}/>
                    <SipButton size="xs" label="校准" onPress={()=>{editLine.set(idx());pane.set("校准");}}/>
                    <If when={wordCardsEnabled() && /[A-Za-z]/.test(quote())}>
                      <View role="button" testID={`subtitle-word-${idx()}`} onPress={lookup}
                        style={{cursor:"pointer"}} class="rounded-md bg-[#FFF3E6] dark:bg-[#392716] px-2 py-1">
                        <Text class="text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]">查词</Text>
                      </View>
                    </If>
                    <If when={translateTool.enabled()}>
                      <View role="button" testID={`subtitle-translate-${idx()}`}
                        onPress={()=>void translateSelection(quote(), paired())} style={{cursor:"pointer"}}
                        class="rounded-md bg-white dark:bg-[#171614] border border-[#E2DFD7] dark:border-[#2E2C28] px-2 py-0.5">
                        <Text class="text-[11px] text-[#4A4741] dark:text-[#C5C0B6]">翻译</Text>
                      </View>
                    </If>
                    <View
                      onPress={() =>
                        void saveHighlight({
                          sourceKind: "media",
                          sourceId: det().episode.id,
                          sourceTitle: det().episode.title,
                          sourceAuthor: det().show?.title || det().episode.showTitle || "播客",
                          sourceUrl:
                            det().episode.link ||
                            (det().episode.videoId
                              ? `https://www.youtube.com/watch?v=${det().episode.videoId}&t=${Math.floor(seg().start)}s`
                              : ""),
                          quoteOrig: quote(),
                          quoteZh: paired() ?? "",
                          timeLabel: timeStr(),
                          timestampSec: seg().start,
                        })
                      }
                      role="button"
                      class="flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] border border-[#E2DFD7] dark:border-[#2E2C28] px-2 py-0.5"
                    >
                      <Ico icon={Highlighter} size={11} class={SIP_ACCENT.icon} />
                      <Text class="text-[11px] text-[#4A4741] dark:text-[#C5C0B6]">摘录</Text>
                    </View>
                    <If when={posterTool.enabled()}>
                    <View testID={`subtitle-poster-${idx()}`}
                      onPress={() =>
                        openPosterForQuote({
                          showTitle: det().show?.title || det().episode.showTitle || "Sip · 细品",
                          episodeTitle: det().episode.title,
                          quoteOrig: quote(),
                          quoteZh: paired() ?? "",
                          timeLabel: timeStr(),
                          shareUrl:
                            det().episode.link ||
                            (det().episode.videoId
                              ? `https://www.youtube.com/watch?v=${det().episode.videoId}&t=${Math.floor(seg().start)}s`
                              : ""),
                        })
                      }
                      role="button"
                      class="flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] border border-[#E2DFD7] dark:border-[#2E2C28] px-2 py-0.5"
                    >
                      <Ico icon={ImageIcon} size={11} class="text-[#6E6B65]" />
                      <Text class="text-[11px] text-[#4A4741] dark:text-[#C5C0B6]">海报</Text>
                    </View>
                    </If>
                    <If when={translateTool.enabled() && !term() && !translateTask() && !transcribeTask()}>
                    <View
                      onPress={async () => {
                        if (retranslatingIdx() !== null) return;
                        retranslatingIdx.set(idx());
                        try {
                          await retranslateEpisodeLine(det().episode.id, idx());
                        } finally {
                          retranslatingIdx.set(null);
                        }
                      }}
                      role="button"
                      class="flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] border border-[#E6E4DF] dark:border-[#2E2C28] px-2 py-0.5 hover:bg-[#FAF9F7] active:opacity-75"
                    >
                      <Ico icon={RefreshCw} size={11} class={SIP_ACCENT.icon} />
                      <Text class="text-[11px] text-[#4B4843] dark:text-[#C5C2BC]">
                        {retranslatingIdx() === idx() ? "翻译中…" : zhLine()?"重译":"补译"}
                      </Text>
                    </View>
                    </If>
                    <View
                      onPress={() => {
                        const text = paired() ? `${paired()}\n${quote()}` : quote();
                        void Clipboard.write({ text });
                        notify("已复制字幕");
                      }}
                      role="button"
                      class="flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] border border-[#E6E4DF] dark:border-[#2E2C28] px-2 py-0.5 hover:bg-[#FAF9F7] active:opacity-75"
                    >
                      <Ico icon={Copy} size={11} class="text-[#75716B]" />
                      <Text class="text-[11px] text-[#4B4843] dark:text-[#C5C2BC]">复制</Text>
                    </View>
                  </View>
                </If>
              </View>
            );
          }}
      </List>
    );
  }

  return (
    <View class={"flex-1 flex-col overflow-hidden"}>
      <If when={props.enginePickerOpen() && !transcribeTask()}>
        <EngineDialog existing={!!props.detail().transcript} close={()=>props.setEnginePickerOpen(false)}
          start={(engine,language)=>void start(true,engine,language)}/>
      </If>
      <If
        when={props.detail().transcript && props.detail().transcript!.segments.length > 0}
        else={
          <View class={props.embedded ? "items-center justify-center py-10 px-6 gap-3.5" : "flex-1 items-center justify-center px-6 gap-4"}>
            <If when={!transcribeTask()}>
            <SipPixelFriend kind="transcript" compact />
            <Text class="text-[14px] font-medium text-[#1F1B17] dark:text-[#F5F2EB]">
              {props.autoFetchingSub() ? "正在自动查找官方与共享字幕…" : "这期节目还没有字幕"}
            </Text>
            <Text class="text-[12px] text-[#8A867E] text-center max-w-[300px]">
              {current().engine==="local"&&!current().installed?"下载本机模型，或配置云端识别服务":current().unavailable?"云端未配置，使用"+current().label:"优先使用共享字幕，找不到时使用"+current().label}
            </Text>
            <SipButton
              testID="start-transcription"
              label={current().engine==="local"&&!current().installed?"选择识别模型":"开始识别字幕"}
              loadingLabel="正在识别字幕…"
              icon={Cpu}
              size="md"
              variant="primary"
              loading={() => startingTranscribe() || Boolean(transcribeTask())}
              onPress={()=>start(false)}
            />
            <View
              onPress={() => props.setEnginePickerOpen(!props.enginePickerOpen())}
              role="button"
              class="px-2 py-1"
            >
              <Text class="text-[12px] text-[#AF490C] dark:text-[#FFA45C]">
                切换识别引擎
              </Text>
            </View>
            </If>
            <If when={transcribeTask()}>{task=><View class="w-full" style={{maxWidth:460}}><TranscriptionProgress task={task}/></View>}</If>
          </View>
        }
      >
        <View class={"flex-1 flex-col overflow-hidden"}>
          <If when={transcribeTask()}>{task=><TranscriptionProgress task={task}/>}</If>
          <If when={!transcribeTask()}>
            <View class="flex-row flex-wrap items-center justify-between px-2 py-1">
              <Text class="text-[11.5px] text-[#77716B] dark:text-[#ABA69F]">字幕 · {props.detail().transcript?.segments.length} 句</Text>
              <View class="flex-row items-center gap-1">
                <If when={props.detail().previousTranscript}>
                  <SipButton testID="asr-restore" size="xs" variant="ghost" label="恢复上一版"
                    disabled={changing} loading={restoring} onPress={restore}/>
                </If>
                <SipButton testID="asr-redo" size="xs" icon={RefreshCw} label="重新识别" loading={startingTranscribe}
                  disabled={changing} onPress={()=>props.setEnginePickerOpen(true)}/>
              </View>
            </View>
          </If>
          {/* SubCast Streaming Translation Progress Bar + Engine Upgrade Bar */}
          <If when={translateTask()}>
            {(task) => (
              <View class="px-4 py-2 border-b border-[#EFECE7] dark:border-[#24221E] bg-[#FFF3E6]/70 dark:bg-[#241614] gap-1.5">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-[11.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                    {`正在流式翻译：${task().message}`}
                  </Text>
                  <Text class="text-[11px] font-mono text-[#AF490C] dark:text-[#FFA45C]">
                    {`${Math.round(task().progress * 100)}%`}
                  </Text>
                </View>
                <View class="h-1 rounded-full bg-[#F7D5AF] dark:bg-[#593417] overflow-hidden">
                  <View
                    class="h-full rounded-full bg-[#E96F1A] dark:bg-[#FFA45C]"
                    style={{ width: `${Math.max(6, Math.round(task().progress * 100))}%` }}
                  />
                </View>
              </View>
            )}
          </If>

          <If when={!translateTask() && !transcribeTask()}>
            <View class="flex-row flex-wrap items-center justify-between px-2 py-1 border-b border-[#EFECE7] dark:border-[#24221E] bg-[#FAF9F7] dark:bg-[#151412] gap-2">
              <Text class="text-[11.5px] font-medium text-[#75716B] dark:text-[#96928B] line-clamp-1">
                {zhEngineLabel()}
              </Text>
              <View class="flex-row items-center gap-1.5">
                <If
                  when={hasZhTranslation()}
                  else={
                    <>
                      <View
                        onPress={() =>
                          void translateActiveEpisode(props.detail().episode.id, "google", false)
                        }
                        role="button"
                        class="flex-row items-center gap-1 rounded-md border border-[#E6E4DF] dark:border-[#32302C] bg-white dark:bg-[#1E1D1B] hover:bg-[#F4F3F0] px-2 py-1 active:opacity-75"
                      >
                        <Ico icon={Languages} size={11} class="text-[#55524C] dark:text-[#C5C2BC]" />
                        <Text class="text-[11px] text-[#3F3D39] dark:text-[#D5D2CC]">
                          免费极速
                        </Text>
                      </View>
                      <View
                        onPress={() =>
                          void translateActiveEpisode(
                            props.detail().episode.id,
                            "llm",
                            false,
                            "fast"
                          )
                        }
                        role="button"
                        class="flex-row items-center gap-1 rounded-md bg-[#181715] dark:bg-[#F5F4F0] hover:bg-[#2E2C29] px-2.5 py-1 active:opacity-80"
                      >
                        <Ico icon={Feather} size={11} class="text-white dark:text-[#181715]" />
                        <Text class="text-[11px] font-medium text-white dark:text-[#181715]">
                          AI 语境精翻
                        </Text>
                      </View>
                    </>
                  }
                >
                  <If when={props.detail().zhEngine !== "llm"}>
                    <View
                      onPress={() =>
                        void translateActiveEpisode(
                          props.detail().episode.id,
                          "llm",
                          true,
                          "best"
                        )
                      }
                      role="button"
                      class="flex-row items-center gap-1 rounded-md bg-[#181715] dark:bg-[#F5F4F0] hover:bg-[#2E2C29] px-2.5 py-1 active:opacity-80"
                    >
                      <Ico icon={Feather} size={11} class="text-white dark:text-[#181715]" />
                      <Text class="text-[11px] font-medium text-white dark:text-[#181715]">
                        升级 AI 精翻润色
                      </Text>
                    </View>
                  </If>
                  <View
                    onPress={() =>
                      void translateActiveEpisode(props.detail().episode.id, "auto", true, "best")
                    }
                    role="button"
                    class="flex-row items-center gap-1 rounded-md border border-[#E6E4DF] dark:border-[#32302C] bg-white dark:bg-[#1E1D1B] hover:bg-[#F4F3F0] px-2 py-1 active:opacity-75"
                  >
                    <Ico icon={RefreshCw} size={10} class="text-[#75716B]" />
                    <Text class="text-[11px] text-[#55524C] dark:text-[#B8B4AD]">重译</Text>
                  </View>
                </If>
              </View>
            </View>
          </If>

          <If when={finding()} else={
            <View class="flex-row items-center flex-wrap px-2 py-1">
              <SipButton size="xs" label="查找" icon={Search} variant="ghost" testID="sub-find" onPress={()=>finding.set(true)}/>
              <SipButton size="xs" label="章节" variant="ghost" testID="sub-chapters" onPress={()=>{editLine.set(null);pane.set("章节");}}/>
              <SipButton size="xs" label={()=>shadowMode()?"结束跟读":"跟读"} variant={()=>shadowMode()?"accent":"ghost"} testID="sub-shadow" onPress={()=>{
                loopLine.set(null);shadowMode.set(!shadowMode());if(shadowMode())notify("每句结束后暂停，按空格继续");
              }}/>
              <SipButton size="xs" label="导出" variant="ghost" testID="sub-export" onPress={()=>{editLine.set(null);pane.set("导出");}}/>
              <SipButton size="xs" label={()=>lacks()?"补译 "+lacks():"更多"} variant="ghost" testID="sub-more" onPress={()=>{editLine.set(null);pane.set("字幕");}}/>
            </View>}>
            <View class="flex-row items-center px-2 py-1 gap-1">
              <Input autoFocus testID="sub-query" value={query()} placeholder="搜索原文和译文" onChange={e=>{hit.set(0);query.set(e.value);}}
                onSubmit={()=>step(1)} class="flex-1 rounded-md px-2 py-1 text-[12px] bg-[#F5F3EF] dark:bg-[#343231] dark:text-white"/>
              <Text class="text-[11px] text-[#80796E]">{results().length?hit()+1:0}/{results().length}</Text>
              <SipButton size="xs" label="" icon={ChevronUp} variant="ghost" onPress={()=>step(-1)}/>
              <SipButton size="xs" label="" icon={ChevronDown} testID="sub-next" variant="ghost" onPress={()=>step(1)}/>
              <SipButton size="xs" label="" icon={X} testID="sub-close" variant="ghost" onPress={()=>finding.set(false)}/>
            </View>
          </If>
          <If when={!follow()&&!finding() || loopLine()!==null}>
            <View class="flex-row justify-center gap-2">
              <If when={!follow()&&!finding()}><SipButton size="xs" label="回到当前句" testID="sub-follow" onPress={()=>{follow.set(true);focusLine(props.activeSegmentIndex());}}/></If>
              <If when={loopLine()!==null}><SipButton size="xs" label="结束循环" onPress={()=>loopLine.set(null)}/></If>
            </View>
          </If>
          {renderSegments()}
        </View>
      </If>
    </View>
  );
}
