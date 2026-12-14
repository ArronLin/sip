/**
 * [INPUT]: FeedGroups 编辑分组。appStore 提供订阅。sipApi 提供刷新及 OPML。
 * [OUTPUT]: SettingsFeedsSection 管理订阅。FeedGroupDialog 从侧栏打开。
 * [POS]: 两个入口共用列表和移组菜单。仅设置页提供导入与退订。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, computed, List, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { sipApi } from "../api/client";
import {
  deleteMediaShowById, deletePersonalFeedById, feedFolders, mediaShowGroups,
  moveMediaShowToFolder, notify, personalFeeds, subscribedShows, subscribeSmart, updatePersonalFeedMeta,
} from "../store/appStore";
import { ChevronDown, Plus } from "./Icons";
import { SipButton } from "./SipButton";
import { SocialSettingsCard } from "./SocialSettingsCard";
import { FeedGroups, groupDialogOpen, groupTitle, groupHint, inputClass, SubscriptionMark } from "./FeedGroups";

const panel="gap-3 rounded-xl p-5 border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#1C1B19]";

function GroupPicker(p:{current:string; select:(name:string)=>void}){
  function choose(){
    const items:MenuItem[]=["",...feedFolders()].map(name=>({
      label:name||"未分组", checked:name===p.current,
      onSelect:()=>{if(name!==p.current)p.select(name);}
    }));
    void Menu.popup(items);
  }
  return <SipButton size="xs" variant="secondary" icon={ChevronDown}
    label={()=>Array.from(p.current).length>10?Array.from(p.current).slice(0,9).join("")+"…":p.current||"未分组"}
    onPress={choose}/>;
}

function SubscriptionList(p:{compact?:boolean}){
  const search=signal("");
  const editing=signal("");
  const title=signal("");
  const removing=signal("");
  const refreshing=signal("");
  const rows=computed(()=>{
    const feeds=personalFeeds().map(f=>({
      key:"rss:"+f.id,id:f.id,title:f.title,group:f.groupName||"",rss:true,cover:"",
      detail:f.lastError?"刷新失败":(f.siteUrl||f.url).replace(/^https?:\/\//,"").split("/")[0],
      url:f.url,
    }));
    const groups=mediaShowGroups();
    const shows=subscribedShows().map(s=>({
      key:"show:"+s.id,id:s.id,title:s.title,group:groups[s.id]||"",rss:false,cover:s.cover||"",
      detail:s.kind==="youtube"?"视频":"播客",url:"",
    }));
    return [...feeds,...shows];
  });
  const filtered=computed(()=>{
    const q=search().trim().toLowerCase();
    return q?rows().filter(r=>[r.title,r.group||"未分组",r.url,r.detail].some(s=>s.toLowerCase().includes(q))):rows();
  });
  async function refresh(id:string){
    if(refreshing())return;
    refreshing.set(id);
    try{const result=await sipApi.refreshPersonal(id);notify(`已更新 ${result.count??0} 篇`);}
    catch(e){notify(`刷新失败：${String(e)}`,"error");}
    finally{refreshing.set("");}
  }
  return <View class="gap-2">
    <View class="flex-row gap-3 items-center">
      <Text class={groupTitle}>我的订阅 · {rows().length}</Text>
      <Input class={inputClass} testID="subscription-search" value={search()} placeholder="搜索名称、网址或分组"
        onChange={e=>{search.set(e.value);editing.set("");removing.set("");}}/>
    </View>
    <If when={filtered().length>0} else={<Text class={groupHint}>{search().trim()?"未找到订阅":"到「探索发现」添加订阅"}</Text>}>
      <List each={filtered()} estimatedItemSize={48} keyExtractor={row=>row.key}
        style={{height:Math.min(6,filtered().length)*48}}>
        {item=>{
          function save(){
            const r=item();
            if(!title().trim())return;
            editing.set("");
            void updatePersonalFeedMeta(r.id,title().trim(),r.group);
          }
          function more(){
            const r=item();
            const items:MenuItem[]=[];
            if(r.rss)items.push(
              {label:"改名",onSelect:()=>{removing.set("");title.set(r.title);editing.set(r.key);}},
              {label:"刷新",onSelect:()=>void refresh(r.id)},
              {type:"separator"}
            );
            items.push({label:"取消订阅…",onSelect:()=>{editing.set("");removing.set(r.key);}});
            void Menu.popup(items);
          }
          return <View style={{height:48}} class="flex-row gap-2.5 items-center border-b border-black/[0.05] dark:border-white/[0.08]">
            <SubscriptionMark id={item().id} title={item().title} cover={item().cover} size={26}/>
            <If when={editing()===item().key} else={
              <>
                <View class="flex-1 min-w-0">
                  <Text class="text-[13px] line-clamp-1 text-[#272520] dark:text-white">{item().title}</Text>
                  <Text class={groupHint+" line-clamp-1"}>{refreshing()===item().id?"刷新中…":item().detail}</Text>
                </View>
                <If when={removing()===item().key} else={
                  <>
                    <GroupPicker current={item().group} select={name=>{
                      const r=item();
                      if(r.rss)void updatePersonalFeedMeta(r.id,r.title,name);
                      else void moveMediaShowToFolder(r.id,name);
                    }}/>
                    <If when={!p.compact}><SipButton size="xs" variant="ghost" label="更多" onPress={more}/></If>
                  </>
                }>
                  <SipButton size="xs" variant="ghost" label="保留" onPress={()=>removing.set("")}/>
                  <SipButton size="xs" label="确认取消订阅" onPress={()=>{
                    const r=item();
                    removing.set("");
                    if(r.rss)void deletePersonalFeedById(r.id);
                    else void deleteMediaShowById(r.id);
                  }}/>
                </If>
              </>
            }>
              <Input class={inputClass} value={title()} onChange={e=>title.set(e.value)} onSubmit={save}/>
              <SipButton size="xs" label="取消" variant="ghost" onPress={()=>editing.set("")}/>
              <SipButton size="xs" label="保存" disabled={()=>!title().trim()} onPress={save}/>
            </If>
          </View>;
        }}
      </List>
    </If>
  </View>;
}

export function FeedGroupDialog(){
  const moving=signal(false);
  return <If when={groupDialogOpen()}>{()=>{
    moving.set(false);
    return <Dialog open={true} onOpenChange={e=>{if(!e.open)groupDialogOpen.set(false);}} animation="fade"
      backdropStyle={{backgroundColor:"rgba(18,17,15,0.32)"}} class="flex-1 items-center justify-center">
      <View class="absolute inset-0" role="button" accessibilityLabel="关闭分组" onPress={()=>groupDialogOpen.set(false)}/>
      <View onPress={()=>{}} testID="feed-groups-dialog" class={panel+" rounded-2xl gap-4"} style={{width:548,maxWidth:"94%"}}>
        <View class="flex-row items-center justify-between">
          <View class="flex-row items-center gap-1">
            <SipButton label="管理分组" size="sm" variant={()=>moving()?"ghost":"primary"} onPress={()=>moving.set(false)}/>
            <SipButton testID="group-move" label="移动订阅" size="sm" variant={()=>moving()?"primary":"ghost"} onPress={()=>moving.set(true)}/>
          </View>
          <SipButton label="完成" size="sm" variant="ghost" testID="group-done" onPress={()=>groupDialogOpen.set(false)}/>
        </View>
        <If when={moving()} else={<FeedGroups/>}><SubscriptionList compact/></If>
      </View>
    </Dialog>;
  }}</If>;
}

export function SettingsFeedsSection(){
  const newFeedUrl=signal("");
  const newFeedGroup=signal("");
  const addingFeed=signal(false);
  const opmlOpen=signal(false);
  const opmlXml=signal("");
  const importingOpml=signal(false);
  const selected=()=>feedFolders().includes(newFeedGroup())?newFeedGroup():"";

  async function handleAddFeed() {
    const url = newFeedUrl().trim();
    if (!url || addingFeed()) return;
    addingFeed.set(true);
    try {
      await subscribeSmart(url, "rss", selected() || undefined, false);
      newFeedUrl.set("");
    } catch (e) {
      notify(`添加失败：${String(e)}`, "error");
    } finally {
      addingFeed.set(false);
    }
  }

  async function handleExportOpml() {
    try {
      const { xml } = await sipApi.exportOpml();
      await Clipboard.write({ text: xml });
      notify("已复制 OPML");
    } catch (e) {
      notify(`导出失败：${String(e)}`, "error");
    }
  }

  async function handleImportOpml() {
    const xml = opmlXml().trim();
    if (!xml || importingOpml()) return;
    importingOpml.set(true);
    try {
      const res = await sipApi.importOpml(xml);
      personalFeeds.set(res.personalFeeds);
      const { folders } = await sipApi.listFolders();
      feedFolders.set(folders);
      opmlXml.set("");
      opmlOpen.set(false);
      notify(`已导入 ${res.added} 个 RSS 订阅源`);
    } catch (e) {
      notify(`OPML 导入失败：${String(e)}`, "error");
    } finally {
      importingOpml.set(false);
    }
  }

  return <View class="gap-4">
    <SocialSettingsCard />
    <View class={panel}>
      <Text class={groupTitle}>订阅分组</Text>
      <FeedGroups/>
    </View>
    <View class={panel}><SubscriptionList/></View>
    <View class={panel}>
      <View class="flex-row items-center justify-between">
        <Text class={groupTitle}>添加 RSS</Text>
        <View class="flex-row items-center gap-2">
          <SipButton size="xs" variant="ghost" label="导入 OPML" onPress={()=>opmlOpen.set(true)}/>
          <SipButton size="xs" variant="ghost" label="复制 OPML" onPress={handleExportOpml}/>
        </View>
      </View>
      <View class="flex-row items-center gap-2">
        <Input class={inputClass} value={newFeedUrl()} placeholder="粘贴 RSS 地址" onChange={e=>newFeedUrl.set(e.value)} onSubmit={handleAddFeed}/>
        <GroupPicker current={selected()} select={name=>newFeedGroup.set(name)}/>
        <SipButton size="sm" variant="primary" icon={Plus} label="添加" onPress={handleAddFeed} loading={addingFeed} disabled={()=>!newFeedUrl().trim()}/>
      </View>
      <If when={opmlOpen()}>
        <Input class={inputClass} multiline style={{minHeight:80}} placeholder="粘贴 OPML 内容" value={opmlXml()} onChange={e=>opmlXml.set(e.value)}/>
        <View class="flex-row gap-2 justify-end">
          <SipButton size="sm" variant="ghost" label="取消" onPress={()=>opmlOpen.set(false)}/>
          <SipButton size="sm" label="导入" loading={importingOpml} disabled={()=>!opmlXml().trim()} onPress={handleImportOpml}/>
        </View>
      </If>
    </View>
  </View>;
}
