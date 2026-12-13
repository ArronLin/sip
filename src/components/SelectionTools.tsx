/**
 * [INPUT]: Storage 保存工具偏好。sipApi.bookLookup 翻译用户选中的文字。
 * [OUTPUT]: 三项选区偏好和 SelectionTranslation 弹窗。
 * [POS]: 文章、电子书和字幕共享开关。译文只在当前弹窗中显示。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, Scroll, signal, Storage, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import { SipButton } from "./SipButton";

function preference(key:string) {
  const enabled = signal(true);
  let changed = false;
  void Storage.getItem(key).then(v => {
    if (!changed) enabled.set(v !== "off");
  }).catch(()=>{});
  function toggle() {
    changed = true;
    enabled.update(v=>!v);
    void Storage.setItem(key, enabled() ? "on" : "off").catch(()=>notify("无法保存选区偏好","error"));
  }
  return { enabled, toggle };
}

export const lookupTool = preference("reading.wordCards");
export const translateTool = preference("reading.selectionTranslation");
export const posterTool = preference("reading.selectionPoster");

const original = signal("");
const translation = signal("");
const pending = signal(false);
let version = 0;
export const translatingSelection = () => !!original();

export function closeTranslation() {
  if (!original()) return false;
  ++version;
  original.set("");
  pending.set(false);
  return true;
}

export async function translateSelection(value:string, existing?:string|null) {
  const text = value.trim();
  if (!text || !translateTool.enabled()) return;
  const ticket = ++version;
  original.set(text);
  translation.set(existing?.trim() || "");
  pending.set(!translation());
  if (!pending()) return;
  try {
    const result = await sipApi.bookLookup({text, target:"zh-CN", engine:"google", translateOnly:true});
    if(ticket === version) translation.set(result.translation || result.meaning || "");
  } catch {
    // 保留原文，让用户原地重试。
  } finally {
    if(ticket === version) pending.set(false);
  }
}

export function SelectionTranslation() {
  return <If when={translatingSelection()}>
    <Dialog open={true} onOpenChange={e=>{if(!e.open)closeTranslation();}} animation="fade"
      backdropStyle={{backgroundColor:"rgba(18,17,15,0.26)"}} class="flex-1 items-center justify-center">
      <View testID="selection-translation" style={{width:480,maxWidth:"92%",maxHeight:"90%"}}
        class="bg-white dark:bg-[#1D1B19] rounded-2xl shadow-xl p-5 gap-4">
        <Text class="text-[16px] font-semibold text-[#181715] dark:text-white">选文翻译</Text>
        <Scroll style={{height:Math.min(330,120+Math.ceil((original().length+translation().length)/32)*23)}}>
          <View selectable class="gap-3">
            <Text class="text-[14px] leading-[22px] text-[#706B65] dark:text-[#ADA9A2]">{original()}</Text>
            <Text class="text-[17px] leading-[27px] text-[#24211E] dark:text-[#F5F4F0]">
              {pending() ? "正在翻译…" : translation() || "暂时无法翻译，请重试。"}
            </Text>
          </View>
        </Scroll>
        <View class="flex-row items-center justify-end gap-2">
          <SipButton testID="translation-close" label="关闭" variant="ghost" onPress={closeTranslation}/>
          <If when={!pending()}>
            <SipButton label={()=>translation()?"复制译文":"重试"} onPress={async()=>{
              if(!translation()) return translateSelection(original());
              try {await Clipboard.write({text:translation()});notify("已复制译文");}
              catch {notify("无法复制译文","error");}
            }}/>
          </If>
        </View>
      </View>
    </Dialog>
  </If>;
}
