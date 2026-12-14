/**
 * [INPUT]: 识别设置、任务列表、单集 ID 与 sipApi 转写命令。
 * [OUTPUT]: EngineDialog 选择本次引擎和语言。TranscriptionProgress 显示阶段和可用操作。
 * [POS]: 字幕侧栏与播放器下方共用。选择引擎不修改全局偏好。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { sipApi } from "../api/client";
import { activeTasks, notify, openSettingsPage, unifiedSettings } from "../store/appStore";
import { recognition } from "../store/transcription";
import type { TaskStatus } from "../types";
import { SipButton } from "./SipButton";

const label="text-[13px] font-semibold text-[#24211F] dark:text-[#F6F4EE]";
const hint="text-[12px] text-[#68655E] dark:text-[#BCBAB3]";
const languages=[["auto","自动"],["zh","中文"],["en","英语"],["ja","日语"],["ko","韩语"]];

export function EngineDialog(p:{existing:boolean;close:()=>void;start:(choice:string,language:string)=>void}){
  const cfg=unifiedSettings();
  const current=recognition(cfg);
  const cloud=signal(current.engine!=="local");
  const model=signal(current.model);
  const services=cfg?.asrPresets??[];
  const ready=(id:string)=>services.some(s=>s.id===id&&(!s.needsKey||s.hasKey));
  const service=signal(cloud()?current.engine:(services.find(s=>ready(s.id))??services[0])?.id??"");
  const lang=signal(current.language);
  const available=()=>cloud()?ready(service()):!!cfg?.localModels?.some(m=>m.id===model()&&m.installed);
  const options=computed(()=>cloud()
    ?services.map(s=>({id:s.id,name:s.name,note:ready(s.id)?"":"未配置"}))
    :(cfg?.localModels??[]).map(m=>({id:m.id,name:m.name.replace(/（(中文)?推荐）/,""),note:!m.installed?"需下载 "+m.sizeMb+" MB":m.id==="qwen3-asr"?"中文推荐":""})));
  const selected=()=>cloud()?service():model();
  function settings(){p.close();openSettingsPage("asr");}
  return <Dialog open={true} closeOnBackdropPress={false} onOpenChange={e=>{if(!e.open)p.close()}} animation="fade"
    backdropStyle={{backgroundColor:"rgba(18,17,15,0.32)"}} class="flex-1 items-center justify-center relative">
    <View class="absolute inset-0" focusable={false} onPress={p.close} />
    <View testID="engine-dialog" onPress={()=>{}} class="rounded-2xl bg-white dark:bg-[#1C1B19] shadow-2xl gap-3 p-5"
      style={{width:456,maxWidth:"91%",height:470,maxHeight:"90%"}}>
      <Text class="text-[16px] font-semibold text-[#24211F] dark:text-white">{p.existing?"重新识别字幕":"选择识别引擎"}</Text>
      <If when={p.existing}><Text class={hint}>识别期间可继续阅读。新版需重新翻译和精读。每期只保留上一版，可随时切回。</Text></If>
      <View class="flex-row items-center gap-2">
        <SipButton testID="engine-local" label="本机" variant={()=>cloud()?"secondary":"primary"} onPress={()=>cloud.set(false)}/>
        <SipButton testID="engine-cloud" label="云端" variant={()=>cloud()?"primary":"secondary"} onPress={()=>cloud.set(true)}/>
        <Text class={hint}>{cloud()?"音频将发送给所选服务":"在这台 Mac 上识别"}</Text>
      </View>
      <Scroll class="flex-1" contentClass="gap-1">
        <Each of={options()}>{o=><View testID={"engine-"+o().id} role="button" onPress={()=> (cloud()?service:model).set(o().id)}
          class={"flex-row px-3 py-2 items-center rounded-lg gap-2 "+(selected()===o().id?"bg-[#FFF1E4] dark:bg-[#372719]":"hover:bg-black/[0.04]")}>
          <Text class={"flex-1 "+label}>{o().name}</Text>
          <Text class={hint}>{o().note}</Text>
          <Text class="text-[13px] font-semibold text-[#B74C09] dark:text-[#FFAC69]">{selected()===o().id?"✓":" "}</Text>
        </View>}</Each>
        <If when={!options().length}><Text class={hint}>请先在识别设置中添加服务。</Text></If>
      </Scroll>
      <View class="flex-row items-center gap-1">
        <Text class={hint}>音频语言　</Text>
        <Each of={languages.some(([id])=>id===current.language)?languages:[...languages,[current.language,current.language]]}>{l=>
          <SipButton size="xs" testID={"asr-lang-"+l()[0]} label={l()[1]} variant={()=>lang()===l()[0]?"primary":"ghost"} onPress={()=>lang.set(l()[0])}/>
        }</Each>
      </View>
      <View class="flex-row items-center gap-2 pt-3 border-t border-black/[0.08] dark:border-white/[0.1]">
        <SipButton variant="ghost" label="识别设置" onPress={settings}/>
        <View class="flex-1"/>
        <SipButton variant="secondary" label="取消" onPress={p.close}/>
        <SipButton variant="primary" testID="engine-submit"
          label={()=>available()?(p.existing?"重新识别":"开始识别"):cloud()?"配置服务":"下载模型"}
          onPress={()=>{
            if(!available())return settings();
            const choice=cloud()?service():"local:"+model();
            p.start(choice,lang());p.close();
          }}/>
      </View>
    </View>
  </Dialog>;
}

export function TranscriptionProgress(p:{task:()=>TaskStatus}){
  const pending=signal(false);
  const stage=()=>p.task().stage;
  const pct=()=>Math.round(p.task().progress*100);
  async function send(action:"pause"|"resume"|"stop"){
    if(pending())return;
    pending.set(true);
    const key=p.task().id;
    try{
      const {tasks}=await sipApi.controlTranscription(key.slice("transcribe:".length),action);
      const match=tasks.find(t=>t.id===key&&!t.done);
      if(match)activeTasks.update(list=>list.map(t=>t.id===key&&!t.done?match:t));
    }catch(e){notify(String(e),"error");}
    finally{pending.set(false);}
  }
  return <View class="px-3 py-2 gap-2 rounded-lg bg-[#FAF8F4] dark:bg-[#24221E]">
    <View class="flex-row items-center gap-1.5">
      <Text class={"flex-1 min-w-0 line-clamp-1 "+hint}>{p.task().message}</Text>
      <Text class={hint}>{pct()+"%"}</Text>
      <If when={stage()==="paused"||stage()==="cohere"}>
        <SipButton size="xs" testID="asr-pause" disabled={pending} label={()=>stage()==="paused"?"继续":"暂停"}
          onPress={()=>send(stage()==="paused"?"resume":"pause")}/>
      </If>
      <If when={stage()!=="stopping"&&stage()!=="saving"}>
        <SipButton size="xs" testID="asr-stop" disabled={pending} label="停止" onPress={()=>send("stop")}/>
      </If>
    </View>
    <View class="h-1 rounded-full bg-black/[0.07] dark:bg-white/[0.1] overflow-hidden">
      <View class="h-full rounded-full bg-[#E96F1A]" style={{width:`${pct()}%`}}/>
    </View>
  </View>;
}
