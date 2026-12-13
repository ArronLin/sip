/**
 * [INPUT]: sip-pixel-friends.png 透明图集的原图像素坐标。
 * [OUTPUT]: 场景取图区、闭眼帧眼部取图区和 EmptyArtKind。
 * [POS]: SipPixelFriend 按场景取图。边界按角色轮廓留白，不均分图集。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
type Region = readonly [left: number, top: number, width: number, height: number];

export const friends = {
  read:       [10, 20, 260, 270],   // 橘猫
  later:      [313, 67, 254, 222],  // 蜗牛
  inbox:      [590, 19, 222, 276],  // 小黄鸭
  bookmarks:  [864, 0, 205, 291],   // 白兔
  books:      [1124, 25, 262, 271], // 熊猫
  weread:     [8, 312, 286, 261],   // 鲸鱼
  quotes:     [300, 337, 230, 224], // 蜜蜂
  vocab:      [570, 346, 256, 230], // 青蛙
  compass:    [860, 292, 214, 288], // 长颈鹿
  media:      [1119, 327, 262, 257],// 企鹅
  listen:     [6, 593, 270, 254],   // 考拉
  transcript: [300, 595, 252, 246], // 金刚鹦鹉
  deep:       [553, 578, 274, 270], // 狮子
  guide:      [846, 603, 237, 235], // 小猪
  chat:       [1110, 600, 286, 242],// 章鱼
  cards:      [0, 862, 281, 258],   // 大象
  review:     [309, 854, 225, 268], // 猫头鹰
  flash:      [831, 853, 261, 268], // 小猴
} as const satisfies Record<string, Region>;

export type EmptyArtKind = keyof typeof friends;

// 闭眼帧与睁眼帧存在轻微姿势差异。只覆盖两眼，保留嘴、书和尾巴。
type Eye = { from: Region; to: Region };
export const blinkEyes: Partial<Record<EmptyArtKind, Eye[]>> = {
  review: [
    { from: [626, 919, 51, 44], to: [367, 919, 51, 44] },
    { from: [707, 919, 51, 44], to: [440, 919, 51, 44] },
  ],
  flash: [
    { from: [1200, 942, 42, 40], to: [915, 939, 39, 39] },
    { from: [1269, 930, 40, 37], to: [985, 930, 36, 37] },
  ],
};
