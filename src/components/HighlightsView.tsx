/**
 * [INPUT]: study 校准节目时间。SIP_ACCENT 提供品牌橙。depends on nsh primitives (Clipboard, openUrl), Input from "nsh/base", sipApi, appStore, fonts, Icons
 * [OUTPUT]: 金句页提供返回节目、原书、原文、导出和海报操作。 exports HighlightsView unified knowledge notebook for RSS article highlights and SubCast media quotes with one-click Poster Studio launch
 * [POS]: Dedicated Knowledge Studio view rendered when activeChannel.mode === "highlights"
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { Clipboard, computed, openUrl, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChannel,
  activeEpisodeDetail,
  episodes,
  selectedEpisodeId,
  openArticle,
  deleteHighlightById,
  highlights,
  highlightsLoading,
  loadHighlights,
  notify,
  openPosterForQuote,
  openSettingsPage,
  saveHighlight,
  sidebarVisible,
  sipSettings,
} from "../store/appStore";
import type { HighlightItem } from "../types";
import { playbackTime } from "../store/study";
import { resolveFontFamily } from "../utils/fonts";
import { openBookFromDeepLink } from "../store/bookStore";
import { parseHighlightColor, stripHighlightColorTag } from "../utils/textHighlights";
import { formatRelativeTime } from "../utils/format";
import {
  BookMarked,
  Copy,
  ExternalLink,
  FolderSync,
  Highlighter,
  Ico,
  ImageIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Quote,
  Search,
  Trash2,
} from "./Icons";
import { SipEmptyState } from "./SipEmptyState";

export function HighlightsView() {
  let request=0;
  async function openSource(h:HighlightItem){
    const ticket=++request,origin=activeChannel();
    const stillHere=()=>ticket===request&&activeChannel()===origin;
    if(openBookFromDeepLink(h.sourceUrl))return;
    if(h.sourceKind==="media"&&h.sourceId){
      try{
        const d=await sipApi.getEpisodeDetail(h.sourceId);
        if(!stillHere())return;
        let progress=h.timestampSec??d.episode.progress;
        try{
          const raw=JSON.parse(h.anchorJson||"{}").start;
          if(Number.isFinite(raw))progress=playbackTime(raw,d.study);
        }catch{ /* 旧版摘录只保存播放时间。 */ }
        const episode={...d.episode,progress};
        episodes.set([episode]);
        selectedEpisodeId.set(episode.id);
        activeEpisodeDetail.set({...d,episode});
        activeChannel.set({mode:"media",label:h.sourceAuthor||"音视频"});
        return;
      }catch{
        if(!stillHere())return;
        if(!h.sourceUrl){notify("找不到这期节目","error");return;}
      }
    }
    if(h.sourceKind==="obsidian"&&!h.sourceUrl&&h.sourceId){
      activeChannel.set({mode:"obsidian",label:h.sourceAuthor||"本地文件夹"});
      await openArticle(h.sourceId);
      return;
    }
    if(h.sourceUrl)void openUrl(h.sourceUrl);
  }
  const filterKind = signal<"all" | "article" | "media" | "book" | "obsidian" | "weread">("all");
  const query = signal("");
  const composeOpen = signal(false);
  const newQuote = signal("");
  const newZh = signal("");
  const newSource = signal("");
  const newNote = signal("");

  const activeFontFamily = computed(() => resolveFontFamily(sipSettings().fontFamily));

  const visibleHighlights = computed(() => {
    const k = filterKind();
    const q = query().trim().toLowerCase();
    return highlights().filter((h) => {
      if (k !== "all" && h.sourceKind !== k) return false;
      if (q) {
        const hay = `${h.quoteOrig} ${h.quoteZh} ${h.note} ${h.sourceTitle} ${h.sourceAuthor}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  async function handleAddManual() {
    if (!newQuote().trim() && !newZh().trim()) return;
    const created = await saveHighlight({
      sourceKind: "article",
      sourceId: "",
      sourceTitle: newSource().trim() || "随手摘录",
      sourceAuthor: "Sip · 细品",
      sourceUrl: "",
      quoteOrig: newQuote().trim(),
      quoteZh: newZh().trim(),
      note: newNote().trim(),
    });
    if (created) {
      newQuote.set("");
      newZh.set("");
      newSource.set("");
      newNote.set("");
      composeOpen.set(false);
    }
  }

  async function handleExportMarkdown() {
    try {
      const { markdown } = await sipApi.exportHighlightsMarkdown();
      await Clipboard.write({ text: markdown });
      notify("已复制全部金句笔记为 Markdown");
    } catch (e) {
      notify(`导出失败：${String(e)}`, "error");
    }
  }

  return (
    <View class="flex-1 bg-[#FFFFFF] dark:bg-[#171614] flex-col">
      {/* Header */}
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center justify-between px-5 border-b border-[#E7E5DF] dark:border-[#262420]"
        style={{ height: 46 }}
      >
        <View class="flex-row items-center gap-2.5">
          <View
            onPress={() => sidebarVisible.update((v) => !v)}
            role="button"
            class="p-1.5 rounded-md active:bg-[#EFECE5] dark:active:bg-[#24231F]"
          >
            <Ico
              icon={sidebarVisible() ? PanelLeftClose : PanelLeftOpen}
              size={15}
              class="text-[#6E6B65] dark:text-[#9C978E]"
            />
          </View>
          <Ico icon={Highlighter} size={16} class={SIP_ACCENT.icon} />
          <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            金句与海报 · 笔记库
          </Text>
          <Text class="text-[12px] text-[#8A867E]">({visibleHighlights().length})</Text>
        </View>

        <View class="flex-row items-center gap-2">
          <View
            onPress={() => openSettingsPage("weread")}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1.5 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] hover:bg-[#F5F3EE] dark:hover:bg-[#25231F] px-3 py-1.5 active:opacity-75"
          >
            <Ico icon={BookMarked} size={13} class="text-[#5C5952] dark:text-[#A8A39A]" />
            <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">微信读书</Text>
          </View>
          <View
            onPress={() => openSettingsPage("feeds")}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1.5 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] hover:bg-[#F5F3EE] dark:hover:bg-[#25231F] px-3 py-1.5 active:opacity-75"
          >
            <Ico icon={FolderSync} size={13} class={SIP_ACCENT.icon} />
            <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">导出到文件夹</Text>
          </View>
          <View
            onPress={() => void handleExportMarkdown()}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1.5 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] hover:bg-[#F5F3EE] dark:hover:bg-[#25231F] px-3 py-1.5 active:opacity-75"
          >
            <Ico icon={Copy} size={13} class="text-[#5C5952] dark:text-[#A8A39A]" />
            <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">导出 Markdown</Text>
          </View>
          <View
            onPress={() => composeOpen.update((v) => !v)}
            role="button"
            class="flex-row items-center gap-1.5 rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1.5"
          >
            <Ico icon={Plus} size={13} class="text-[#FFFFFF] dark:text-[#1C1B18]" />
            <Text class="text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]">
              新增摘录
            </Text>
          </View>
        </View>
      </View>

      {/* Filter & Search Bar */}
      <View class="flex-row items-center justify-between px-6 py-3 border-b border-[#E7E5DF]/70 dark:border-[#262420] bg-[#F7F6F3] dark:bg-[#141311] gap-3">
        <View class="flex-row items-center gap-1.5">
          <Each
            of={[
              { id: "all" as const, label: "全部摘录" },
              { id: "article" as const, label: "文章摘录" },
              { id: "obsidian" as const, label: "本地文件夹" },
              { id: "weread" as const, label: "微信读书" },
              { id: "media" as const, label: "音视频金句" },
              { id: "book" as const, label: "书籍划线" },
            ]}
          >
            {(f) => (
              <View
                onPress={() => filterKind.set(f().id)}
                role="button"
                class={
                  filterKind() === f().id
                    ? "rounded-md bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1"
                    : "rounded-md px-3 py-1 active:bg-[#EAE7DF] dark:active:bg-[#24231F]"
                }
              >
                <Text
                  class={
                    filterKind() === f().id
                      ? "text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]"
                      : "text-[12px] text-[#6E6B65] dark:text-[#9C978E]"
                  }
                >
                  {f().label}
                </Text>
              </View>
            )}
          </Each>
        </View>

        <View
          class="flex-row items-center gap-1.5 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] px-2.5 py-1"
          style={{ width: 260 }}
        >
          <Ico icon={Search} size={13} class="text-[#8A867E]" />
          <Input
            value={query()}
            placeholder="搜索金句、译文、笔记或出处…"
            onChange={(e) => query.set(e.value)}
            class="flex-1 text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]"
          />
        </View>
      </View>

      {/* Manual Quote Composer */}
      <If when={composeOpen()}>
        <View class="px-6 py-4 border-b border-[#E7E5DF] dark:border-[#262420] bg-[#F5F4F2]/50 dark:bg-[#1E1A16] gap-2.5">
          <View class="flex-row gap-2.5">
            <View class="flex-1 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#171614] px-3 py-2">
              <Input
                value={newQuote()}
                multiline
                placeholder="输入原文金句（中文或英文）…"
                onChange={(e) => newQuote.set(e.value)}
                style={{ height: 56 }}
                class="text-[13px] text-[#1C1B18] dark:text-[#F0EDE6]"
              />
            </View>
            <View class="flex-1 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#171614] px-3 py-2">
              <Input
                value={newZh()}
                multiline
                placeholder="中文对照译文（可选，用于双语海报）…"
                onChange={(e) => newZh.set(e.value)}
                style={{ height: 56 }}
                class="text-[13px] text-[#1C1B18] dark:text-[#F0EDE6]"
              />
            </View>
          </View>
          <View class="flex-row items-center gap-2.5">
            <View class="flex-1 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#171614] px-3 py-1.5">
              <Input
                value={newSource()}
                placeholder="出处标题（例如书名、文章或播客名）"
                onChange={(e) => newSource.set(e.value)}
                class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]"
              />
            </View>
            <View class="flex-1 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#171614] px-3 py-1.5">
              <Input
                value={newNote()}
                placeholder="你的思考批注…"
                onChange={(e) => newNote.set(e.value)}
                class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]"
              />
            </View>
            <View
              onPress={() => void handleAddManual()}
              role="button"
              class="rounded-lg bg-[#B74C09] px-4 py-1.5"
            >
              <Text class="text-[12px] font-medium text-white">保存金句</Text>
            </View>
          </View>
        </View>
      </If>

      {/* Highlights Gallery */}
      <Scroll class="flex-1" contentClass="px-8 py-6 items-center">
        <View class="w-full gap-4" style={{ maxWidth: 820 }}>
          <If
            when={visibleHighlights().length > 0}
            else={
              <SipEmptyState
                kind="quotes"
                title={highlightsLoading() ? "正在加载…" : "暂无金句摘录"}
                hint="阅读文章、电子书或听播客时划线即可保存"
              >
                <View
                  onPress={() => void loadHighlights()}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="rounded-lg border border-[#DCD8CE] dark:border-[#33312C] hover:bg-[#F4F3EF] dark:hover:bg-[#232220] active:opacity-75 px-3.5 py-1.5"
                >
                  <Text class="text-[12px] text-[#5C5952] dark:text-[#A8A39A]">刷新</Text>
                </View>
              </SipEmptyState>
            }
          >
            <Each of={visibleHighlights()}>
              {(h) => {
                const pal = () => parseHighlightColor(h().color, h().note || "");
                const cleanNote = () => stripHighlightColorTag(h().note || "");
                const kindLabel = () => {
                  switch (h().sourceKind) {
                    case "media":
                      return "音视频金句";
                    case "book":
                      return "书籍划线";
                    case "weread":
                      return "微信读书";
                    case "obsidian":
                      return "本地文件夹";
                    case "web_clip":
                      return "网页剪藏";
                    default:
                      return "文章摘录";
                  }
                };
                return (
                <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#2A2825] bg-white dark:bg-[#1B1A17] p-5 gap-3">
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-2 flex-1 overflow-hidden">
                      <View
                        class="w-2 h-2 rounded-full"
                        style={{ backgroundColor: pal().dot }}
                      />
                      <View class="rounded-full bg-[#F2EFE8] dark:bg-[#262420] px-2 py-0.5">
                        <Text class="text-[10px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                          {kindLabel()}
                        </Text>
                      </View>
                      <Text class="line-clamp-1 text-[12px] font-medium text-[#5C5952] dark:text-[#A8A39A] flex-1">
                        {h().sourceAuthor ? `${h().sourceAuthor} · ` : ""}
                        {h().sourceTitle}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-2">
                      <If when={h().timeLabel !== ""}>
                        <Text class="text-[11px] font-mono text-[#AF490C] dark:text-[#FFA45C]">
                          {h().timeLabel}
                        </Text>
                      </If>
                      <Text class="text-[11px] text-[#8A867E]">
                        {formatRelativeTime(h().createdAt)}
                      </Text>
                    </View>
                  </View>

                  <View class={`rounded-xl px-4 py-3 gap-1.5 ${pal().cardClass}`}>
                    <If when={h().quoteOrig !== ""}>
                      <Text
                        class="text-[16px] leading-[27px] text-[#181715] dark:text-[#F5F4F0]"
                        style={{ fontFamily: activeFontFamily() }}
                      >
                        {h().quoteOrig}
                      </Text>
                    </If>
                    <If when={h().quoteZh !== ""}>
                      <Text
                        class="text-[14px] leading-[24px] text-[#55524C] dark:text-[#B5B1AA]"
                        style={{ fontFamily: activeFontFamily() }}
                      >
                        {h().quoteZh}
                      </Text>
                    </If>
                  </View>

                  <If when={cleanNote() !== ""}>
                    <View class="rounded-lg bg-[#F7F6F3] dark:bg-[#141311] px-3 py-2">
                      <Text class="text-[12px] leading-[19px] text-[#5C5952] dark:text-[#A8A39A]">
                        思考：{cleanNote()}
                      </Text>
                    </View>
                  </If>

                  <View class="flex-row items-center justify-between pt-1">
                    <View class="flex-row items-center gap-2">
                      <View
                        onPress={() =>
                          openPosterForQuote({
                            quoteOrig: h().quoteOrig,
                            quoteZh: h().quoteZh,
                            showTitle: h().sourceAuthor || "Sip · 细品",
                            episodeTitle: h().sourceTitle,
                            timeLabel: h().timeLabel,
                            shareUrl: h().sourceUrl,
                          })
                        }
                        role="button"
                        class="flex-row items-center gap-1.5 rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1"
                      >
                        <Ico icon={ImageIcon} size={12} class="text-[#FFFFFF] dark:text-[#1C1B18]" />
                        <Text class="text-[11px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]">
                          生成金句海报
                        </Text>
                      </View>
                      <View
                        onPress={() => {
                          const cn = cleanNote();
                          const text = [h().quoteOrig, h().quoteZh, cn ? `—— ${cn}` : ""]
                            .filter(Boolean)
                            .join("\n");
                          void Clipboard.write({ text });
                          notify("已复制金句文本");
                        }}
                        role="button"
                        class="flex-row items-center gap-1 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] px-2.5 py-1"
                      >
                        <Ico icon={Copy} size={11} class="text-[#5C5952] dark:text-[#A8A39A]" />
                        <Text class="text-[11px] text-[#5C5952] dark:text-[#A8A39A]">复制</Text>
                      </View>
                      <If when={!!h().sourceUrl || (!!h().sourceId && ["media","obsidian"].includes(h().sourceKind))}>
                        <View testID={"quote-source-"+h().id}
                          onPress={()=>void openSource(h())}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] px-2.5 py-1 hover:bg-[#F3F1EC]"
                        >
                          <Ico icon={ExternalLink} size={11} class="text-[#5C5952] dark:text-[#A8A39A]" />
                          <Text class="text-[11px] text-[#5C5952] dark:text-[#A8A39A]">
                            {h().sourceKind==="media"&&h().sourceId?"回到节目":h().sourceUrl.startsWith("sip://book/")?"返回原书":"查看出处"}
                          </Text>
                        </View>
                      </If>
                    </View>
                    <View
                      onPress={() => void deleteHighlightById(h().id)}
                      role="button"
                      class="p-1.5 rounded-md opacity-60 active:opacity-100"
                    >
                      <Ico icon={Trash2} size={13} class="text-[#8A867E]" />
                    </View>
                  </View>
                </View>
                );
              }}
            </Each>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
