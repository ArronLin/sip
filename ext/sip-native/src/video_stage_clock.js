/**
 * [INPUT]: video_captions 提供原话、字幕分段和起音比例。
 * [OUTPUT]: SipStage.shot(t) 返回当前镜号、进度和本镜词语起音秒数。
 * [POS]: 自由画布与补画共用字幕时钟。没有对齐结果时按句内位置估算。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
cues => {
  const clean = text => String(text ?? '').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();
  const scenes = cues.map(({id, startSec, endSec, parts, speech}, index) => {
    let words = '';
    const times = [];
    for (const [k, part] of parts.entries()) {
      const chars = Array.from(clean(part.text));
      const span = (parts[k+1]?.at ?? 1) - part.at;
      chars.forEach((ch, i) => {
        const ratio = part.marks?.[i] ?? (part.at + span * i / chars.length);
        // indexOf 以 UTF-16 码元定位，扩展汉字占两格但共用同一个起音。
        times[words.length] = startSec + ratio * speech;
        words += ch;
      });
    }
    const at = (phrase, occurrence = 1) => {
      const needle = clean(phrase);
      if (!needle || !Number.isInteger(occurrence) || occurrence < 1) return null;
      let pos = -needle.length;
      for (let i=0; i<occurrence; i++) {
        pos=words.indexOf(needle,pos+needle.length);
        if (pos<0) return null;
      }
      return times[pos] ?? null;
    };
    return {index,id,startSec,endSec,at};
  });
  return t => {
    const scene=scenes.find(s=>t>=s.startSec && t<s.endSec)
      ?? (t===scenes.at(-1)?.endSec ? scenes.at(-1) : null);
    if(!scene) return null;
    return {...scene, progress:(t-scene.startSec)/Math.max(.001,scene.endSec-scene.startSec)};
  };
}
