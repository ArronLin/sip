/**
 * [INPUT]: 精读 Markdown、当前单集和朗读设置。复用书籍语音合成与原生音频播放器。
 * [OUTPUT]: DeepReader 逐句朗读、跳句、暂停、变速和跟随。readSentences 提取可朗读文本。
 * [POS]: 仅在精读面板朗读时挂载。切换节目或回到原声时销毁音频并使迟到的请求失效。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { AudioPlayer, cleanup, effect, List, type ListRef, signal, Text, View } from "nsh";
import { sipApi } from "../api/client";
import { companionPrefs, notify, openSettingsPage, sipSettings, unifiedSettings, updateSipTypography } from "../store/appStore";
import { resolveFontFamily } from "../utils/fonts";
import { SIP_ACCENT } from "../utils/tokens";
import { Ico, Pause, Play, Settings, SkipBack, SkipForward, Square } from "./Icons";
import { RateMenu } from "./PlaybackControls";
import { SipTooltip } from "./SipTooltip";
import { wordCardVisible } from "./WordCard";

export function readSentences(markdown:string){
  const text=markdown.replace(/```[\s\S]*?```/g,"").replace(/!\[[^\]]*\]\([^)]*\)/g,"")
    .replace(/\[([^\]]+)\]\([^)]*\)/g,"$1").replace(/<[^>]+>/g,"")
    .replace(/^\s*(?:#{1,6}\s+|[-*+>]\s+|\d+\.\s+)/gm,"")
    .replace(/(?:\*\*|__|`|~~)/g,"").replace(/^\s*[-|:\s]+\s*$/gm,"");
  return text.split(/\n+|(?<=[。！？!?])(?=[^”’」』])|(?<=[.!?。！？][”’」』])\s*|(?<=\.)\s+/u)
    .flatMap(line=>line.trim().match(/.{1,360}(?:[\s，；,;]|$)|.{1,360}/gu)??[])
    .map(s=>s.trim()).filter(Boolean);
}

const positions=new Map<string,{index:number;line:string}>();
export function resumeLine(id:string, lines:string[]){
  const saved=positions.get(id);
  return saved && lines[saved.index]===saved.line?saved.index:0;
}

async function synthesize(text:string){
  const prefs=unifiedSettings()?.subcast;
  const id=String(prefs?.ttsEngine || "system");
  const svc=(prefs?.ttsServices as Record<string,Record<string,string>>)?.[id];
  const local=id==="system" || id==="macos";
  const voice=svc?.voice || (local?(/[\u3400-\u9fff]/.test(text)?"Tingting":"Samantha"):String(prefs?.ttsVoice||""));
  const result=await sipApi.synthesizeBookTts({
    engine:local?"macos":id, voice, rate:1, text,
    protocol:svc?.protocol,model:svc?.model,baseUrl:svc?.baseUrl,resource:svc?.resource,
  }).catch(err=>{
    if(!local)throw err;
    return sipApi.synthesizeBookTts({engine:"macos",text,rate:1});
  });
  const path=result.filePath||result.path;
  if(!path)throw new Error("没有生成音频");
  return path.startsWith("file:")?path:"file://"+path;
}

export function DeepReader(p:{id:string;lines:string[];close:()=>void}){
  const id=p.id, lines=p.lines;
  const index=signal(resumeLine(id,lines));
  const state=signal<"loading"|"paused"|"playing"|"error"|"ended">("loading");
  const initial=Number(sipSettings().readRate??unifiedSettings()?.subcast.ttsRate??1);
  const rate=signal(initial>=0.5 && initial<=2?initial:1);
  let list:ListRef|undefined, player:AudioPlayer|undefined;
  let token=0;
  let pending:{index:number;audio:Promise<string>}|undefined;
  function stop(){
    token++;
    const old=player;
    player=undefined;
    old?.dispose();
  }
  cleanup(stop);
  function fail(n:number){
    if(n!==token)return;
    stop();
    state.set("error");
    notify("无法朗读，请检查「朗读与音色」设置","error");
  }
  async function start(i:number){
    if(i<0 || i>=lines.length)return;
    stop();
    const n=token;
    index.set(i);
    state.set("loading");
    positions.set(id,{index:i,line:lines[i]});
    if(positions.size>50)positions.delete(positions.keys().next().value!);
    list?.scrollToIndex({index:i,viewPosition:0.35,animated:true});
    try{
      const pre=pending;
      pending=undefined;
      const url=await (pre?.index===i?pre.audio:synthesize(lines[i]));
      if(n!==token)return;
      const audio=new AudioPlayer(url,{rate:rate()});
      player=audio;
      audio.on("error",()=>fail(n));
      audio.on("end",()=>{
        if(n!==token)return;
        if(i+1<lines.length)void start(i+1);
        else{stop();positions.delete(id);state.set("ended");}
      });
      if(state()==="paused")return;
      await audio.play();
      if(n!==token){audio.dispose();return;}
      if(state()==="paused"){audio.pause();return;}
      state.set("playing");
      if(i+1<lines.length){
        const next=synthesize(lines[i+1]);
        pending={index:i+1,audio:next};
        void next.catch(()=>{if(pending?.audio===next)pending=undefined;});
      }
    }catch{fail(n);}
  }
  function toggle(){
    if(state()==="ended" || state()==="error"){void start(state()==="ended"?0:index());return;}
    if(state()!=="paused"){state.set("paused");player?.pause();return;}
    if(!player){state.set("loading");return;}
    const n=token;
    state.set("playing");
    void player.play().catch(()=>fail(n));
  }
  effect(() => {
    if (wordCardVisible() && (state() === "playing" || state() === "loading")) {
      state.set("paused");
      player?.pause();
    }
  });
  const running=()=>state()==="playing"||state()==="loading";
  const button="w-7 h-7 rounded-md items-center justify-center hover:bg-accent active:opacity-75";
  const icon="text-muted-foreground";
  const status=()=>({loading:"准备中",playing:"朗读中",paused:"已暂停",error:"重试",ended:"读完了"}[state()]);
  const timer=setTimeout(()=>void start(index()),0);
  cleanup(()=>clearTimeout(timer));
  return <View class="flex-1" testID="read-panel">
    <View class="px-3 py-2 border-b border-border gap-1">
      <View class="flex-row items-center justify-between">
        <View role="button" testID="read-prev" accessibilityLabel="上一句" tooltip={<SipTooltip label="上一句" />} style={{ cursor: index() <= 0 ? "default" : "pointer", opacity: index() <= 0 ? 0.4 : 1 }} class={button} onPress={()=>void start(index()-1)}><Ico icon={SkipBack} size={15} class={icon}/></View>
        <View role="button" testID="read-toggle" accessibilityLabel={running()?"暂停朗读":"继续朗读"} tooltip={<SipTooltip label={() => (running() ? "暂停" : "继续朗读")} />} style={{ cursor: "pointer" }} class="w-8 h-8 items-center justify-center rounded-full bg-primary hover:opacity-90 active:opacity-75" onPress={toggle}>
          <Ico icon={running()?Pause:Play} size={15} class="text-primary-foreground"/>
        </View>
        <View role="button" testID="read-next" accessibilityLabel="下一句" tooltip={<SipTooltip label="下一句" />} style={{ cursor: index() >= lines.length - 1 ? "default" : "pointer", opacity: index() >= lines.length - 1 ? 0.4 : 1 }} class={button} onPress={()=>void start(index()+1)}><Ico icon={SkipForward} size={15} class={icon}/></View>
        <RateMenu rate={rate} reading change={r=>{rate.set(r);if(player)player.rate=r;void updateSipTypography({readRate:r});}}/>
        <View role="button" accessibilityLabel="朗读与音色设置" tooltip={<SipTooltip label="朗读与音色" />} style={{ cursor: "pointer" }} class={button} onPress={()=>{p.close();openSettingsPage("tts");}}><Ico icon={Settings} size={15} class={icon}/></View>
        <View role="button" testID="read-stop" accessibilityLabel="停止朗读" tooltip={<SipTooltip label="停止朗读" />} style={{ cursor: "pointer" }} class={button} onPress={p.close}><Ico icon={Square} size={14} class={icon}/></View>
      </View>
      <View role="button" style={{ cursor: "pointer" }} class="flex-row justify-between items-center px-2 py-1 rounded hover:bg-accent/50 active:opacity-75" onPress={()=>list?.scrollToIndex({index:index(),viewPosition:0.35})}>
        <Text class={`text-[11px] font-medium ${SIP_ACCENT.text}`} style={{ fontVariant: ["tabular-nums"] }}>{status()} · {index()+1} / {lines.length}</Text>
        <Text class="text-[11px] text-muted-foreground">点任意一句开始朗读</Text>
      </View>
    </View>
    <List ref={(r:ListRef)=>{list=r;}} class="flex-1" each={lines} estimatedItemSize={78}
      keyExtractor={(_,i)=>String(i)} initialScrollIndex={index()}>
      {(line,i)=><View testID={"read-line-"+i()} style={{ cursor: "pointer" }} class="px-4 py-0.5" role="button" onPress={()=>void start(i())}>
        <View class={index()===i()?"rounded-lg px-3 py-2 bg-sip-dot/12":"rounded-lg px-3 py-2 hover:bg-accent active:opacity-80"}>
          <Text class={index()===i()?`${SIP_ACCENT.text} font-medium`:"text-foreground"}
            style={{fontSize:companionPrefs().readFontSize,fontFamily:resolveFontFamily(companionPrefs().readFont),
              lineHeight:Math.round(companionPrefs().readFontSize*companionPrefs().readLineHeight)}}>{line()}</Text>
        </View>
      </View>}
    </List>
  </View>;
}
