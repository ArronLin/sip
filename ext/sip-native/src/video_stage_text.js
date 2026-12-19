/**
 * [INPUT]: 作者的逐帧绘制函数。Canvas 提供实际字形边界和局部坐标变换。
 * [OUTPUT]: 恢复误把宽度当字体名的字号。大数字压住相邻小单位时让单位右移。
 * [POS]: 只在同步绘制期间读取相邻文字。保留作者原稿、字号和跨帧独立性。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
draw => {
  const proto = window.CanvasRenderingContext2D?.prototype;
  if (!proto?.measureText || !proto.getTransform || !proto.fillText) return draw;
  const widthAsFont = /^((?:(?:italic|oblique|normal|bold|[1-9]\d{0,2}|1000)\s+)*\d+(?:\.\d+)?px)\s+(\d+(?:\.\d+)?)$/i;
  const numeric = /^[+\-−]?\d+(?:[.,]\d+)*$/;
  const unit = /^(?:个|次|人|件|台|张|条|只|份|倍|倍速|亿|万|年|月|日|天|周|小时|分钟|秒|毫秒|元|米|公里|千米|克|千克|吨|%|％|‰|°|℃|ms|fps|kg|km|[KMGT]B)$/;

  function bounds(ctx, text, x, y, maxWidth) {
    const m = ctx.getTransform();
    if (m.b || m.c || m.a <= 0 || m.d <= 0) return;
    const g = ctx.measureText(text);
    const scale = maxWidth > 0 && maxWidth < g.width ? maxWidth / g.width : 1;
    return {
      ctx, m, left:x-g.actualBoundingBoxLeft*scale, right:x+g.actualBoundingBoxRight*scale,
      top:y-g.actualBoundingBoxAscent, bottom:y+g.actualBoundingBoxDescent,
    };
  }

  function shift(a, b) {
    if (!b || a.ctx !== b.ctx) return 0;
    for (const key of ['a','d','e','f']) if (a.m[key] !== b.m[key]) return 0;
    const height = b.bottom-b.top, width = b.right-b.left;
    const overlap = a.right-b.left;
    const common = Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
    // 排除主体内叠字、装饰性大字、上下标和跨栏。无法确认时保持原画。
    if (!(height > 0 && a.bottom-a.top >= 1.3*height && common >= .65*height &&
          b.left > a.left && overlap > 0 && overlap < .5*width)) return 0;
    const delta = overlap + Math.max(1, height*.18);
    return (b.right+delta)*b.m.a+b.m.e <= b.ctx.canvas.width ? delta : 0;
  }

  return t => {
    const fill = proto.fillText;
    const font = Object.getOwnPropertyDescriptor(proto, 'font');
    const canSet = font?.configurable && font.set && font.get;
    let previous, limit;
    // 绘制函数漏掉字体参数时，末尾的最大宽度会使整条 CSS 声明失效。
    // 仅识别裸数字。带引号的数字字体名、合法小字和其余字体不动。
    if (canSet) Object.defineProperty(proto, 'font', {...font, set(value) {
      limit = undefined;
      const match = typeof value === 'string' && widthAsFont.exec(value.trim());
      if (!match) return font.set.call(this,value);
      font.set.call(this,match[1]+' sans-serif');
      if (+match[2] > 0) limit = {ctx:this, font:this.font, width:+match[2]};
    }});
    proto.fillText = function(...args) {
      const prior = previous;
      previous = undefined;
      if (limit?.ctx === this && args.length === 3 && this.font === limit.font) args.push(limit.width);
      limit = undefined;
      const [value,x,y,max] = args;
      if (Number.isFinite(x) && Number.isFinite(y) && (typeof value === 'string' || typeof value === 'number')
          && (this.textAlign === 'left' || (this.textAlign === 'start' && this.direction !== 'rtl'))) {
        if (numeric.test(value)) previous = bounds(this,value,x,y,max);
        else if (prior && unit.test(value)) args[1] += shift(prior,bounds(this,value,x,y,max));
      }
      return fill.apply(this,args);
    };
    try { return draw(t); }
    finally {
      proto.fillText = fill;
      if (canSet) Object.defineProperty(proto, 'font', font);
    }
  };
}
