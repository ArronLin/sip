/**
 * [INPUT]: 从 appStore 读取订阅。sipApi 提供本机目录建议、选取和导出。
 * [OUTPUT]: SettingsObsidianSection、LocalFolderDialog 与弹窗开关。
 * [POS]: 发现、订阅设置和侧栏共用本地文件夹流程。确认添加后才读取正文。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  addLocalFolder, editLocalFolder, notify, obsidianSources, selectChannel, unmountObsidianSource,
} from "../store/appStore";
import type { ObsidianSource, SuggestedFolder } from "../types";
import { FolderOpen, FolderPlus, Plus } from "./Icons";
import { SipButton } from "./SipButton";

type Choice = SuggestedFolder & { parent: string };
const visible = signal(false);
const editing = signal<ObsidianSource | null>(null);
const removing = signal(false);
const busy = signal(false);
const searching = signal(false);
const choices = signal<Choice[]>([]);
const path = signal("");
const name = signal("");
const write = signal(false);
const error = signal("");
let request = 0;

export function dismissFolderDialog() {
  if (!visible()) return false;
  if (!busy()) {
    request++;
    visible.set(false);
    choices.set([]);
  }
  return true;
}

export function showFolderDialog(source?: ObsidianSource, remove = false) {
  const id = ++request;
  editing.set(source ?? null);
  removing.set(remove);
  path.set(source?.folderPath ?? "");
  name.set(source?.name ?? "");
  write.set(source?.writebackMode === "managed_block");
  error.set("");
  choices.set([]);
  visible.set(true);
  if (source) return;
  searching.set(true);
  void sipApi.discoverObsidianVaults().then(({vaults}) => {
    if (id !== request) return;
    const connected = obsidianSources();
    choices.set(vaults.flatMap(v => v.suggestedFolders.map(f => ({...f, parent:v.name})))
      .filter(f => !connected.some(s => s.folderPath === f.path || (s.recursive && f.path.startsWith(s.folderPath + "/")))));
  }).catch(() => {}).finally(() => { if (id === request) searching.set(false); });
}

function choose(folder: string) {
  const clean = folder.replace(/\/+$/, "");
  error.set("");
  if (!clean) { error.set("请选择保存文章的文件夹"); return; }
  const existing = obsidianSources().find(s => s.folderPath === clean);
  if (existing) { error.set(`已订阅「${existing.name}」`); return; }
  path.set(clean);
  name.set(clean.split("/").pop() ?? "");
}

async function browse() {
  const id = request;
  try {
    const result = await sipApi.pickLocalFolder("选择保存 Markdown 文章或笔记的文件夹");
    if (id === request && result.path) choose(result.path);
  } catch (e) {
    if (id === request) error.set(String(e));
  }
}

async function save() {
  if (busy()) return;
  busy.set(true);
  error.set("");
  let done = false;
  try {
    const src = editing();
    if (src && removing()) {
      if (!await unmountObsidianSource(src.id)) { error.set("取消订阅失败，请重试"); return; }
    } else if (src) {
      await editLocalFolder({ id:src.id, name:name().trim(), writebackMode:write() ? "managed_block" : "readonly" });
    } else {
      await addLocalFolder(path(), name().trim());
    }
    done = true;
  } catch (e) {
    error.set(String(e));
  } finally {
    busy.set(false);
    if (done) dismissFolderDialog();
  }
}

const title = "text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]";
const hint = "text-[12px] leading-[19px] text-[#706B65] dark:text-[#ADA9A2]";
const row = "flex-row items-center gap-3 py-2.5 border-t border-black/[0.06] dark:border-white/[0.08]";

export function LocalFolderDialog() {
  return (
    <If when={visible()}>
      <Dialog open={true} onOpenChange={e=>{if(!e.open)dismissFolderDialog();}} animation="fade"
        backdropStyle={{backgroundColor:"rgba(18,17,15,0.32)"}} class="flex-1 items-center justify-center">
        <View testID="folder-dialog" style={{width:500,maxWidth:"92%",maxHeight:"90%"}}
          class="bg-white dark:bg-[#1D1B19] rounded-2xl shadow-2xl overflow-hidden p-5 gap-4">
          <Text class="text-[16px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            {removing() ? `取消订阅「${name()}」？` : editing() ? "编辑本地文件夹" : "添加本地文件夹"}
          </Text>
          <If when={removing()}>
            <Text class={hint}>文章将从 Sip 移除。已保存的划线和电脑上的文件会保留。</Text>
          </If>
          <If when={!path()}>
            <Text class={hint}>选择保存 Markdown 文章或笔记的文件夹，例如乔木剪藏的保存位置。Sip 会自动读取其中的文章和划线。</Text>
            <View class="items-start">
              <SipButton label="浏览文件夹…" testID="folder-browse" icon={FolderOpen} onPress={browse} variant="primary"/>
            </View>
            <If when={searching()}><Text class={hint}>正在查找本机的文件夹…</Text></If>
            <If when={choices().length > 0}>
              <Text class={hint}>来自 Obsidian · 选一个文件夹查看详情</Text>
              <Scroll style={{height:Math.min(232, choices().length*60)}}>
                <Each of={choices()}>
                  {(f,index)=>(
                    <View role="button" testID={`folder-suggestion-${index()}`} onPress={()=>choose(f().path)}
                      class={row+" hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"} style={{cursor:"pointer"}}>
                      <View class="flex-1 min-w-0 gap-1">
                        <Text class={title+" line-clamp-1"}>{f().name}</Text>
                        <Text class={hint+" line-clamp-1"}>{f().parent}{f().sample ? `  /  ${f().sample}` : ""}</Text>
                      </View>
                      <Text class={hint}>{f().mdCount>500 ? "500+" : f().mdCount} 篇</Text>
                    </View>
                  )}
                </Each>
              </Scroll>
            </If>
          </If>
          <If when={!!path() && !removing()}>
            <View class="gap-1.5">
              <Text class={hint}>在 Sip 中显示为</Text>
              <Input testID="folder-name" value={name()} placeholder="文件夹名称" onChange={e=>name.set(e.value)}
                class="rounded-lg px-3 py-2 border border-black/[0.15] dark:border-white/[0.16] text-[13px] text-[#181715] dark:text-white"/>
              <Text class={hint}>{path()}</Text>
            </View>
            <If when={!editing()}>
              <Text class={hint}>包含子文件夹。Sip 只读取文件，划线和笔记保存在 Sip 中。</Text>
            </If>
            <If when={editing()}>
              <View class={row}>
                <View class="flex-1 gap-1">
                  <Text class={title}>将笔记写入原文件</Text>
                  <Text class={hint}>开启后，划线、笔记和阅读状态会写入 Markdown 文件。</Text>
                </View>
                <SipButton size="xs" label={()=>write()?"已开启":"已关闭"} variant={()=>write()?"primary":"secondary"} onPress={()=>write.update(v=>!v)}/>
              </View>
            </If>
          </If>
          <If when={!!error()}><Text class="text-[12px] text-[#B91C1C] dark:text-[#FCA5A5]">{error()}</Text></If>
          <View class="flex-row gap-2 justify-end items-center">
            <If when={!editing() && !!path()}>
              <SipButton variant="ghost" label="重选" disabled={busy} onPress={()=>{path.set("");error.set("");}}/>
              <View class="flex-1"/>
            </If>
            <SipButton testID="folder-cancel" variant="ghost" label="取消" onPress={dismissFolderDialog} disabled={busy}/>
            <If when={!!path()}>
              <SipButton testID="folder-confirm" variant="primary" label={()=>removing()?"取消订阅":editing()?"保存":"添加并阅读"}
                loading={busy} loadingLabel="请稍候…" disabled={()=>!removing() && !name().trim()} onPress={save}/>
            </If>
          </View>
        </View>
      </Dialog>
    </If>
  );
}

export function SettingsObsidianSection(props:{compact?:boolean}={}) {
  const exporting = signal(false);
  async function exportNotes() {
    exporting.set(true);
    try {
      const target = await sipApi.pickLocalFolder("选择导出位置，建议使用空文件夹");
      if (!target.path) return;
      const result = await sipApi.exportToObsidianVault({targetDir:target.path, queryDsl:"has:highlights", mode:"highlights"});
      notify(`已导出 ${result.exportedFiles} 篇笔记`);
    } catch(e) { notify(`导出失败：${String(e)}`,"error"); }
    finally { exporting.set(false); }
  }
  return (
    <View class={props.compact?"gap-2":"p-5 gap-3 rounded-2xl bg-white dark:bg-[#1D1B19] border border-black/[0.08] dark:border-white/[0.09]"}>
      <View class="flex-row items-center gap-2">
        <View class="flex-1 gap-1">
          <Text class={title}>本地文件夹</Text>
          <If when={!props.compact}><Text class={hint}>在「订阅」里阅读电脑上的 Markdown 文章和划线。</Text></If>
        </View>
        <SipButton label="添加文件夹" testID="folder-add" icon={Plus} variant="secondary" onPress={()=>showFolderDialog()} />
      </View>
      <Each of={obsidianSources()}>
        {(s,i)=>(
          <View class={row}>
            <View role="button" class="flex-1 min-w-0 gap-1" style={{cursor:"pointer"}}
              onPress={()=>void selectChannel({mode:"obsidian",sourceId:s().id,label:s().name})}>
              <Text class={title+" line-clamp-1"}>{s().name}</Text>
              <Text class={hint+" line-clamp-1"}>{s().fileCount} 篇 · {s().writebackMode==="readonly"?"只读":"会写入原文件"} · {s().folderPath}</Text>
            </View>
            <SipButton testID={`folder-edit-${i()}`} label="编辑" size="xs" variant="secondary" onPress={()=>showFolderDialog(s())}/>
            <SipButton testID={`folder-remove-${i()}`} label="取消订阅" size="xs" variant="ghost" onPress={()=>showFolderDialog(s(),true)}/>
          </View>
        )}
      </Each>
      <If when={!props.compact}>
        <View class="items-start">
          <SipButton label="导出划线和笔记…" icon={FolderPlus} variant="ghost" size="xs" loading={exporting} onPress={exportNotes}/>
        </View>
      </If>
    </View>
  );
}
