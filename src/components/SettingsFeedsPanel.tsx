/**
 * [INPUT]: FeedGroups 编辑分组。appStore 提供全模态订阅与批量更新。sipApi 提供刷新及 OPML。SipDialog 提供统一弹窗壳。
 * [OUTPUT]: SettingsFeedsSection 管理全类型订阅（按类型筛选、改名、移组、批量移动/退订、目录恢复订阅）。FeedGroupDialog 从侧栏打开。
 * [POS]: 两个入口共用跨模态订阅列表和移组菜单。设置页提供多选批量整理、导入与退订。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, computed, List, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { sipApi } from "../api/client";
import {
  batchUpdatePersonalFeeds,
  batchUpdateQiaomuSources,
  deleteMediaShowById,
  deletePersonalFeedById,
  feedFolders,
  mediaShowGroups,
  moveObsidianSourceToFolder,
  notify,
  obsidianSources,
  personalFeeds,
  refreshSingleSource,
  subscribedQiaomuSources,
  subscribedShows,
  subscribeSmart,
  unsubscribedQiaomuSources,
  updateMediaShowMeta,
  updatePersonalFeedMeta,
  updateQiaomuSourceMeta,
} from "../store/appStore";
import type { ObsidianSource } from "../types";
import { Check, ChevronDown, Ico, Plus } from "./Icons";
import { SipButton } from "./SipButton";
import { SipDialog } from "./SipDialog";
import { showFolderDialog } from "./SettingsObsidianPanel";
import { SocialSettingsCard } from "./SocialSettingsCard";
import { FeedGroups, groupDialogOpen, groupTitle, groupHint, inputClass, SubscriptionMark } from "./FeedGroups";

const panel="gap-3 rounded-xl p-5 border border-border bg-card";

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

type UnifiedSubKind = "qiaomu" | "rss" | "social" | "show" | "obsidian";
type SubFilterTab = "all" | UnifiedSubKind | "unsubscribed";

interface UnifiedSubRow {
  key: string;
  kind: UnifiedSubKind;
  id: string;
  title: string;
  originalName?: string;
  group: string;
  subscribed: boolean;
  cover?: string | null;
  detail: string;
  url: string;
  rawObsidian?: ObsidianSource;
}

function SubscriptionList(p:{compact?:boolean}){
  const search=signal("");
  const kindTab=signal<SubFilterTab>("all");
  const selectedKeys=signal<string[]>([]);
  const editing=signal("");
  const title=signal("");
  const removing=signal("");
  const refreshing=signal("");
  const batchBusy=signal(false);

  const subscribedRows=computed<UnifiedSubRow[]>(()=>{
    const qm=subscribedQiaomuSources().map(s=>({
      key:"qiaomu:"+s.id,
      kind:"qiaomu" as const,
      id:s.id,
      title:s.name,
      originalName:s.originalName||s.name,
      group:(s.groupName||"").trim(),
      subscribed:true,
      cover:"",
      detail:`乔木精选 · ${s.divider}`,
      url:s.siteUrl||"",
    }));
    const rss=personalFeeds().filter(f=>f.feedKind!=="social").map(f=>({
      key:"rss:"+f.id,
      kind:"rss" as const,
      id:f.id,
      title:f.title,
      group:(f.groupName||"").trim(),
      subscribed:true,
      cover:"",
      detail:f.lastError?"刷新失败":`RSS · ${(f.siteUrl||f.url).replace(/^https?:\/\//,"").split("/")[0]}`,
      url:f.url,
    }));
    const soc=personalFeeds().filter(f=>f.feedKind==="social").map(f=>({
      key:"social:"+f.id,
      kind:"social" as const,
      id:f.id,
      title:f.title,
      group:(f.groupName||"").trim(),
      subscribed:true,
      cover:f.avatarUrl||"",
      detail:`动态 · ${f.platform||"social"}${f.handle?` (${f.handle})`:""}`,
      url:f.siteUrl||f.url,
    }));
    const groups=mediaShowGroups();
    const shows=subscribedShows().map(s=>({
      key:"show:"+s.id,
      kind:"show" as const,
      id:s.id,
      title:s.title,
      group:(groups[s.id]||"").trim(),
      subscribed:true,
      cover:s.cover||"",
      detail:s.kind==="youtube"?"音视频 · YouTube":"音视频 · 播客",
      url:s.link||s.feedUrl||"",
    }));
    const obs=obsidianSources().map(o=>({
      key:"obsidian:"+o.id,
      kind:"obsidian" as const,
      id:o.id,
      title:o.name,
      group:(o.groupName||"").trim(),
      subscribed:true,
      cover:"",
      detail:`本地文件夹 · ${o.fileCount} 篇`,
      url:"",
      rawObsidian:o,
    }));
    return [...qm,...rss,...soc,...shows,...obs];
  });

  const unsubRows=computed<UnifiedSubRow[]>(()=>
    unsubscribedQiaomuSources().map(s=>({
      key:"qiaomu:"+s.id,
      kind:"qiaomu" as const,
      id:s.id,
      title:s.name,
      originalName:s.originalName||s.name,
      group:(s.groupName||"").trim(),
      subscribed:false,
      cover:"",
      detail:`未订阅精选 · ${s.divider}`,
      url:s.siteUrl||"",
    }))
  );

  const tabCounts=computed(()=>{
    const list=subscribedRows();
    return {
      all:list.length,
      qiaomu:list.filter(r=>r.kind==="qiaomu").length,
      rss:list.filter(r=>r.kind==="rss").length,
      social:list.filter(r=>r.kind==="social").length,
      show:list.filter(r=>r.kind==="show").length,
      obsidian:list.filter(r=>r.kind==="obsidian").length,
      unsubscribed:unsubRows().length,
    };
  });

  const filtered=computed(()=>{
    const tab=p.compact?"all":kindTab();
    const base=tab==="unsubscribed"
      ? unsubRows()
      : tab==="all"
        ? subscribedRows()
        : subscribedRows().filter(r=>r.kind===tab);
    const q=search().trim().toLowerCase();
    return q
      ? base.filter(r=>[r.title,r.group||"未分组",r.url,r.detail].some(s=>s.toLowerCase().includes(q)))
      : base;
  });

  const selectedSet=computed(()=>new Set(selectedKeys()));

  function toggleSelect(key:string){
    selectedKeys.update(prev=>prev.includes(key)?prev.filter(k=>k!==key):[...prev,key]);
  }

  function selectAllVisible(){
    selectedKeys.set(filtered().map(r=>r.key));
  }

  async function moveRowToGroup(r:UnifiedSubRow,name:string){
    if(r.kind==="qiaomu") await updateQiaomuSourceMeta(r.id,{group:name});
    else if(r.kind==="rss"||r.kind==="social") await updatePersonalFeedMeta(r.id,r.title,name);
    else if(r.kind==="show") await updateMediaShowMeta(r.id,{group:name});
    else if(r.kind==="obsidian") await moveObsidianSourceToFolder(r.id,name);
  }

  async function runBatchMove(group:string){
    const chosen=filtered().filter(r=>selectedSet().has(r.key));
    if(chosen.length===0||batchBusy())return;
    batchBusy.set(true);
    try{
      const qmIds=chosen.filter(r=>r.kind==="qiaomu").map(r=>r.id);
      const pfIds=chosen.filter(r=>r.kind==="rss"||r.kind==="social").map(r=>r.id);
      const showIds=chosen.filter(r=>r.kind==="show").map(r=>r.id);
      const obsIds=chosen.filter(r=>r.kind==="obsidian").map(r=>r.id);
      if(qmIds.length>0) await batchUpdateQiaomuSources(qmIds,{group});
      if(pfIds.length>0) await batchUpdatePersonalFeeds(pfIds,{group});
      for(const id of showIds) await updateMediaShowMeta(id,{group});
      for(const id of obsIds) await moveObsidianSourceToFolder(id,group);
      selectedKeys.set([]);
    } finally {
      batchBusy.set(false);
    }
  }

  async function runBatchSubscribe(subscribe:boolean){
    const chosen=filtered().filter(r=>selectedSet().has(r.key));
    if(chosen.length===0||batchBusy())return;
    batchBusy.set(true);
    try{
      const qmIds=chosen.filter(r=>r.kind==="qiaomu").map(r=>r.id);
      const pfIds=chosen.filter(r=>r.kind==="rss"||r.kind==="social").map(r=>r.id);
      const showIds=chosen.filter(r=>r.kind==="show").map(r=>r.id);
      if(qmIds.length>0) await batchUpdateQiaomuSources(qmIds,{subscribed:subscribe});
      if(!subscribe){
        if(pfIds.length>0) await batchUpdatePersonalFeeds(pfIds,{delete:true});
        for(const id of showIds) await deleteMediaShowById(id);
      }
      selectedKeys.set([]);
    } finally {
      batchBusy.set(false);
    }
  }

  async function refreshRow(r:UnifiedSubRow){
    if(refreshing())return;
    refreshing.set(r.key);
    try{await refreshSingleSource(r.kind,r.id,r.title);}
    finally{refreshing.set("");}
  }

  function openBatchMoveMenu(){
    const items:MenuItem[]=["",...feedFolders()].map(name=>({
      label:name?`移至「${name}」`:"移出分组（未分组）",
      onSelect:()=>void runBatchMove(name),
    }));
    void Menu.popup(items);
  }

  return <View class="gap-2.5">
    <View class="flex-row gap-3 items-center">
      <Text class={groupTitle}>我的订阅 · {subscribedRows().length}</Text>
      <Input class={inputClass} testID="subscription-search" value={search()} placeholder="搜索名称、网址或分组"
        onChange={e=>{search.set(e.value);editing.set("");removing.set("");}}/>
    </View>
    <If when={!p.compact}>
      <View class="flex-row flex-wrap items-center gap-1.5">
        <Each of={[
          {id:"all" as SubFilterTab,label:`全部 (${tabCounts().all})`},
          {id:"qiaomu" as SubFilterTab,label:`乔木精选 (${tabCounts().qiaomu})`},
          {id:"rss" as SubFilterTab,label:`RSS (${tabCounts().rss})`},
          {id:"social" as SubFilterTab,label:`动态 (${tabCounts().social})`},
          {id:"show" as SubFilterTab,label:`音视频 (${tabCounts().show})`},
          {id:"obsidian" as SubFilterTab,label:`文件夹 (${tabCounts().obsidian})`},
          {id:"unsubscribed" as SubFilterTab,label:`目录未订阅 (${tabCounts().unsubscribed})`},
        ]}>
          {tab=>{
            const active=()=>kindTab()===tab().id;
            return <View
              testID={`sub-filter-${tab().id}`}
              onPress={()=>{kindTab.set(tab().id);selectedKeys.set([]);editing.set("");removing.set("");}}
              role="button"
              style={{cursor:"pointer"}}
              class={active()
                ? "rounded-full border border-transparent bg-primary px-2.5 py-1 items-center justify-center"
                : "rounded-full border border-border bg-secondary hover:bg-accent px-2.5 py-1 items-center justify-center"}
            >
              <Text class={active()?"text-[11px] font-medium text-primary-foreground":"text-[11px] text-muted-foreground"}>
                {tab().label}
              </Text>
            </View>;
          }}
        </Each>
      </View>
      <If when={selectedKeys().length>0}>
        <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary px-3 py-2">
          <View class="flex-row items-center gap-2">
            <Text class="text-[12px] font-medium text-foreground">已选 {selectedKeys().length} 项</Text>
            <SipButton size="xs" variant="ghost" label="全选当前" onPress={selectAllVisible}/>
            <SipButton size="xs" variant="ghost" label="清空" onPress={()=>selectedKeys.set([])}/>
          </View>
          <View class="flex-row items-center gap-1.5">
            <If when={kindTab()==="unsubscribed"} else={
              <>
                <SipButton size="xs" variant="secondary" icon={ChevronDown} label="批量移至分组" loading={batchBusy} onPress={openBatchMoveMenu}/>
                <SipButton testID="sub-batch-unsubscribe" size="xs" variant="ghost" label="批量取消订阅" loading={batchBusy} onPress={()=>void runBatchSubscribe(false)}/>
              </>
            }>
              <SipButton testID="sub-batch-subscribe" size="xs" variant="primary" label="批量订阅" loading={batchBusy} onPress={()=>void runBatchSubscribe(true)}/>
            </If>
          </View>
        </View>
      </If>
    </If>
    <If when={filtered().length>0} else={<Text class={groupHint}>{search().trim()?"未找到订阅":kindTab()==="unsubscribed"?"全部乔木精选源均已订阅":"到「探索发现」添加订阅"}</Text>}>
      <List each={filtered()} estimatedItemSize={48} keyExtractor={row=>row.key}
        style={{height:Math.min(7,filtered().length)*48}}>
        {item=>{
          function save(){
            const r=item();
            const next=title().trim();
            if(!next)return;
            editing.set("");
            if(r.kind==="qiaomu") void updateQiaomuSourceMeta(r.id,{name:next});
            else if(r.kind==="rss"||r.kind==="social") void updatePersonalFeedMeta(r.id,next,r.group);
            else if(r.kind==="show") void updateMediaShowMeta(r.id,{title:next});
          }
          function more(){
            const r=item();
            const items:MenuItem[]=[];
            items.push(
              {label:"改名",onSelect:()=>{
                if(r.kind==="obsidian"&&r.rawObsidian){
                  showFolderDialog(r.rawObsidian);
                }else{
                  removing.set("");title.set(r.title);editing.set(r.key);
                }
              }},
              ...(r.kind==="qiaomu"&&r.originalName&&r.originalName!==r.title
                ? [{label:"恢复原名",onSelect:()=>void updateQiaomuSourceMeta(r.id,{name:""})}]
                : []),
              {label:"立即刷新",onSelect:()=>void refreshRow(r)},
              {type:"separator"}
            );
            items.push({label:"取消订阅…",onSelect:()=>{
              if(r.kind==="obsidian"&&r.rawObsidian){
                showFolderDialog(r.rawObsidian,true);
              }else{
                editing.set("");removing.set(r.key);
              }
            }});
            void Menu.popup(items);
          }
          const isChecked=()=>selectedSet().has(item().key);
          return <View style={{height:48}} class="flex-row gap-2.5 items-center border-b border-border">
            <If when={!p.compact}>
              <View
                testID={`sub-check-${item().key}`}
                onPress={()=>toggleSelect(item().key)}
                role="button"
                style={{width:16,height:16,cursor:"pointer",flexShrink:0}}
                class={isChecked()
                  ? "rounded border border-transparent bg-primary items-center justify-center"
                  : "rounded border border-border bg-card hover:bg-accent items-center justify-center"}
              >
                <If when={isChecked()}>
                  <Ico icon={Check} size={11} class="text-primary-foreground"/>
                </If>
              </View>
            </If>
            <SubscriptionMark id={item().id} title={item().title} cover={item().cover} size={26}/>
            <If when={editing()===item().key} else={
              <>
                <View class="flex-1 min-w-0">
                  <Text class="text-[13px] line-clamp-1 text-foreground">{item().title}</Text>
                  <Text class={groupHint+" line-clamp-1"}>{refreshing()===item().key?"刷新中…":item().detail}</Text>
                </View>
                <If when={removing()===item().key} else={
                  <If when={item().subscribed} else={
                    <SipButton testID={`sub-restore-${item().id}`} size="xs" variant="primary" label="订阅" onPress={()=>void updateQiaomuSourceMeta(item().id,{subscribed:true})}/>
                  }>
                    <GroupPicker current={item().group} select={name=>void moveRowToGroup(item(),name)}/>
                    <If when={!p.compact}>
                      <SipButton testID={`sub-more-${item().key}`} size="xs" variant="ghost" label="更多" onPress={more}/>
                    </If>
                  </If>
                }>
                  <SipButton size="xs" variant="ghost" label="保留" onPress={()=>removing.set("")}/>
                  <SipButton testID={`sub-confirm-remove-${item().key}`} size="xs" label="确认取消订阅" onPress={()=>{
                    const r=item();
                    removing.set("");
                    if(r.kind==="qiaomu") void updateQiaomuSourceMeta(r.id,{subscribed:false});
                    else if(r.kind==="rss"||r.kind==="social") void deletePersonalFeedById(r.id);
                    else if(r.kind==="show") void deleteMediaShowById(r.id);
                  }}/>
                </If>
              </>
            }>
              <Input testID="sub-rename-input" class={inputClass} value={title()} autoFocus onChange={e=>title.set(e.value)} onSubmit={save}/>
              <SipButton size="xs" label="取消" variant="ghost" onPress={()=>editing.set("")}/>
              <SipButton testID="sub-rename-save" size="xs" label="保存" disabled={()=>!title().trim()} onPress={save}/>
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
    return <SipDialog
      width={548}
      maxWidth="94%"
      testID="feed-groups-dialog"
      closeTestID="group-done"
      closeLabel="关闭分组"
      onClose={()=>groupDialogOpen.set(false)}
      titleLeading={
        <View class="flex-row items-center gap-1">
          <SipButton label="管理分组" size="sm" variant={()=>moving()?"ghost":"primary"} onPress={()=>moving.set(false)}/>
          <SipButton testID="group-move" label="移动订阅" size="sm" variant={()=>moving()?"primary":"ghost"} onPress={()=>moving.set(true)}/>
        </View>
      }
    >
      <If when={moving()} else={<FeedGroups/>}><SubscriptionList compact/></If>
    </SipDialog>;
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
