/**
 * [INPUT]: 触发按钮的原生 ViewRef、关闭动作和内容。
 * [OUTPUT]: popupAnchor 记录按钮，Popup 在根层按指定边缘对齐菜单和拦截层。
 * [POS]: 工具栏、侧栏和滚动列表共用。弹层脱离父级裁剪和列表的绘制顺序。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Overlay, View, type ViewRef } from "nsh";
import type { JSX } from "nsh/jsx-runtime";

export function popupAnchor(){
  let node:ViewRef|null=null;
  return {ref:(r:ViewRef)=>{node=r;},current:()=>node};
}

export function Popup(p:{anchor:ReturnType<typeof popupAnchor>;close:()=>void;above?:boolean;align?:"start"|"end";children?:JSX.Element}){
  return <>
    <Overlay class="absolute inset-0">
      <View testID="popup-dismiss" class="flex-1" role="button" onPress={p.close}/>
    </Overlay>
    <Overlay anchor={p.anchor.current()} placement={p.above?"top":"bottom"} align={p.align??(p.above?"start":"end")}
      margin={10} offset={7} onCancel={p.close}>
      <View testID="popup-content" onPress={()=>{}}>{p.children}</View>
    </Overlay>
  </>;
}
