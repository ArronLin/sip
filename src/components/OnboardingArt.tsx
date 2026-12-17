/**
 * [INPUT]: NSH 原生动画、指针位置、减弱动效设置和五张本地画稿。
 * [OUTPUT]: Landscape 叠加季节动效。pageTurn 模拟纸页翻卷与投影。
 * [POS]: 使用指南的画面层。卷边离开后释放旧页时钟。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Animated, AnimatedValue, Canvas, cleanup, Easing, Image, reduceMotion, View } from "nsh";
import type { CanvasRenderingContext2D } from "nsh";
import cover from "../../assets/sip-cover.jpg";
import spring from "../../assets/sip-spring.jpg";
import summer from "../../assets/sip-summer.jpg";
import autumn from "../../assets/sip-autumn.jpg";
import winter from "../../assets/sip-winter.jpg";

export const pageWidth = 864;
export const pageHeight = 486;
export const plateWidth = 364;
const paintings = [cover, spring, summer, autumn, winter];

// ---- 纸页正面、透墨的卷边和下一页。正反翻共用同一份着色器 ----
export const pageTurn = `
struct Uniforms { direction: f32 }
fn shade(uv: vec2f) -> vec4f {
  if (nsh.progress <= 0.0) { return sample_content(uv); }
  let p = smoothstep(0.0, 1.0, nsh.progress);
  let crest = sin(p * 3.14159265);
  let side = uniforms.direction;
  let x = (uv.x - 0.5) * side + 0.5;
  let edge = mix(1.01, -0.01, p) + (0.45 - uv.y) * 0.16 * crest;
  let d = x - edge;
  let width = 0.001 + (0.086 + 0.065 * uv.y) * crest;
  let t = clamp(d / width, 0.0, 1.0);
  let old = sample_content(uv);
  let reflected = sample_content(clamp(uv - vec2f(side * d * 1.96, d * crest * 0.35),vec2f(0.0),vec2f(1.0)));
  let back = mix(vec3f(0.985,0.947,0.865),reflected.rgb,0.072);
  let light = 0.79 + 0.18 * smoothstep(0.0,0.5,t) + 0.045 * sin(3.14159 * t);
  let shadow = 0.31 * crest * exp(-max(0.0,d-width)*38.0);
  let turned = mix(vec4f(back*light,1.0), vec4f(0.10,0.06,0.01,shadow), smoothstep(width-0.0005,width+0.0005,d));
  return mix(old,turned,smoothstep(-0.0006,0.0006,d));
}`;

type Brush = CanvasRenderingContext2D;

// ---- 所有图元共用一个原生时钟，越过边界时在画外复位 ----
function atmosphere(c: Brush, page: number, time: AnimatedValue, wind: AnimatedValue) {
  let seed = 405;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cycle = (n: number, phase: number) => Animated.modulo(Animated.add(Animated.multiply(time, n), phase), 1);
  const sway = (amplitude: number, phase: number) =>
    cycle(2, phase).interpolate({
      inputRange: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1],
      outputRange: [0, 0.707, 1, 0.707, 0, -0.707, -1, -0.707, 0].map((y) => y * amplitude),
    });
  if (page === -1) {
    // 咖啡热气向上散入窗光。
    for (let i = 0; i < 3; i++) {
      const phase = cycle(4, i / 3);
      c.save();
      c.translate(
        Animated.add(sway(4, i / 3), 770 + i * 9),
        phase.interpolate({ inputRange: [0, 1], outputRange: [50, -8] }),
      );
      c.globalAlpha = phase.interpolate({ inputRange: [0, 0.2, 0.62, 1], outputRange: [0, 0.76, 0.28, 0] });
      c.strokeStyle = "#fff8e8";
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(0, 12);
      c.bezierCurveTo(11, 2, -9, -4, 2, -16);
      c.stroke();
      c.restore();
    }
    return;
  }
  if (page === 1 || page === 0) {
    // 列车窗外海面和桥下的水光。限制在水面范围内。
    for (let i = 0; i < 50; i++) {
      const y = page === 0 ? 180 + random() * 27 : 307 + random() * 77;
      const x = page === 0 ? 173 + random() * 65 : 241 + random() * 85;
      const flicker = cycle(3 + (i % 6), random());
      c.save();
      c.translate(Animated.add(Animated.multiply(wind, 8), x), Animated.add(sway(1, random()), y));
      c.globalAlpha = flicker.interpolate({ inputRange: [0, 0.38, 0.67, 1], outputRange: [0, 0.92, 0.2, 0] });
      c.fillStyle = "#fffbe6";
      c.beginPath();
      c.ellipse(0, 0, 1 + random() * 3, 0.38 + random() * 0.58, 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
    return;
  }
  const snow = page === 3;
  if (snow) {
    // 仅在窗框后落雪，不穿过台灯、猫与窗棂。
    c.beginPath();
    c.rect(78, 0, 58, 43);
    c.rect(146, 0, 145, 36);
    c.rect(304, 0, 60, 27);
    c.rect(80, 66, 52, 30);
    c.rect(151, 57, 138, 160);
    c.rect(305, 47, 59, 190);
    c.clip();
  }
  for (let i = 0; i < (snow ? 78 : 15); i++) {
    const phase = random();
    const depth = 0.5 + random() * 0.85;
    const fall = cycle((i % 3) + 1, phase);
    const x = random() * plateWidth;
    c.save();
    c.translate(
      Animated.add(sway(snow ? 8 : 32, phase), x),
      fall.interpolate({ inputRange: [0, 1], outputRange: [-16, snow ? 246 : 510] }),
    );
    c.translate(Animated.multiply(wind, depth * 28), 0);
    c.scale(depth, depth);
    if (snow) {
      c.fillStyle = "rgba(255,255,245,0.86)";
      c.beginPath();
      c.arc(0, 0, 0.4 + random() * 1.05, 0, Math.PI * 2);
      c.fill();
    } else {
      c.rotate(Animated.multiply(fall, Math.PI * 4));
      c.scale(1, sway(0.85, phase));
      c.beginPath();
      c.fillStyle = i % 2 ? "#e49a2a" : "#ffd957";
      c.moveTo(0, 7);
      c.lineTo(0, 3);
      c.quadraticCurveTo(-4, 1, -6, -4);
      c.quadraticCurveTo(-3, -7, 0, -4);
      c.quadraticCurveTo(3, -7, 6, -4);
      c.quadraticCurveTo(4, 1, 0, 3);
      c.closePath();
      c.fill();
    }
    c.restore();
  }
}

function Weather(props: { page: number; wind: AnimatedValue }) {
  const time = new AnimatedValue(0);
  const loop = Animated.keyframes(time, {
    keyframes: [0, 1],
    duration: 16000,
    easing: Easing.linear,
    iterations: "infinite",
    frameRate: 30,
  });
  void loop.start();
  cleanup(() => loop.stop());
  return (
    <Canvas
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: props.page < 0 ? pageWidth : plateWidth,
        height: pageHeight,
        pointerEvents: "none",
      }}
      draw={(c) => atmosphere(c, props.page, time, props.wind)}
    />
  );
}

export function Landscape(props: { page: number }) {
  const wind = new AnimatedValue(0);
  cleanup(() => wind.stop());
  return (
    <View
      testID="onboarding-art"
      class="overflow-hidden"
      style={{ width: props.page < 0 ? pageWidth : plateWidth, height: pageHeight }}
      onMouseMove={(e) => {
        if (props.page >= 0 && !reduceMotion())
          wind.set(Math.max(-1, Math.min(1, (e.position.x * 2) / plateWidth - 1)));
      }}
      onMouseLeave={() => {
        if (props.page >= 0 && !reduceMotion())
          void Animated.spring(wind, { toValue: 0, stiffness: 55, damping: 14 }).start();
      }}
    >
      <Image
        src={paintings[props.page + 1]}
        fadeDuration={0}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      <If when={!reduceMotion()}>{() => <Weather page={props.page} wind={wind} />}</If>
    </View>
  );
}
