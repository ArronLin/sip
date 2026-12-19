/**
 * [INPUT]: 自由舞台注入分镜时间窗、可选起音、时长和底部安全区。
 * [OUTPUT]: updateHud 逐帧绘制主副字幕和进度。译文退场时保持主字幕基线。
 * [POS]: video_stage_runtime.rs 嵌入离线舞台。仅在换句和字体加载后测量高度。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', {granularity:'word'}) : null;
const emptyPart = { text: '', at: 0 };
let previousPrimary, previousTranslation, tokens = [], needsMeasure = true;
document.fonts?.addEventListener('loadingdone', () => { needsMeasure = true; });

function tokenizeSubtitle(text) {
  const words = [];
  const count = s => (s.match(/[\p{L}\p{N}]/gu) || []).length;
  let offset = 0, prefix = '';
  function add(word) {
    const n = count(word);
    if (!n) {
      if (words.length) words[words.length - 1].text += word;
      else prefix += word;
      return;
    }
    words.push({text:prefix + word, offset});
    prefix = '';
    offset += n;
  }
  // 日期和带单位的数字整组换行。标点与空格不占用独立的高亮时段。
  const chunks = text.split(/(\d{4}年(?:\d{1,2}月(?:\d{1,2}日)?)?|\d+(?:[.,:]\d+)*(?:[%％℃]|公里|微米|毫米|千米|千克)?)/gu);
  chunks.forEach((chunk, i) => {
    if (!chunk) return;
    if (i % 2) add(chunk);
    else if (segmenter) for (const {segment} of segmenter.segment(chunk)) add(segment);
    else for (const word of chunk.match(/[\p{Script=Han}]{1,2}|[A-Za-z]+|./gu) || []) add(word);
  });
  return words.length ? words : [{ text, offset:0 }];
}

function pickPhrase(parts, ratio) {
  if (!parts?.length) return { part:emptyPart, end:1 };
  let i = 0;
  while (i + 1 < parts.length && parts[i + 1].at <= ratio + 1e-8) i++;
  return { part:parts[i], end:parts[i + 1]?.at ?? 1 };
}

function renderKineticPrimary(el, part, end, ratio) {
  if (!el) return;
  if (previousPrimary !== part) {
    previousPrimary = part;
    needsMeasure = true;
    tokens = tokenizeSubtitle(part.text);
    el.textContent = '';
    for (const token of tokens) {
      const span = document.createElement('span');
      span.textContent = token.text;
      el.appendChild(span);
    }
  }
  const local = Math.max(0, (ratio - part.at) / Math.max(0.001, end - part.at));
  let active = Math.min(tokens.length - 1, Math.floor(local * tokens.length));
  if (part.marks?.length) {
    active = -1;
    for (let i = 0; i < tokens.length; i++) {
      if (part.marks[tokens[i].offset] <= ratio + 1e-8) active = i;
    }
  }
  tokens.forEach(({text}, i) => {
    const span = el.childNodes[i];
    const state = i === active ? 'now' : i < active ? 'past' : 'next';
    const name = 'sip-sw' + (text.length < 18 ? ' sip-unit' : '') + ' sip-sw-' + state;
    if (span.className !== name) span.className = name;
  });
}

function updateHud(t) {
  const clamped = Math.max(0, Math.min(TOTAL, Number(t) || 0));
  const bar = document.getElementById('sip-progress-bar');
  if (bar && TOTAL > 0) bar.style.width = ((clamped / TOTAL) * 100).toFixed(3) + '%';
  const hud = document.getElementById('sip-sub-hud');
  if (!hud) return;
  const active = SHOW_SUBS && CUES.find(cue => clamped >= cue.startSec && clamped < cue.endSec);
  if (!active) { hud.style.opacity = '0'; return; }
  const ratio = Math.min(1, (clamped - active.startSec) / Math.max(0.1, active.speech));
  const primary = pickPhrase(active.parts, ratio);
  const translation = pickPhrase(active.translation, ratio).part;
  if (!primary.part.text && !translation.text) { hud.style.opacity = '0'; return; }
  renderKineticPrimary(document.getElementById('sip-sub-primary'), primary.part, primary.end, ratio);
  if (previousTranslation !== translation) {
    previousTranslation = translation;
    const secondary = document.getElementById('sip-sub-secondary');
    if (secondary) {
      secondary.textContent = translation.text;
      secondary.style.display = translation.text ? 'block' : 'none';
    }
    needsMeasure = true;
  }
  if (needsMeasure) {
    const pill = document.getElementById('sip-sub-pill');
    if (pill) {
      // 同镜只有一段译文时按实际字体预留高度。逆序定位也能得到相同基线。
      const reference = !translation.text && active.translation?.find(p => p.text);
      const secondary = reference && document.getElementById('sip-sub-secondary');
      if (secondary) {
        secondary.textContent = reference.text;
        secondary.style.display = 'block';
      }
      const h = pill.scrollHeight;
      if (secondary) {
        secondary.textContent = '';
        secondary.style.display = 'none';
      }
      const scale = maxHeight > 0 && h > maxHeight ? maxHeight / h : 1;
      pill.style.marginBottom = Math.max(0, h - pill.scrollHeight) * scale + 'px';
      pill.style.transform = 'scale(' + scale + ')';
    }
    needsMeasure = false;
  }
  // 镜头直接衔接，不在每个切点上下跳动或闪黑。只使用全片末尾的余量淡出。
  const fade = Math.min(0.20, Math.max(0, TOTAL - active.startSec - active.speech));
  hud.style.opacity = String(fade > 0 ? Math.min(1, (TOTAL - clamped) / fade) : 1);
}
