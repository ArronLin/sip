let lastSubText = '';
let subTokens = [];

function tokenizeSubtitle(text) {
  const out = [];
  const re = /([A-Za-z0-9%.\-]+|[，。！？、；：,.!?;:\s]+|[\u4e00-\u9fff]{1,2}|.)/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push(m[0]);
  return out.length ? out : [text];
}

function renderKineticPrimary(pEl, text, ratio) {
  if (!pEl) return;
  if (text !== lastSubText) {
    lastSubText = text;
    subTokens = tokenizeSubtitle(text);
    pEl.textContent = '';
    for (let i = 0; i < subTokens.length; i++) {
      const sp = document.createElement('span');
      sp.className = 'sip-sw sip-sw-next';
      sp.textContent = subTokens[i];
      pEl.appendChild(sp);
    }
  }
  const kids = pEl.childNodes;
  const total = kids.length;
  if (total === 0) return;
  const activeIdx = Math.min(total - 1, Math.floor(Math.max(0, Math.min(0.999, ratio)) * total));
  for (let i = 0; i < total; i++) {
    const el = kids[i];
    if (!el || !el.className) continue;
    if (i < activeIdx) el.className = 'sip-sw sip-sw-past';
    else if (i === activeIdx) el.className = 'sip-sw sip-sw-now';
    else el.className = 'sip-sw sip-sw-next';
  }
}

function pickPhrase(parts, speechRatio) {
  if (!Array.isArray(parts) || parts.length === 0) return { text: '', start: 0, end: 1 };
  let idx = 0;
  for (let i = 0; i < parts.length; i++) {
    if ((Number(parts[i].at) || 0) <= speechRatio) idx = i;
  }
  const cur = parts[idx];
  const nextAt = idx + 1 < parts.length ? (Number(parts[idx + 1].at) || 1) : 1;
  return {
    text: String(cur && cur.text || '').trim(),
    start: Number(cur && cur.at) || 0,
    end: Math.max((Number(cur && cur.at) || 0) + 0.05, nextAt),
  };
}

function updateHud(t) {
  const clamped = Math.max(0, Math.min(TOTAL, Number(t) || 0));
  const bar = document.getElementById('sip-progress-bar');
  if (bar && TOTAL > 0) bar.style.width = ((clamped / TOTAL) * 100).toFixed(3) + '%';
  const hud = document.getElementById('sip-sub-hud');
  if (!hud) return;
  if (!SHOW_SUBS || !Array.isArray(CUES) || CUES.length === 0) {
    hud.style.opacity = '0';
    return;
  }
  let active = null;
  for (let i = 0; i < CUES.length; i++) {
    if (clamped >= CUES[i].startSec && clamped <= CUES[i].endSec + 0.05) { active = CUES[i]; break; }
  }
  if (!active) active = CUES[CUES.length - 1];
  const local = Math.max(0, clamped - active.startSec);
  const speechDur = Math.max(0.1, Number(active.speech) || (active.endSec - active.startSec));
  const speechRatio = Math.max(0, Math.min(1, local / speechDur));
  const pSeg = pickPhrase(active.parts, speechRatio);
  const tSeg = pickPhrase(active.translation, speechRatio);
  const pEl = document.getElementById('sip-sub-primary');
  const sEl = document.getElementById('sip-sub-secondary');
  const localRatio = Math.max(0, Math.min(1, (speechRatio - pSeg.start) / Math.max(0.05, pSeg.end - pSeg.start)));
  renderKineticPrimary(pEl, pSeg.text, localRatio);
  if (sEl) {
    sEl.textContent = tSeg.text;
    sEl.style.display = tSeg.text ? 'block' : 'none';
  }
  if (!pSeg.text && !tSeg.text) { hud.style.opacity = '0'; return; }
  const pill = document.getElementById('sip-sub-pill');
  if (pill) {
    pill.style.transform = 'scale(1)';
    const h = pill.scrollHeight || 0;
    if (maxHeight > 0 && h > maxHeight) {
      const scale = Math.max(0.62, maxHeight / h);
      pill.style.transform = 'scale(' + scale.toFixed(3) + ')';
    }
  }
  const remain = active.endSec - clamped;
  const fadeIn = Math.min(1, Math.max(0, local / 0.22));
  const fadeOut = Math.min(1, Math.max(0, remain / 0.22));
  const op = Math.min(fadeIn, fadeOut);
  hud.style.opacity = String(op.toFixed(3));
  hud.style.transform = 'translateY(' + ((1 - fadeIn) * 8).toFixed(1) + 'px)';
}
