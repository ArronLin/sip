/**
 * [INPUT]: 书架可用宽度，用户偏好的书摘栏宽度。
 * [OUTPUT]: 计算列数、封面尺寸、行高与拖动边界。
 * [POS]: ShelfGrid 和 ShelfNotes 的纯布局计算。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export const notesDefault = 420;
export const notesMin = 320;
export const notesMax = (width: number) => Math.max(notesMin, Math.min(680, Math.floor(width) - 340));
export const notesWidth = (width: number, preferred: number) =>
  Math.min(notesMax(width), Math.max(notesMin, preferred));
export function shelfLayout(width: number, count = Infinity) {
  const inner = Math.max(1, width - 32);
  const ideal = Math.max(1, Math.round(inner / 170));
  const columns = count >= Math.ceil(inner / 196) ? Math.min(count, ideal) : ideal;
  const cover = Math.min(164, Math.max(84, Math.floor(inner / columns) - 32));
  return { columns, cover, height: Math.round(cover * 1.4) + 112 };
}
