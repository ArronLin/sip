/**
 * [INPUT]: 文章、书籍、字幕和漫步选词。selection 控制可用性。sipApi 共用 SubCast 的词典与生词本。
 * [OUTPUT]: 选词时保留原句和可选词范围。LookupSentence 复用原文排版并反馈拖选。PronounceButton 朗读英文或回放节目原声。点遮罩关闭词卡。 LookupSentence 提供逐词点查。WordCard、openWordCard、closeWordCard 与选词偏好。
 * [POS]: SipShell 挂载一个词卡。按用户请求查询，确认收藏时才写入。书籍支持直送 Anki。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { type Bounds, AudioPlayer, cleanup, colorScheme, computed, Scroll, signal, Text, View } from "nsh";
import { Dialog, Input, TextView, type TextViewInline } from "nsh/base";
import { sipApi } from "../api/client";
import { notify, vocabBook } from "../store/appStore";
import type { VocabLookupResult, VocabWord } from "../types";
import { formatDuration } from "../utils/format";
import { SIP_ACCENT } from "../utils/tokens";
import { Volume2, Square } from "./Icons";
import { SipButton } from "./SipButton";
import { lookupTool } from "../store/selection";

type Source = Pick<VocabWord,"sentence"|"episodeId"|"episodeTitle"|"start"|"end"> & {
  choices?:string;
  sentenceZh?:string;
  showTitle?:string;
  local?:boolean;
};

export const wordCardsEnabled = lookupTool.enabled;
export const wordCardVisible = () => !!source();

export function englishTerm(raw:string) {
  const text=raw.trim().replace(/^[\s.,:;!?"“”‘’()\[\]，。！？]+|[\s.,:;!?"“”‘’()\[\]，。！？]+$/g,"").replace(/\s+/g," ");
  return text.length<=80 && /^[a-z]+(?:['’-][a-z]+)*(?: [a-z]+(?:['’-][a-z]+)*){0,5}$/i.test(text)
    ? text : "";
}

export function sentenceFor(text:string, selection:string, start?:number|null) {
  let i=start ?? -1;
  if(i<0 || !text.startsWith(selection,i)) i=text.indexOf(selection);
  if(i<0)return selection;
  const left=text.slice(Math.max(0,i-180),i).split(/[?!。！？\n]|\.\s+/).pop() || "";
  const right=text.slice(i+selection.length,i+selection.length+180).match(/^[^.!?。！？\n]*[.!?。！？]?/)?.[0] || "";
  return (left+selection+right).replace(/\s+/g," ").trim();
}

export function vocabSource(w: Pick<VocabWord,"episodeId"|"episodeTitle"|"showTitle"|"start"|"end">) {
  const show=w.showTitle?.startsWith("sip://") ? "" : w.showTitle;
  const time=w.episodeId && !w.episodeId.startsWith("article:") && w.end>w.start ? formatDuration(w.start) : "";
  return [show,w.episodeTitle,time].filter(Boolean).join(" · ");
}

const source=signal<Source|null>(null);
const word=signal("");
const meaning=signal("");
const result=signal<VocabLookupResult|null>(null);
const loading=signal(false);
const saving=signal(false);
const failed=signal(false);
let version=0;

export function closeWordCard() {
  if (!source()) return false;
  if (!saving()) {
    version++;
    source.set(null);
    loading.set(false);
  }
  return true;
}

async function lookup(value:string) {
  const src=source();
  if(!src || saving())return;
  const ticket=++version;
  word.set(value);
  meaning.set("");
  result.set(null);
  failed.set(false);
  if(!value){loading.set(false);return;}
  loading.set(true);
  try {
    const entry=await sipApi.lookupVocab(value,src.local ? undefined : src.sentence.slice(0,420));
    if(ticket!==version)return;
    result.set(entry);
    if(entry.source!=="manual")meaning.set(entry.meaning);
    else failed.set(true);
  }catch{
    if(ticket===version)failed.set(true);
  }finally{
    if(ticket===version)loading.set(false);
  }
}

export function openWordCard(src:Source, selected="") {
  if(!wordCardsEnabled() || saving())return;
  source.set(src);
  void lookup(englishTerm(selected));
}

// 以原生段落保留标点、换行和选区。点词只在应用内报告字符位置。
export function LookupSentence(p:{text:string; source:Source; focus?:string; fontSize?:number; family?:string; testID?:string; onSelecting?:()=>void; onSelected?:(t:string,bounds?:Bounds|null)=>void}) {
  const rich=computed(()=>{
  const parts:TextViewInline[]=[];
  const words=new Map<string,string>();
  let end=0;
  for(const match of p.text.matchAll(/[a-z]+(?:['’-][a-z]+)*/gi)){
    const start=match.index!;
    if(start>end)parts.push({type:"text",text:p.text.slice(end,start)});
    const url="#word-"+start;
    words.set(url,match[0]);
    const term:TextViewInline={type:"text",text:match[0]};
    const focused=match[0].toLowerCase()===p.focus?.toLowerCase();
    parts.push({type:"link",url,content:focused?[{type:"strong",content:[term]}]:[term]});
    end=start+match[0].length;
  }
  if(end<p.text.length)parts.push({type:"text",text:p.text.slice(end)});
  return {parts,words};
  });
  const ink=()=>colorScheme()==="dark"?"#D6D2CB":"#47443E";
  return <TextView testID={p.testID??"lookup-sentence"} document={{blocks:[{type:"paragraph",content:rich().parts}]}}
    selectable={true} links="report"
    styles={{root:{fontSize:p.fontSize??18,lineHeight:p.fontSize?Math.round(p.fontSize*1.55):32,fontFamily:p.family,color:ink()},paragraph:{marginBottom:0},
      link:{color:ink(),textDecorationLine:"none"},strong:{color:SIP_ACCENT.link(colorScheme())}}}
    onSelectionChange={e=>{if(e.dragging)p.onSelecting?.();else if(e.text.trim())p.onSelected?.(e.text.trim(),e.pageBounds);}}
    onLinkPress={event=>{
      const term=rich().words.get(event.url);
      if(term)openWordCard(p.source,term);
    }}/>
}

const hint="text-[12px] leading-[19px] text-[#706B65] dark:text-[#ADA9A2]";
// 所有词条共享一次播放。关闭词卡或切换词条后，丢弃迟到的音频。
let stopCurrent: (()=>void) | undefined;
export function PronounceButton(p:{word:string; testID?:string;clip?:Pick<Source,"episodeId"|"start"|"end">}){
  const playing=signal(false),repeat=signal(false);
  const failed=signal(false);
  let player:AudioPlayer|undefined;
  let cancel:(()=>void)|undefined;
  function stop(){
    if(stopCurrent===cancel)stopCurrent=undefined;
    playing.set(false);repeat.set(false);
    const audio=player;
    player=undefined;
    if(audio){audio.pause();audio.dispose();}
  }
  cleanup(stop);
  async function speak(){
    if(playing())return stop();
    const text=englishTerm(p.word);
    const clip=p.clip;
    if(!text&&!clip)return;
    stopCurrent?.();
    const request=()=>stop();
    cancel=request;
    stopCurrent=request;
    playing.set(true);
    failed.set(false);
    function finish(error=false){
      if(stopCurrent!==request)return;
      failed.set(error);
      stop();
    }
    try{
      const synth=(voice:string)=>sipApi.synthesizeBookTts({engine:"macos",voice,text,rate:0.9});
      const audio=clip ? {filePath:"",...await sipApi.study<{path:string}>(clip.episodeId,"clip",{start:clip.start,end:clip.end})} : await synth("Samantha").catch(err=>{
        if(stopCurrent!==request)throw err;
        return synth("");
      });
      if(stopCurrent!==request)return;
      if(text!==englishTerm(p.word)||clip?.episodeId!==p.clip?.episodeId||clip?.start!==p.clip?.start)return finish();
      const path=audio.filePath||audio.path;
      if(!path)throw new Error("没有音频");
      player=new AudioPlayer(path.startsWith("file://")?path:"file://"+path,{rate:1,loop:repeat()});
      player.on("end",()=>finish());
      player.on("error",()=>finish(true));
      await player.play();
    }catch{finish(true);}
  }
  return <If when={p.clip?!!p.clip.episodeId && !p.clip.episodeId.startsWith("article:") && p.clip.end>p.clip.start && p.clip.end-p.clip.start<=40:!!englishTerm(p.word)}>
    <View class="flex-row items-center">
    <SipButton size="xs" variant="ghost" testID={p.testID} icon={playing()?Square:Volume2}
      label={()=>playing()?"停止":p.clip?(failed()?"重试原声":"原声"):failed()?"重试发音":"发音"} onPress={speak}/>
    <If when={!!p.clip && playing()}>
      <SipButton size="xs" variant={()=>repeat()?"accent":"ghost"} label={()=>repeat()?"取消循环":"循环"}
        onPress={()=>{repeat.set(!repeat());if(player)player.loop=repeat();}}/>
    </If>
    </View>
  </If>;
}

export function WordCard(){
  const options=computed(()=>Array.from(new Set((source()?.choices||source()?.sentence)?.match(/[a-z]+(?:['’-][a-z]+)*/gi)??[])));
  const sentence=()=>{const text=source()?.sentence||"";return word() && text.includes("\n") ? sentenceFor(text,word()) : text;};
  const lemma=()=>result()?.word || word();
  const saved=computed(()=>!!word() && !!vocabBook()?.words.some(w=>w.word.toLowerCase()===lemma().toLowerCase()));
  const sending=signal(false);
  async function sendToAnki(){
    const src=source();
    if(!src || sending() || !meaning().trim())return;
    const term=lemma();
    sending.set(true);
    try{
      const out=await sipApi.ankiSync({word:term,meaning:meaning().trim(),context:`${sentence()} — ${src.episodeTitle}`});
      notify(out.added?`已同步「${term}」至 Anki（${out.deck}）`:`Anki 已有「${term}」`);
    }catch(e){notify(String(e),"error");}
    finally{sending.set(false);}
  }
  async function collect(){
    const src=source();
    if(!src || !word() || saving() || saved() || loading())return;
    saving.set(true);
    try{
      const {local,choices,...context}=src;
      const entry=result();
      const book=await sipApi.addVocabWord({
        ...context, sentence:sentence(), word:lemma(), ipa:entry?.ipa, tag:entry?.tag, meaning:meaning().trim() || "待补充释义",
      });
      vocabBook.set(book);
      notify("已收藏到生词本");
    }catch{
      notify("收藏失败，请重试","error");
    }finally{saving.set(false);}
  }
  return <If when={source()}>
    {src=><Dialog open={true} closeOnBackdropPress={false} closeOnEscape={!saving()} onOpenChange={e=>{if(!e.open)closeWordCard();}} animation="fade"
      backdropStyle={{backgroundColor:"rgba(18,17,15,0.26)"}} class="flex-1 items-center justify-center">
      <View testID="word-dismiss" class="absolute inset-0" accessibilityLabel="关闭词卡" role="button" onPress={closeWordCard}/>
      <View testID="word-card" onPress={()=>{}} style={{width:456,maxWidth:"92%",maxHeight:"90%"}}
        class="bg-white dark:bg-[#1D1B19] rounded-2xl shadow-xl p-5 gap-3.5">
        <View class="flex-row items-center gap-2">
          <Text class="flex-1 min-w-0 text-[21px] font-semibold text-[#181715] dark:text-white">{lemma()||"选一个词"}</Text>
          <If when={!!result()?.ipa}><Text class={hint+" line-clamp-1"}>{result()?.ipa}</Text></If>
          <If when={!!word()}><PronounceButton testID="word-speak" word={lemma()}/></If>
        </View>
        <If when={!word()}>
          <Scroll style={{height:Math.min(200,Math.ceil(options().length/4)*38+16)}}>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={options()}>{token=>
                <SipButton testID={`term-${token()}`} label={token()} variant="secondary" onPress={()=>void lookup(token())}/>
              }</Each>
            </View>
          </Scroll>
        </If>
        <If when={!!word()}>
          <If when={loading()}><Text class={hint}>正在查词…</Text></If>
          <If when={!loading()}>
            <If when={failed()}><Text class={hint}>暂时查不到这个词，可以自己填写释义。</Text></If>
            <If when={!!meaning() && !failed()} else={
              <Input testID="word-meaning" value={meaning()} onChange={e=>meaning.set(e.value)} placeholder="填写释义"
                class="rounded-lg border border-black/15 dark:border-white/20 px-3 py-2 text-[14px] text-[#181715] dark:text-white"/>
            }>
              <Text class="text-[16px] leading-[24px] text-[#24211E] dark:text-[#F5F4F0] line-clamp-4">{meaning()}</Text>
            </If>
          </If>
        </If>
        <View class="border-t border-black/[0.07] dark:border-white/10 pt-3 gap-1.5">
          <Text class="text-[14px] leading-[22px] text-[#423D38] dark:text-[#DBD7D1] line-clamp-4">{sentence()}</Text>
          <If when={!!src().sentenceZh}><Text class={hint+" line-clamp-3"}>{src().sentenceZh}</Text></If>
          <View class="flex-row items-center gap-2">
            <Text class={SIP_ACCENT.text+" flex-1 text-[11.5px] line-clamp-1"}>{vocabSource(src())}</Text>
            <PronounceButton testID="word-clip" word={lemma()} clip={src()}/>
          </View>
        </View>
        <View class="flex-row items-center gap-2">
          <If when={!!word() && options().length>1}>
            <SipButton variant="ghost" label="换个词" onPress={()=>void lookup("")} disabled={saving}/>
          </If>
          <View class="flex-1"/>
          <SipButton testID="word-close" label="关闭" variant="ghost" onPress={closeWordCard} disabled={saving}/>
          <If when={!!word() && !!src().showTitle?.startsWith("sip://book/")}>
            <SipButton label="Anki" variant="secondary" onPress={sendToAnki} loading={sending}
              disabled={()=>loading()||!meaning().trim()}/>
          </If>
          <If when={!!word()}>
            <SipButton testID="word-save" label={()=>saved()?"已收藏":"收藏生词"} onPress={collect} variant="primary"
              loading={saving} disabled={()=>loading()||saved()}/>
          </If>
        </View>
      </View>
    </Dialog>}
  </If>;
}
