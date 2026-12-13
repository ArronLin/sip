/**
 * [INPUT]: EpisodeDetail 的字幕、翻译、时间校准和节目简介。
 * [OUTPUT]: 提供播放器时间、搜索、章节、漏译与四种文本导出。
 * [POS]: 两种字幕布局和播放器共享同一套时间规则。原始时间用于保存。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type {EpisodeDetail, TranscriptSegment} from "../types";
import {signal} from "nsh";

export type Chapter={start:number;title:string};
export type Piece={refStart:number;refEnd:number;playStart:number};
export type Timing={revision:string;audioPath?:string;map?:{pieces:Piece[];method:string}|null;offset?:number|null;chapters?:Chapter[]|null};
export type OutputFormat="txt"|"md"|"srt"|"vtt";
export type Display="orig"|"zh"|"both";
export const findTick=signal(0);
export const loopLine=signal<number|null>(null);
export const shadowMode=signal(false);
export const playhead=signal(0);
export const sleepUntil=signal(0);
export const upNext=signal<{id:string;title:string}[]>([]);
export function enqueue(item:{id:string;title:string},first=false) {
  const rest=upNext().filter(e=>e.id!==item.id);
  upNext.set(first?[item,...rest]:[...rest,item]);
}
export function playbackTime(at:number,t?:Timing){
  const pieces=t?.map?.pieces??[];
  const offset=t?.offset??0;
  const last=pieces[pieces.length-1];
  if(!last)return Math.max(0,at+offset);
  for(let i=0;i<pieces.length;i++){
    const p=pieces[i];
    if(at<p.refEnd)return Math.max(0,p.playStart+offset+(i===0?at-p.refStart:Math.max(0,at-p.refStart)));
  }
  return Math.max(0,at+last.playStart-last.refStart+offset);
}
export function timedLines(d:EpisodeDetail|null){
  const lines=d?.transcript?.segments??[], t=d?.study;
  if(!t?.offset&&!t?.map?.pieces?.length)return lines;
  return lines.map(s=>({...s,start:playbackTime(s.start,t),end:playbackTime(s.end,t)}));
}
export function matches(lines:TranscriptSegment[],zh:EpisodeDetail["zh"],query:string){
  const q=query.trim().toLowerCase();
  if(!q)return [];
  const hits:number[]=[];
  lines.forEach((s,i)=>{if(s.text.toLowerCase().includes(q)||zh?.[i]?.toLowerCase().includes(q))hits.push(i);});
  return hits;
}
export function missing(d:EpisodeDetail){
  const result:number[]=[];
  d.transcript?.segments.forEach((s,i)=>{
    const raw=s.text.replace(/\[[^\]]+\]|\([^)]*\)|♪/g,"").trim();
    if(!/\p{L}/u.test(raw)||(/[\u3400-\u9fff]/.test(raw)&&!/[ぁ-ヿ]/.test(raw)))return;
    const value=d.zh?.[i]?.trim();
    const norm=(v:string)=>v.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
    if(!value || (raw.split(/\s+/).length>=4 && norm(raw)===norm(value)))result.push(i);
  });
  return result;
}
export function stamps(text:string,max=0){
  const found:Chapter[]=[];
  for(const line of text.replace(/<br\s*\/?>|<\/p>/ig,"\n").replace(/<[^>]+>/g,"").split("\n")){
    const re=/(?:^|[^\d:])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?![\d:])/g;
    for(const m of line.matchAll(re)){
      if(m[1]&&+m[2]>59)continue;
      const start=+(m[1]||0)*3600+Number(m[2])*60+Number(m[3]);
      if((max>0&&start>max)||found.some(c=>c.start===start))continue;
      const title=(line.slice(m.index!+m[0].length).replace(/^[\s\]）)】—–:：|*.-]+/,"")||line.slice(0,m.index)).replace(/[*#\[\]]/g,"").trim();
      found.push({title,start});
    }
  }
  return found.sort((a,b)=>a.start-b.start);
}
function clock(sec:number,separator:string){
  const ms=Math.round(sec*1000),two=(i:number)=>String(Math.floor(i)).padStart(2,"0");
  return two(ms/3600000)+":"+two(ms/60000%60)+":"+two(ms/1000%60)+separator+String(ms%1000).padStart(3,"0");
}
export function serialize(d:EpisodeDetail,format:OutputFormat,display:Display){
  const timed=format==="srt"||format==="vtt", sep=format==="srt"?",":".";
  const output:string[]=[];
  timedLines(d).forEach((s,i)=>{
    const pair=[display!=="zh"?s.text:"",display!=="orig"?d.zh?.[i]:""].filter(Boolean);
    if(!pair.length||!Number.isFinite(s.start+s.end)||(timed&&s.end<=s.start))return;
    let body=pair.map(x=>x!.replace(/\s+/g," ").trim()).join(format==="md"?"  \n":"\n");
    if(!body.trim())return;
    if(timed){
      body=body.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
      body=(format==="srt"?String(output.length+1)+"\n":"")+clock(s.start,sep)+" --> "+clock(Math.max(s.start+0.001,s.end),sep)+"\n"+body;
    }else if(format==="md")body="**"+clock(s.start,".").split(".")[0]+"**  \n"+body;
    output.push(body);
  });
  if(!output.length)return "";
  return (format==="vtt"?"WEBVTT\n\n":format==="md"?"# "+d.episode.title+"\n\n":"")+output.join("\n\n")+"\n";
}
export const pane=signal<"章节"|"校准"|"字幕"|"导出"|"播放"|"校订"|null>(null);
export const editLine=signal<number|null>(null);
export const finding=signal(false);

// 保留代码和已有链接。只把有原声依据的时间变成可点击的文内锚点。
export function hasCue(d:EpisodeDetail,at:number){
  const max=d.episode.duration??0;
  return Number.isFinite(at)&&at>=0&&(!max||at<=max)&&
    !!d.transcript?.segments.some(s=>s.start-0.5<=at&&s.end>=at);
}
export function citeTimes(text:string,d:EpisodeDetail){
  if(!d.transcript?.segments.length || !text.includes(":"))return text;
  const tokens=/```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/\S+|(?:\[(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\])|(?<![\d:])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?![\d:])/g;
  return text.replace(tokens,(whole,h1,m1,s1,h2,m2,s2)=>{
    const h=h1??h2,m=m1??m2,s=s1??s2;
    if(!m || (h&&+m>59))return whole;
    const at=+(h??0)*3600+(+m)*60+(+s);
    return hasCue(d,at)?"["+whole.replace(/[\[\]]/g,"")+"](#sip-jump-"+at+")":whole;
  });
}
