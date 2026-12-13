/**
 * [INPUT]: appStore 提供分组顺序、订阅索引和修改操作。sipApi 把顺序写入书库。
 * [OUTPUT]: FeedGroups 编辑分组。SubscriptionMark 用首字占位，原生头像加载完成后覆盖。
 * [POS]: 设置页和侧栏弹窗共用。排序不改变分组成员。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Image, List, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { createFeedFolder, deleteFeedFolder, feedFolders, groupIndex, renameFeedFolder } from "../store/appStore";
import { ChevronDown, ChevronUp, Folder, Ico } from "./Icons";
import { SipButton } from "./SipButton";

const swatches = [
  ["#F5DFCA","#82421E"],["#DFE7F5","#394F75"],["#D7E8DC","#345943"],
  ["#EAE2F2","#5D447C"],["#F1DADB","#854143"],["#E0E9E9","#315860"],
];

export function SubscriptionMark(p:{id:string; title:string; cover?:string|null; size?:number}) {
  const loaded=signal("");
  const size=p.size ?? 18;
  const color=()=>swatches[Array.from(p.id).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0)%swatches.length];
  const initial=()=>p.title.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() || Array.from(p.title.trim())[0] || "·";
  return <View class="items-center justify-center overflow-hidden"
    style={{width:size,height:size,borderRadius:size*0.26,flexShrink:0,backgroundColor:color()[0]}}>
    <If when={!p.cover || loaded()!==p.cover}>
      <Text style={{fontSize:size*0.58,fontWeight:"600",color:color()[1]}}>{initial()}</Text>
    </If>
    <If when={p.cover}>
      {src=><Image src={src()} fadeDuration={0} onLoad={()=>loaded.set(src())} onError={()=>loaded.set("")}
        class="absolute inset-0 object-cover" style={{width:size,height:size}}/>}
    </If>
  </View>;
}

export const groupDialogOpen=signal(false);
export const groupTitle="text-[14px] font-semibold text-[#211F1C] dark:text-[#F6F5F0]";
export const groupHint="text-[12px] text-[#77716B] dark:text-[#ABA69F]";
export const inputClass="flex-1 min-w-0 border border-black/[0.11] dark:border-white/[0.14] rounded-lg px-3 py-2 text-[13px] bg-[#FAF9F7] dark:bg-[#242321] text-[#211F1C] dark:text-white";

export function FeedGroups() {
  const value=signal("");
  const editing=signal("");
  const removing=signal("");
  const busy=signal(false);
  const error=signal("");
  function reset(name=""){
    value.set(name);
    editing.set(name);
    removing.set("");
    error.set("");
  }
  async function run(action:()=>Promise<boolean>){
    if(busy())return;
    busy.set(true);
    error.set("");
    try {
      if(await action())reset();
      else error.set("未能保存，请重试");
    } catch { error.set("未能保存，请重试"); }
    finally {busy.set(false);}
  }
  function submit(){
    const name=value().trim();
    if(!name || busy())return;
    if(name===editing())return reset();
    if(feedFolders().includes(name))return error.set("已有这个分组，请换个名称");
    void run(()=>editing()?renameFeedFolder(editing(),name):createFeedFolder(name));
  }
  async function move(name:string,up:boolean){
    if(busy())return;
    busy.set(true);
    error.set("");
    try{feedFolders.set((await sipApi.moveFolder(name,up)).folders);}
    catch{error.set("排序失败，请重试");}
    finally{busy.set(false);}
  }
  return <View class="gap-2.5">
    <If when={!!removing()} else={
      <View class="flex-row items-center gap-2">
        <Input class={inputClass} testID="group-name" placeholder="分组名称" value={value()}
          onChange={e=>{value.set(e.value);error.set("");}} onSubmit={submit}/>
        <If when={!!editing()}><SipButton label="取消" variant="ghost" size="sm" onPress={()=>reset()}/></If>
        <SipButton testID="group-submit" label={()=>editing()?"保存":"新建分组"} size="sm" variant="primary"
          disabled={()=>busy()||!value().trim()} onPress={submit}/>
      </View>
    }>
      <View class="gap-2">
        <Text class={groupTitle+" line-clamp-1"}>删除「{removing()}」？</Text>
        <View class="flex-row items-center gap-2">
          <SipButton label="取消" size="sm" variant="ghost" onPress={()=>reset()}/>
          <If when={!!groupIndex().get(removing())?.feeds.length}>
            <SipButton label="同时取消 RSS 订阅" size="sm" disabled={busy}
              onPress={()=>run(()=>deleteFeedFolder(removing(),true))}/>
          </If>
          <SipButton testID="group-keep" label="仅删分组，保留订阅" size="sm" variant="primary"
            disabled={busy} onPress={()=>run(()=>deleteFeedFolder(removing()))}/>
        </View>
      </View>
    </If>
    <If when={!!error()}><Text class="text-[12px] text-[#BD392A]">{error()}</Text></If>
    <If when={feedFolders().length>0} else={
      <Text class={groupHint}>把文章、视频和播客放进同一组，例如「设计」或「英语」。</Text>
    }>
      <List testID="group-list" each={feedFolders()} estimatedItemSize={41}
        style={{height:Math.min(5,feedFolders().length)*41}} keyExtractor={name=>name}>
        {(name,index)=>{
          const members=()=>groupIndex().get(name());
          const count=()=> (members()?.feeds.length || 0)+(members()?.shows.length || 0);
          return <View class="flex-row items-center gap-2 border-b border-black/[0.05] dark:border-white/[0.08]" style={{height:41}}>
            <Ico icon={Folder} size={14} class="text-[#8B857B]"/>
            <Text class="flex-1 min-w-0 line-clamp-1 text-[13px] font-medium text-[#272520] dark:text-white">{name()}</Text>
            <Text class={groupHint}>{count()} 项</Text>
            <Each of={["up","down"]}>{dir=>{
              const up=()=>dir()==="up";
              const off=()=>busy()||(up()?index()===0:index()===feedFolders().length-1);
              return <View testID={`group-${dir()}-${index()}`} role="button" accessibilityLabel={up()?"上移":"下移"}
                style={{width:24,height:26,opacity:off()?0.25:1,cursor:off()?"default":"pointer"}}
                class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                onPress={()=>{if(!off())void move(name(),up());}}>
                <Ico icon={up()?ChevronUp:ChevronDown} size={14} class="text-[#635F58] dark:text-[#BEBAB0]"/>
              </View>;
            }}</Each>
            <SipButton testID={"group-edit-"+index()} label="改名" size="xs" variant="ghost" disabled={busy} onPress={()=>reset(name())}/>
            <SipButton testID={"group-remove-"+index()} label="删除" size="xs" variant="ghost" disabled={busy}
              onPress={()=>{reset();removing.set(name());}}/>
          </View>;
        }}
      </List>
    </If>
  </View>;
}
