/**
 * [INPUT]: WebKit 提供已加载的舞台，Rust 提供镜头时刻和字幕安全区。
 * [OUTPUT]: 返回画面文字、无法绘制的采样序号与布局问题。仅在开启字幕时检查遮挡。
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
  let ink;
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
            if (args[0] <= 0 && args[1] <= 0 && args[2] >= dst.width && args[3] >= dst.height) texts.clear();
          } else if (this.globalAlpha >= 0.35 && texts.size < 40) {
            if (name === "drawImage") {
              for (const text of ink.get(args[0]) || []) {
                if (texts.size === 40) break;
                texts.add(text);
              }
            } else {
              texts.add(String(args[0]).trim().slice(0, 160));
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
  return result();
}
