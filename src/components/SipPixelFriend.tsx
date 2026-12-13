/**
 * [INPUT]: 本地图集、PixelFriends 的取图区、nsh 的 Canvas 和减少动态效果设置。
 * [OUTPUT]: SipPixelFriend 绘制静态书友。createReviewBlink 供评分成功后调用。
 * [POS]: 只绘制空状态插画。复习视图决定何时眨眼，挂载和刷新不触发。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Animated, AnimatedValue, Canvas, cleanup, reduceMotion } from "nsh";
import atlas from "../../assets/sip-pixel-friends.png";
import { friends, blinkEyes, type EmptyArtKind } from "./PixelFriends";

export function createReviewBlink() {
  const eyes = new AnimatedValue(0);
  const blink = Animated.keyframes(eyes, {
    keyframes: [0, 0, 0, 1, 1, 1, 0, 0, 0],
    duration: 240,
    iterations: 1,
  });
  let disposed = false;
  cleanup(() => {
    disposed = true;
    blink.stop();
  });
  return {
    eyes,
    play() {
      if (!disposed && !reduceMotion()) void blink.start();
    },
  };
}

export function SipPixelFriend(props: {
  kind: EmptyArtKind;
  compact?: boolean;
  eyes?: AnimatedValue;
}) {
  const side = props.compact ? 64 : 94;
  return (
    <Canvas
      testID={`empty-friend-${props.kind}`}
      style={{ width: side, height: side }}
      draw={(cx, size) => {
        const [x, y, w, h] = friends[props.kind];
        const scale = Math.min(size.width / w, size.height / h);
        const left = (size.width - w * scale) / 2;
        const top = (size.height - h * scale) / 2;
        cx.drawImage(atlas, x, y, w, h, left, top, w * scale, h * scale);

        const patches = blinkEyes[props.kind];
        if (!patches || !props.eyes || reduceMotion()) return;
        cx.globalAlpha = props.eyes;
        for (const { from, to } of patches) {
          cx.drawImage(atlas, ...from,
            left + (to[0] - x) * scale, top + (to[1] - y) * scale,
            to[2] * scale, to[3] * scale);
        }
      }}
    />
  );
}
