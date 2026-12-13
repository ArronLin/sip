/**
 * [INPUT]: 读取播放器时间、音量与速率。Popup 挂在窗口根层。
 * [OUTPUT]: RateMenu、VolumeMenu 和 SeekBar。拖动只在松开时定位一次。
 * [POS]: 节目和精读共用速率菜单。调用方分别保存播放倍速和朗读语速。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, PanResponder, signal, Text, View } from "nsh";
import { Check, Ico, Volume2, VolumeX } from "./Icons";
import { Popup, popupAnchor } from "./Popup";

export const MEDIA_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const READ_RATES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

export function RateMenu(p:{
  rate:()=>number; change:(rate:number)=>void; reading?:boolean; cinema?:boolean;
  onOpen?:(value:boolean)=>void;
}){
  const anchor=popupAnchor();
  const open=signal(false);
  const id=p.reading?"read-rate":"media-rate";
  const rates=[...(p.reading?READ_RATES:MEDIA_RATES)].reverse();
  function show(next:boolean){open.set(next);p.onOpen?.(next);}
  cleanup(()=>{if(open())p.onOpen?.(false);});
  return <>
    <View testID={id} ref={anchor.ref} role="button" tooltip={p.reading?"朗读语速":"播放速度"}
      onPress={()=>show(!open())}
      class={p.cinema?"rounded-md border border-white/20 px-2 py-1":"rounded-md border border-[#E2DFD7] dark:border-[#343331] bg-white dark:bg-[#1C1B18] px-2 py-1"}>
      <Text class={p.cinema?"text-[11px] font-mono text-white":"text-[11px] font-mono text-[#4A4741] dark:text-[#C5C0B6]"}>{p.rate()}×</Text>
    </View>
    <If when={open()}>
      <Popup anchor={anchor} above={!p.reading} align="end" close={()=>show(false)}>
        <View class="w-[114px] rounded-xl bg-white dark:bg-[#232220] shadow-lg border border-black/10 dark:border-white/10 p-1">
          <Each of={rates}>{r=>
            <View testID={id+"-"+r()} role="button" onPress={()=>{show(false);p.change(r());}}
              class={p.rate()===r()?"rounded-lg h-8 flex-row items-center px-3 justify-between bg-[#ED701B]/10":"rounded-lg h-8 flex-row items-center px-3 justify-between hover:bg-black/5 dark:hover:bg-white/10"}>
              <Text class={p.rate()===r()?"text-[13px] text-[#AF490C] dark:text-[#FFA45C] font-semibold":"text-[13px] text-[#353330] dark:text-[#EAE7E1]"}>{r()===1?"正常":r()+"×"}</Text>
              <If when={p.rate()===r()}><Ico icon={Check} size={13} class="text-[#BF520F] dark:text-[#FFA45C]"/></If>
            </View>
          }</Each>
        </View>
      </Popup>
    </If>
  </>;
}

export function VolumeMenu(p:{level:()=>number; toggle:()=>void; cinema?:boolean}){
  return <View testID="media-mute" role="button" tooltip={p.level()?"静音 (M)":"取消静音 (M)"} onPress={p.toggle} class="px-1 py-1">
    <Ico icon={p.level()?Volume2:VolumeX} size={15} class={p.cinema?"text-white":"text-[#6E6B65] dark:text-[#B7B4AD]"}/>
  </View>;
}

export function SeekBar(p:{fraction:()=>number;seek:(fraction:number)=>void;cinema?:boolean;resize:(width:number)=>void;drag:(fraction:number|null)=>void}){
  const drag=signal<number|null>(null);
  let width=0, start=0;
  const preview=(x:number|null)=>{
    const pos=x===null || !width ? null : Math.min(1,Math.max(0,x/width));
    drag.set(pos);
    p.drag(pos);
  };
  const pan=PanResponder.create({
    onStartShouldSetPanResponder:()=>true,
    onPanResponderGrant:e=>{start=e.nativeEvent.locationX;preview(start);},
    onPanResponderMove:(_,g)=>preview(start+g.dx),
    onPanResponderRelease:()=>{const pos=drag();preview(null);if(pos!==null)p.seek(pos);},
    onPanResponderTerminate:()=>preview(null),
  });
  cleanup(()=>{if(drag()!==null)preview(null);});
  return <View testID="media-seek" {...pan.panHandlers}
    onLayout={e=>{width=e.bounds.size.width;if(width>0)p.resize(width);}} class="py-1.5 justify-center">
    <View class={p.cinema?"h-1.5 rounded-full bg-white/20 overflow-hidden":"h-1.5 rounded-full bg-[#E5E2DA] dark:bg-[#2A2825] overflow-hidden"}>
      <View class="h-full rounded-full bg-[#E96F1A] dark:bg-[#F59E0B]" style={{width:`${100*(drag()??p.fraction())}%`}}/>
    </View>
  </View>;
}
