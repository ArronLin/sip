/**
 * [INPUT]: WebKit 提供画布字形、离屏贴图和实际字幕位置。Rust 提供采样时刻与字幕安全区。
 * [OUTPUT]: 返回文字、失败采样和布局问题。复核重复出现的字幕遮挡和纹理灰底。
 * [POS]: 仅在独立预检窗口收集画面文字。单位避让按录制时的方式执行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
({ times, width, height, safe }) => {
  const issues = [], labels = [], failed = [];
  let fatal = false;
  const result = () => JSON.stringify({ fatal, issues: issues.slice(0, 8), failed, labels });
  if (window.__sipStageMissingSeek || typeof window.__sipVideoSeek !== "function") {
    fatal = true;
    issues.push("缺少时间轴函数 window.__sipVideoSeek(t)");
    return result();
  }

  // 有些舞台先画入离屏画布，再把整帧拷贝到主画布。只传递实际合成的文字。
  const proto = window.CanvasRenderingContext2D?.prototype;
  const originals = new Map();
  let ink, boxes, tiles;
  const covered = new Map();
  const unit = Math.min(width, height);

  // 物体用透明贴图缓存。未裁切的混合纹理会把整块透明底染成等透明度的灰色噪点。
  // 仅预检时读缩略图，保留渲染原样。读不到像素时跳过。
  let probe, reads = 0, matteAt;
  const maxReads = 12;
  const sightings = new WeakMap();
  function hasTextureMatte(src) {
    const n = 32;
    if (!probe) {
      const thumb = document.createElement("canvas");
      thumb.width = thumb.height = n;
      probe = thumb.getContext("2d", { willReadFrequently: true });
      probe.imageSmoothingEnabled = false;
      probe.globalCompositeOperation = "copy";
    }
    originals.get("drawImage").call(probe, src, 0, 0, n, n);
    const data = probe.getImageData(0, 0, n, n).data;
    let opaque = 0, edge = 0, gray = 0, low = 255, high = 0, alpha;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = 4 * (y * n + x);
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a >= 250) opaque++;
      if (Math.min(x, y, n - 1 - x, n - 1 - y) >= 3) continue;
      edge++;
      if (a < 64 || a > 240 || Math.max(r, g, b) - Math.min(r, g, b) > 10) continue;
      alpha ??= a;
      if (Math.abs(a - alpha) > 2) continue;
      gray++;
      low = Math.min(low, r);
      high = Math.max(high, r);
    }
    // 排除透明边、纯色衬板、渐隐阴影和全幅颗粒层。
    return opaque >= n * n * 0.12 && gray >= edge * 0.85 && high - low >= 50;
  }

  function inspectTile(ctx, args) {
    const dst = ctx.canvas;
    const [src, x, y] = args;
    if (matteAt !== undefined || reads >= maxReads || !dst.isConnected || args.length === 9 ||
        src?.localName !== "canvas" || src.isConnected || ctx.globalAlpha < 0.55 ||
        ctx.globalCompositeOperation !== "source-over" || !ctx.getTransform) return;
    const m = ctx.getTransform();
    if (m.b || m.c || m.a <= 0 || m.d <= 0) return;
    const left = x * m.a + m.e, top = y * m.d + m.f;
    const w = (args[3] ?? src.width) * m.a, h = (args[4] ?? src.height) * m.d;
    const area = w * h / (dst.width * dst.height);
    if (!(area >= 0.03 && area < 0.9) || left + w <= 0 || top + h <= 0 ||
        left >= dst.width || top >= dst.height) return;
    if (!tiles.has(dst)) tiles.set(dst, new Set());
    if (tiles.get(dst).size < maxReads) tiles.get(dst).add(src);
  }

  // 只量直绘的实字。离屏贴图经过裁切，不能沿用原坐标。
  function measure(ctx, args, text) {
    const canvas = ctx.canvas;
    if (!safe || !canvas.isConnected || !text || !ctx.getTransform || !ctx.measureText ||
        boxes.get(canvas)?.length >= 64 || ctx.globalCompositeOperation !== "source-over") return;
    const color = ctx.fillStyle;
    if (typeof color !== "string") return;
    const alpha = /^rgba\(.+,\s*([\d.]+)\)$/i.exec(color);
    if (ctx.globalAlpha * (alpha ? Number(alpha[1]) : 1) < 0.55) return;
    const [str, x, y, limit] = args;
    const m = ctx.getTransform();
    // 大幅旋转或倾斜的装饰字没有可靠的横排边界。
    if (!(m.a > 0 && m.d > 0) || Math.abs(m.b) > m.a * 0.18 || Math.abs(m.c) > m.d * 0.3) return;
    const glyph = ctx.measureText(str);
    const scale = limit === undefined ? 1 : Math.min(1, limit / glyph.width);
    const w = (glyph.actualBoundingBoxRight + glyph.actualBoundingBoxLeft) * scale;
    const h = glyph.actualBoundingBoxAscent + glyph.actualBoundingBoxDescent;
    if (!(w > 0 && h > 0)) return;
    const cx = Number(x) - glyph.actualBoundingBoxLeft * scale + w / 2;
    const cy = Number(y) - glyph.actualBoundingBoxAscent + h / 2;
    if (!boxes.has(canvas)) boxes.set(canvas, []);
    boxes.get(canvas).push({
      text, x: m.a * cx + m.c * cy + m.e, y: m.b * cx + m.d * cy + m.f,
      w: m.a * w, h: m.d * h,
    });
  }

  // 字形中心须落在当前字幕内。同一帧的描边和重影只算一次。
  function checkLabels(canvas, r, pill, index) {
    const sx = r.width / canvas.width, sy = r.height / canvas.height;
    for (const box of boxes.get(canvas) || []) {
      const w = box.w * sx, h = box.h * sy;
      const x = r.left + box.x * sx, y = r.top + box.y * sy;
      if (!(h >= unit * 0.015 && h < unit * 0.11 && w <= pill.width * 1.5 &&
          x > pill.left && x < pill.right && y > pill.top && y < pill.bottom)) continue;
      const hit = covered.get(box.text);
      if (!hit) covered.set(box.text, {first: index, repeated: false});
      else if (times[hit.first] !== times[index]) hit.repeated = true;
    }
  }
  try {
    if (proto) {
      for (const name of ["fillText", "strokeText", "drawImage", "clearRect"]) {
        const original = proto[name];
        if (typeof original !== "function") continue;
        originals.set(name, original);
        proto[name] = function (...args) {
          const value = original.apply(this, args);
          const dst = this.canvas;
          if (!ink.has(dst)) ink.set(dst, new Set());
          const texts = ink.get(dst);
          if (name === "clearRect") {
            if (args[0] <= 0 && args[1] <= 0 && args[2] >= dst.width && args[3] >= dst.height) {
              texts.clear();
              boxes.delete(dst);
              tiles.delete(dst);
            }
          } else if (this.globalAlpha >= 0.35) {
            if (name === "drawImage") {
              inspectTile(this, args);
              for (const text of ink.get(args[0]) || []) {
                if (texts.size === 40) break;
                texts.add(text);
              }
            } else if (texts.size < 40) {
              const text = String(args[0]).trim().slice(0, 160);
              texts.add(text);
              if (name === "fillText") measure(this, args, text);
            }
          }
          return value;
        };
      }
    }
    for (const [i, t] of times.entries()) {
      const prefix = "第 " + (i + 1) + " 镜 (" + t.toFixed(1) + "s) ";
      const words = new Set();
      labels.push([]);
      ink = new WeakMap();
      boxes = new WeakMap();
      tiles = new WeakMap();
      window.__sipLastSeekError = "";
      try {
        window.__sipVideoSeek(t);
        if (window.__sipLastSeekError) throw new Error(window.__sipLastSeekError);
      } catch (e) {
        fatal = true;
        failed.push(i);
        issues.push(prefix + "脚本报错 " + String(e.message || e).slice(0, 160));
        continue;
      }
      let visuals = 0, overflow = false, overlap = false;
      const opacity = new WeakMap();
      const visible = el => {
        if (!el) return 1;
        if (!opacity.has(el)) {
          const st = getComputedStyle(el);
          opacity.set(el, st.display === "none" || st.visibility === "hidden"
            ? 0 : Number(st.opacity) * visible(el.parentElement));
        }
        return opacity.get(el);
      };
      const cut = document.getElementById("sip-illustration");
      const pill = safe > 0 && document.getElementById("sip-sub-pill");
      const subtitle = pill && pill.textContent?.trim() && visible(pill) >= 0.5 && pill.getBoundingClientRect();
      const elements = cut && visible(cut) === 1 ? [cut] : document.body.querySelectorAll("*");
      for (const el of elements) {
        if (el.closest("#sip-sub-hud,#sip-progress-track,#sip-grain-layer,defs,clipPath,mask")) continue;
        const tag = el.localName;
        const media = ["svg", "canvas", "img", "video"].includes(tag);
        const direct = Array.from(el.childNodes).filter(n => n.nodeType === 3)
          .map(n => n.nodeValue).join("").trim();
        if ((!media && !direct) || visible(el) < 0.08) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.right <= 0 || r.left >= width || r.top >= height || r.bottom <= 0) continue;
        visuals++;
        if (visible(el) < 0.35) continue;
        if (tag === "canvas") {
          for (const text of ink.get(el) || []) if (text) words.add(text);
          if (subtitle && visible(el) >= 0.55) checkLabels(el, r, subtitle, i);
          for (const src of tiles.get(el) || []) {
            if (matteAt !== undefined || reads >= maxReads || visible(el) < 0.55) break;
            if (sightings.get(src) === false || sightings.get(src) === t) continue;
            reads++;
            try {
              if (!hasTextureMatte(src)) sightings.set(src, false);
              else if (sightings.has(src)) matteAt = sightings.get(src);
              else sightings.set(src, t);
            } catch { probe = null; sightings.set(src, false); }
          }
        }
        if (!direct) continue;
        words.add(direct.slice(0, 160));
        if (parseFloat(getComputedStyle(el).fontSize) >= 120) continue;
        if (r.right > width + 28 || r.left < -28) overflow = true;
        if (safe > 0 && r.bottom > height - safe + 22 && r.top < height - 12) overlap = true;
      }
      labels[i] = [...words].slice(0, 40);
      if (!visuals) {
        fatal = true;
        failed.push(i);
        issues.push(prefix + "未渲染出可见的图文");
      }
      if (overflow) issues.push(prefix + "文字横向超出画布");
      if (overlap) issues.push(prefix + "文字侵入底部 " + safe + "px 字幕安全区");
    }
  } finally {
    for (const [name, original] of originals) proto[name] = original;
  }
  // 单次经过字幕区不足以请求改稿。按第一次画出的顺序报告逐字排版。
  const hits = [...covered].filter(([, hit]) => hit.repeated);
  if (hits.length) {
    const sample = hits.slice(0, 6).map(([text]) => text.slice(0, 28)).join("、");
    const at = times[hits[0][1].first].toFixed(1);
    issues.push(at + "s 等处，字幕多次盖住画布标注中的「" + sample + "」。请让整组标注离开底部 " + safe + "px 字幕区，保留原字幕位置");
  }
  if (matteAt !== undefined) {
    issues.push(matteAt.toFixed(1) + "s 等处，离屏贴图边缘多次出现半透明灰色纹理矩形。检查透明底的材质叠加，让纹理裁在物体轮廓内，保留透明边缘和有意设计的背景");
  }
  return result();
}
