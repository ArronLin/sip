/**
 * [INPUT]: depends on Image, signal, Text, View from "nsh" and PixelSize from image onLoad
 * [OUTPUT]: exports AdaptiveMediaGrid smart aspect-ratio image gallery (full-proportion single images, adaptive 2/3/4/9 grids, long-image indicator, zero hover jitter, shared ratio cache)
 * [POS]: Reusable inline media gallery across ArticleReader, SocialStreamView, and quoted social posts
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Image, signal, Text, View } from "nsh";

const imageRatioCache = new Map<string, number>();

export interface AdaptiveMediaGridProps {
  images: string[];
  onOpen: (index: number) => void;
  maxCount?: number;
  maxSingleHeight?: number;
  compact?: boolean;
  testID?: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function ratioDiffers(a: number, b: number): boolean {
  return Math.abs(a - b) / Math.max(a, b) > 0.18;
}

export function AdaptiveMediaGrid(props: AdaptiveMediaGridProps) {
  const tick = signal(0);
  const imgs = () => props.images.slice(0, props.maxCount ?? 9);

  function getRatio(url: string, fallback = 16 / 10): number {
    void tick();
    return imageRatioCache.get(url) ?? fallback;
  }

  function recordLoad(url: string, e: { size: { width: number; height: number } }) {
    const w = e.size?.width ?? 0;
    const h = e.size?.height ?? 0;
    if (w > 0 && h > 0) {
      const r = w / h;
      const prev = imageRatioCache.get(url);
      if (prev === undefined || Math.abs(prev - r) > 0.01) {
        imageRatioCache.set(url, r);
        tick.update((n) => n + 1);
      }
    }
  }

  function Tile(p: { url: string; idx: number; targetRatio: number; rounded?: string }) {
    const r = () => getRatio(p.url, p.targetRatio);
    const useContain = () => ratioDiffers(r(), p.targetRatio);
    return (
      <View
        testID={props.testID}
        onPress={() => props.onOpen(p.idx)}
        role="button"
        style={{ cursor: "pointer", aspectRatio: p.targetRatio }}
        class={`flex-1 min-w-0 ${p.rounded ?? (props.compact ? "rounded-xl" : "rounded-2xl")} overflow-hidden border border-border bg-muted/50`}
      >
        <Image
          src={p.url}
          onLoad={(e) => recordLoad(p.url, e)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: useContain() ? "contain" : "cover",
          }}
        />
      </View>
    );
  }

  return (
    <If when={imgs().length > 0}>
      {(() => {
        const list = imgs();
        const maxSingleH = props.maxSingleHeight ?? (props.compact ? 240 : 500);
        const radius = props.compact ? "rounded-xl" : "rounded-2xl";

        // 1 Image: Natural full-frame display (zero forced crop unless extreme long-image)
        if (list.length === 1) {
          const url = list[0];
          const r = () => getRatio(url, 16 / 10);
          const isLong = () => r() < 0.45;
          const isPortrait = () => !isLong() && r() < 1.0;

          const singleRatio = () => clamp(r(), 0.45, 2.5);

          return (
            <If
              when={isLong()}
              else={
                <View
                  testID={props.testID}
                  onPress={() => props.onOpen(0)}
                  role="button"
                  style={{
                    cursor: "pointer",
                    width: "100%",
                    maxWidth: isPortrait() ? Math.max(180, Math.round(maxSingleH * singleRatio())) : undefined,
                    aspectRatio: singleRatio(),
                  }}
                  class={`${radius} overflow-hidden border border-border bg-muted/40`}
                >
                  <Image
                    src={url}
                    onLoad={(e) => recordLoad(url, e)}
                    style={{ width: "100%", height: "100%", objectFit: "contain" }}
                  />
                </View>
              }
            >
              <View
                testID={props.testID}
                onPress={() => props.onOpen(0)}
                role="button"
                style={{
                  cursor: "pointer",
                  width: "100%",
                  maxWidth: props.compact ? 280 : 440,
                  height: maxSingleH,
                }}
                class={`${radius} overflow-hidden border border-border bg-muted/40 relative`}
              >
                <Image
                  src={url}
                  onLoad={(e) => recordLoad(url, e)}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    objectPosition: "top",
                  }}
                />
                <View
                  style={{ pointerEvents: "none" }}
                  class="absolute right-2.5 bottom-2.5 rounded-full bg-black/65 px-2.5 py-1"
                >
                  <Text class="text-[11px] font-medium text-white">长图 · 点击看全图</Text>
                </View>
              </View>
            </If>
          );
        }

        // 2 Images: Side-by-side preserving average natural aspect ratio (e.g. two 16:9 stay 16:9)
        if (list.length === 2) {
          const avgRatio = () => clamp((getRatio(list[0], 16 / 10) + getRatio(list[1], 16 / 10)) / 2, 0.72, 1.95);
          return (
            <View class="flex-row gap-2.5">
              <Tile url={list[0]} idx={0} targetRatio={avgRatio()} rounded={radius} />
              <Tile url={list[1]} idx={1} targetRatio={avgRatio()} rounded={radius} />
            </View>
          );
        }

        // 3 Images: Hero top + 2-up bottom
        if (list.length === 3) {
          const topRatio = () => clamp(getRatio(list[0], 16 / 9), 1.15, 2.0);
          const botRatio = () => clamp((getRatio(list[1], 1.2) + getRatio(list[2], 1.2)) / 2, 0.85, 1.8);
          return (
            <View class="flex-col gap-2.5">
              <View class="flex-row">
                <Tile url={list[0]} idx={0} targetRatio={topRatio()} rounded={radius} />
              </View>
              <View class="flex-row gap-2.5">
                <Tile url={list[1]} idx={1} targetRatio={botRatio()} rounded={radius} />
                <Tile url={list[2]} idx={2} targetRatio={botRatio()} rounded={radius} />
              </View>
            </View>
          );
        }

        // 4 Images: Balanced 2x2 grid adapting to average ratio
        if (list.length === 4) {
          const avg = () =>
            clamp(
              list.reduce((sum, u) => sum + getRatio(u, 4 / 3), 0) / 4,
              0.85,
              1.65
            );
          return (
            <View class="flex-col gap-2">
              <View class="flex-row gap-2">
                <Tile url={list[0]} idx={0} targetRatio={avg()} rounded={radius} />
                <Tile url={list[1]} idx={1} targetRatio={avg()} rounded={radius} />
              </View>
              <View class="flex-row gap-2">
                <Tile url={list[2]} idx={2} targetRatio={avg()} rounded={radius} />
                <Tile url={list[3]} idx={3} targetRatio={avg()} rounded={radius} />
              </View>
            </View>
          );
        }

        // 5-9 Images: Crisp 3-column grid
        const avg = () =>
          clamp(
            list.reduce((sum, u) => sum + getRatio(u, 1), 0) / list.length,
            0.85,
            1.35
          );
        const rows: { url: string; idx: number }[][] = [];
        for (let i = 0; i < list.length; i += 3) {
          rows.push(list.slice(i, i + 3).map((url, offset) => ({ url, idx: i + offset })));
        }
        return (
          <View class="flex-col gap-2">
            <Each of={rows}>
              {(row) => (
                <View class="flex-row gap-2">
                  <Each of={row()}>
                    {(item) => (
                      <Tile
                        url={item().url}
                        idx={item().idx}
                        targetRatio={avg()}
                        rounded="rounded-xl"
                      />
                    )}
                  </Each>
                  <If when={row().length < 3}>
                    <Each of={Array.from({ length: 3 - row().length }, (_, i) => i)}>
                      {() => <View class="flex-1" />}
                    </Each>
                  </If>
                </View>
              )}
            </Each>
          </View>
        );
      })()}
    </If>
  );
}
