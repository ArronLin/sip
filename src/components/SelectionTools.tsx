/**
 * [INPUT]: selection 提供工具位置和出处。WordCard 查词。appStore 保存金句。
 * [OUTPUT]: SelectionBar、SelectionTranslation 和 SelectionSettings。
 * [POS]: 各阅读器只提供选文与专用动作。工具栏与更多菜单共用一份操作表。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {Clipboard,cleanup,computed,effect,Scroll,signal,Text,View} from "nsh";
import {Dialog,Input} from "nsh/base";
import {sipApi} from "../api/client";
import {highlights,notify,openPosterForQuote,saveHighlight,vocabBook} from "../store/appStore";
import {configuringTools,names,prefs,resetTools,tools,wordSource,type Passage,type Place,type Tool} from "../store/selection";
import {englishTerm,openWordCard} from "./WordCard";
import {SipButton} from "./SipButton";
import {HIGHLIGHT_PALETTE} from "../utils/textHighlights";
import {BookOpen,Bookmark,Copy,Ellipsis,Feather,Highlighter,Ico,ImageIcon,Languages,PenLine,Settings,Volume2} from "./Icons";

const ink="text-[#322F2B] dark:text-[#F1EDE7]";
const accent="text-[#AC4708] dark:text-[#FFAA68]";
const muted="text-[12px] leading-[19px] text-[#756F68] dark:text-[#B6B0A7]";
const surface="bg-white dark:bg-[#232220] border border-black/[0.09] dark:border-white/[0.13]";
const hover="rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.09] active:opacity-65";
const icons={color:Highlighter,translate:Languages,quote:Bookmark,lookup:BookOpen,note:PenLine,ask:Feather,poster:ImageIcon,read:Volume2,copy:Copy};
const backdrop={backgroundColor:"rgba(20,19,17,0.25)"};
const places:Place[]=["bar","more","off"];
const position={bar:"常用",more:"更多",off:"隐藏"};

export function SelectionSettings(){
  return <View class="gap-2">
    <View class="flex-row items-center">
      <Text class={"flex-1 text-[15px] font-semibold "+ink}>选文工具栏</Text>
      <SipButton label="恢复默认" size="xs" variant="ghost" testID="tools-reset" onPress={resetTools}/>
    </View>
    <Text class={muted}>常用工具直接显示，其他工具收进「…」。各页面只显示可用的操作。</Text>
    <Each of={tools}>{id=>
      <View class="flex-row items-center gap-2">
        <Ico icon={icons[id()]} size={15} class={ink}/>
        <Text class={"text-[13px] flex-1 "+ink}>{names[id()]}{id()==="read"?" · 电子书":""}</Text>
        <View class="flex-row items-center rounded-lg p-0.5 bg-[#F4F2EE] dark:bg-[#343330]">
          <Each of={places}>{loc=>{
            const active=()=>prefs[id()].place()===loc();
            return <View role="button" accessibilityLabel={names[id()]+" · "+position[loc()]}
              testID={"tool-"+id()+"-"+loc()} style={{cursor:"pointer"}}
              class={"rounded-md px-3 py-1 "+(active()?"bg-white shadow-sm dark:bg-[#514E49]":"hover:opacity-75")}
              onPress={()=>prefs[id()].set(loc())}>
              <Text class={"text-[12px] "+(active()?"font-semibold "+ink:"text-[#716C65] dark:text-[#C5BFB8]")}>{position[loc()]}</Text>
            </View>;
          }}</Each>
        </View>
      </View>}
    </Each>
    <Text class={muted}>翻译时会把选文发给翻译服务。查词优先用本机词典。</Text>
  </View>;
}

type Panel="more"|"color"|"note"|null;
type Actions={passage:()=>Passage;close:()=>void;ask?:()=>void;read?:()=>void;afterNote?:()=>void};
const current=signal<Passage|null>(null);
const translation=signal(""),pending=signal(false),engine=signal<"google"|"ai">("google"),target=signal("zh-CN");
let version=0;
export const translatingSelection=()=>!!current();
export function closeTranslation(){
  if(!current())return false;
  version++;current.set(null);pending.set(false);return true;
}
async function translate(p:Passage,useExisting=false){
  const ticket=++version;
  translation.set(useExisting && target()==="zh-CN"?p.quote.quoteZh?.trim()||"":"");
  pending.set(!translation());
  if(!pending())return;
  try{
    const res=await sipApi.bookLookup({text:p.quote.quoteOrig,target:target(),engine:engine(),translateOnly:true});
    if(ticket===version)translation.set((res.translation||res.meaning||"").trim());
  }catch{
    // 保留原文，允许切换引擎或重试。
  }finally{if(ticket===version)pending.set(false);}
}
const saving=new Set<string>();
async function collect(p:Passage,kind:"quote"|"note"|"color",color="amber",note=""){
  const q=p.quote;
  const key=JSON.stringify([q.sourceKind,q.sourceId,q.sourceUrl,q.positionOrder,q.quoteOrig]);
  if(saving.has(key))return false;
  const duplicate=kind==="quote"&&highlights().some(h=>h.sourceKind===q.sourceKind&&h.sourceId===q.sourceId&&
    h.quoteOrig===q.quoteOrig&&h.sourceUrl===q.sourceUrl&&(h.positionOrder??0)===(q.positionOrder??0)&&
    (!q.quoteZh||h.quoteZh===q.quoteZh));
  if(duplicate){notify("已在金句中");return true;}
  saving.add(key);
  try{
    const item=await saveHighlight({...q,color,note,tags:kind==="quote"?["金句"]:[]},
      kind==="quote"?"已收藏到金句":kind==="note"?"已保存笔记":"已保存划线");
    if(item)p.onSaved?.();
    return !!item;
  }finally{saving.delete(key);}
}

export function selectionAction(id:Tool,a:Actions){
  if(!prefs[id].enabled())return;
  const p=a.passage(),q=p.quote;
  if(id==="color"||id==="quote"){void collect(p,id).then(ok=>{if(ok)a.close();});return;}
  if(id==="ask"){a.ask?.();return;}
  if(id==="read"){a.read?.();return;}
  if(id==="lookup"){
    const term=englishTerm(q.quoteOrig);
    const sentence=term.includes(" ")&&/[.!?]$/.test(q.quoteOrig.trim());
    a.close();openWordCard({...wordSource(p),choices:q.quoteOrig},sentence?"":term);return;
  }
  if(id==="translate"){
    a.close();engine.set(p.engine??"google");target.set(p.target||"zh-CN");
    current.set(p);void translate(p,true);return;
  }
  if(id==="poster"){
    a.close();openPosterForQuote({quoteOrig:q.quoteOrig,quoteZh:q.quoteZh||"",showTitle:q.sourceAuthor,
      episodeTitle:q.sourceKind==="book"?"《"+q.sourceTitle+"》":q.sourceTitle,timeLabel:q.timeLabel||"",shareUrl:q.sourceUrl});return;
  }
  if(id==="copy"){
    const text=q.sourceKind==="media"&&q.quoteZh?q.quoteZh+"\n"+q.quoteOrig:q.quoteOrig;
    void Clipboard.write({text}).then(()=>notify("已复制")).catch(()=>notify("复制失败","error"));a.close();
  }
}

export function SelectionBar(p:Actions&{prefix:string;canLookup:boolean;inline?:boolean;noteOpen?:()=>boolean;hold?:(v:boolean)=>void}){
  let alive=true;
  cleanup(()=>{alive=false;});
  const panel=signal<Panel>(p.noteOpen?.()?"note":null),draft=signal(""),busy=signal(false);
  effect(()=>{if(p.noteOpen?.())panel.set("note");});
  const visible=(id:Tool)=>id==="ask"?!!p.ask:id==="read"?!!p.read:id==="lookup"?p.canLookup:true;
  const group=(place:Place)=>tools.filter(id=>visible(id)&&prefs[id].place()===place);
  const primary=computed(()=>group("bar")),extra=computed(()=>group("more"));
  function show(v:Panel){panel.set(v);p.hold?.(v!==null);}
  async function save(kind:"color"|"quote"|"note",color="amber"){
    if(busy())return;
    const a=p.passage(),done=p.close,after=p.afterNote;
    busy.set(true);p.hold?.(true);
    try{
      if(await collect(a,kind,color,kind==="note"?draft().trim():"")&&alive){
        done();if(kind==="note")after?.();
      }
    }finally{if(alive){busy.set(false);p.hold?.(false);}}
  }
  function run(id:Tool){
    if(busy())return;
    if(id==="color"||id==="note"){show(panel()===id?null:id);return;}
    if(id==="quote"){void save("quote");return;}
    show(null);selectionAction(id,p);
  }
  function item(id:Tool,more=false){
    const active=()=>panel()===id;
    const tint=()=>id==="quote"||active()?accent:ink;
    return <View role="button" accessibilityLabel={names[id]} testID={p.prefix+"-"+id}
      style={{cursor:"pointer",minHeight:32,...(more?{width:134}:{})}}
      class={"flex-row items-center gap-1.5 px-2 "+hover+(active()?" bg-[#FFF2E5] dark:bg-[#49301F]":"")}
      onPress={()=>run(id)}>
      <Ico icon={icons[id]} size={15} class={tint()}/>
      <Text class={"font-medium text-[12.5px] "+tint()}>{names[id]}</Text>
    </View>;
  }
  return <View testID={p.prefix+"-bar"} class={surface+" rounded-xl p-1 "+(p.inline?"":"shadow-lg")} style={{maxWidth:p.inline?"100%":620}}>
    <View class="flex-row flex-wrap items-center">
      <Each of={primary()}>{t=><If when={t()}>{id=>item(id())}</If>}</Each>
      <If when={primary().length>0}><View class="w-px h-4 mx-1 bg-black/[0.10] dark:bg-white/[0.16]"/></If>
      <View testID={p.prefix+"-more"} role="button" accessibilityLabel="更多选文工具" style={{cursor:"pointer"}}
        class={"h-8 flex-row items-center gap-1 justify-center px-2 "+hover} onPress={()=>show(panel()==="more"?null:"more")}>
        <Ico icon={Ellipsis} size={17} class={ink}/>
        <If when={!primary().length}><Text class={"text-[12px] "+ink}>更多</Text></If>
      </View>
    </View>
    <If when={panel()!==null}>
      <View class="border-t border-black/[0.07] dark:border-white/10 mt-1 pt-1">
        <If when={panel()==="more"}>
          <View class="flex-row flex-wrap" style={{width:276,maxWidth:"100%"}}>
            <Each of={extra()}>{t=><If when={t()}>{id=>item(id(),true)}</If>}</Each>
          </View>
          <View class={"flex-row items-center gap-1.5 px-2 py-2 "+hover} role="button" testID={p.prefix+"-settings"}
            style={{cursor:"pointer"}} onPress={()=>{show(null);p.close();configuringTools.set(true);}}>
            <Ico icon={Settings} size={14} class={muted}/><Text class={muted}>自定义工具栏</Text>
          </View>
        </If>
        <If when={panel()==="color"}>
          <View class="flex-row items-center justify-around px-1">
            <Each of={HIGHLIGHT_PALETTE}>{c=>
              <View class={"items-center gap-1 px-2 py-1.5 "+hover} role="button" accessibilityLabel={c().label}
                style={{cursor:"pointer"}} testID={p.prefix+"-"+c().id} onPress={()=>void save("color",c().id)}>
                <View class="w-4 h-4 rounded-full border border-black/[0.07]" style={{backgroundColor:c().bg}}/>
                <Text class={muted}>{c().label}</Text>
              </View>}
            </Each>
          </View>
        </If>
        <If when={panel()==="note"}>
          <View class="flex-row gap-1 items-center p-1" style={{width:292,maxWidth:"100%"}}>
            <Input testID={p.prefix+"-draft"} class={"flex-1 px-2 py-1 text-[13px] "+ink} value={draft()} autoFocus placeholder="写下想法…"
              onChange={e=>draft.set(e.value)} onSubmit={()=>{if(draft().trim())void save("note");}}/>
            <SipButton label="保存" size="xs" testID={p.prefix+"-save"} loading={busy} disabled={()=>!draft().trim()} onPress={()=>save("note")}/>
          </View>
        </If>
      </View>
    </If>
  </View>;
}

export function SelectionTranslation(){
  const adding=signal(false);
  const known=(word:string)=>!!vocabBook()?.words.some(w=>w.word.toLowerCase()===word.toLowerCase());
  async function add(p:Passage,word:string){
    if(!word||!translation()||adding()||known(word))return;
    adding.set(true);
    try{
      const {local,...src}=wordSource(p,translation());
      const book=await sipApi.addVocabWord({...src,word,meaning:translation()});
      vocabBook.set(book);notify("已加入生词本");
    }catch{notify("未能加入生词本，请重试","error");}
    finally{adding.set(false);}
  }
  return <>
    <If when={configuringTools()}>
      <Dialog open={true} backdropStyle={backdrop} class="flex-1 items-center justify-center" animation="fade"
        onOpenChange={e=>{if(!e.open)configuringTools.set(false);}}>
        <View class={surface+" rounded-2xl p-5 gap-3 shadow-xl"} style={{width:420,maxWidth:"94%",maxHeight:"92%"}}>
          <Scroll style={{height:396}}><SelectionSettings/></Scroll>
          <View class="flex-row justify-end"><SipButton label="完成" testID="tools-done" variant="primary" onPress={()=>configuringTools.set(false)}/></View>
        </View>
      </Dialog>
    </If>
    <If when={current()}>{snapshot=>{
      const raw=()=>snapshot().quote.quoteOrig;
      const word=()=>englishTerm(raw());
      const single=()=>word()&&!word().includes(" ")&&target()==="zh-CN"&&!!translation();
      return <Dialog open={true} onOpenChange={e=>{if(!e.open)closeTranslation();}} animation="fade"
        backdropStyle={backdrop} class="flex-1 items-center justify-center">
        <View testID="selection-translation" style={{width:486,maxWidth:"92%",maxHeight:"90%"}}
          class={surface+" rounded-2xl shadow-xl p-5 gap-3"}>
          <View class="flex-row gap-1 items-center">
            <Text class={"flex-1 text-[15px] font-semibold "+ink}>选文翻译</Text>
            <SipButton size="xs" variant="ghost" label={()=>engine()==="google"?"换 AI":"换 Google"} onPress={()=>{
              engine.set(engine()==="google"?"ai":"google");void translate(snapshot());
            }}/>
            <SipButton size="xs" variant="ghost" label={()=>target()==="zh-CN"?"译成英文":"译成中文"} onPress={()=>{
              target.set(target()==="zh-CN"?"en":"zh-CN");void translate(snapshot());
            }}/>
            <SipButton testID="translation-close" size="xs" label="关闭" variant="ghost" onPress={closeTranslation}/>
          </View>
          <Scroll style={{height:Math.min(260,56+Math.ceil((raw().length+translation().length)/30)*23)}}>
            <View selectable class="gap-3">
              <Text class="text-[14px] leading-[22px] text-[#706B65] dark:text-[#ADA9A2]">{raw()}</Text>
              <Text class={"text-[17px] leading-[27px] "+ink}>
                {pending()?"正在翻译…":translation()||"暂时无法翻译，请重试。"}
              </Text>
            </View>
          </Scroll>
          <Text class={muted+" line-clamp-2"}>{[snapshot().quote.sourceAuthor,snapshot().quote.sourceTitle,snapshot().quote.timeLabel].filter(Boolean).join(" · ")}</Text>
          <View class="flex-row flex-wrap items-center gap-2 border-t border-black/[0.08] dark:border-white/10 pt-3">
            <If when={prefs.lookup.enabled() && /[a-zA-Z]/.test(raw())}>
              <SipButton testID="translation-vocab" variant="accent" label={()=>single()?known(word())?"已加入生词本":"加入生词本":"选词收藏"}
                disabled={()=>adding()||pending()||!!single()&&known(word())} onPress={()=>{
                  const p=snapshot();
                  if(single())return add(p,word());
                  const src=wordSource(p,target()==="zh-CN"?translation():undefined);
                  const selected=raw();
                  closeTranslation();openWordCard({...src,choices:selected});
                }}/>
            </If>
            <If when={prefs.quote.enabled()}>
              <SipButton label="收金句" testID="translation-quote" disabled={pending} onPress={async()=>{
                const p=snapshot();
                if(await collect({...p,quote:{...p.quote,quoteZh:target()==="zh-CN"?translation():p.quote.quoteZh}},"quote")&&current()===p)closeTranslation();
              }}/>
            </If>
            <If when={snapshot().quote.sourceKind==="book"&&prefs.note.enabled()&&!!translation()}>
              <SipButton label="存笔记" onPress={async()=>{
                const p=snapshot();
                if(await collect(p,"note","amber",translation())&&current()===p)closeTranslation();
              }}/>
            </If>
            <If when={!pending()&&(!translation()||prefs.copy.enabled())}>
              <SipButton label={()=>translation()?"复制译文":"重试"} variant="ghost" onPress={async()=>{
                if(!translation())return translate(snapshot());
                try{await Clipboard.write({text:translation()});notify("已复制译文");}
                catch{notify("无法复制译文","error");}
              }}/>
            </If>
          </View>
        </View>
      </Dialog>;
    }}</If>
  </>;
}
