/**
 * [INPUT]: depends on Image/openUrl/signal/effect/Text/Video/View from "nsh", Dialog from "nsh/base", Icons (ChevronLeft, ChevronRight, ExternalLink, Ico, X), SocialVideoMeta from "../types", and resolveSocialMediaUrl from "../utils/socialMeta"
 * [OUTPUT]: exports MediaLightbox component for full-screen image gallery zoom and full-screen video playback
 * [POS]: Shared full-screen Dialog lightbox replacing broken bare Overlay lightboxes across ArticleReader, SocialStreamView, and SocialVideoPlayer
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { effect, Image, openUrl, signal, Text, Video, View } from "nsh";
import { Dialog } from "nsh/base";
import type { SocialVideoMeta } from "../types";
import { resolveSocialMediaUrl } from "../utils/socialMeta";
import { ChevronLeft, ChevronRight, ExternalLink, Ico, X } from "./Icons";

export interface MediaLightboxProps {
  open: () => boolean;
  images?: () => string[];
  index?: () => number;
  onIndexChange?: (nextIdx: number) => void;
  video?: () => SocialVideoMeta | null;
  originUrl?: () => string | null;
  onClose: () => void;
}

export function MediaLightbox(props: MediaLightboxProps) {
  const videoFailed = signal(false);

  const imageList = () => props.images?.() ?? [];
  const activeVideo = () => props.video?.() ?? null;
  const totalImages = () => imageList().length;
  const activeIdx = () => {
    const total = totalImages();
    if (total === 0) return 0;
    const raw = props.index?.() ?? 0;
    return Math.max(0, Math.min(total - 1, raw));
  };
  const activeImageSrc = () => imageList()[activeIdx()] ?? "";

  effect(() => {
    const _v = activeVideo()?.url;
    const _o = props.open();
    videoFailed.set(false);
  });

  const externalHref = () => {
    const v = activeVideo();
    if (v) return props.originUrl?.() || v.url;
    return props.originUrl?.() || activeImageSrc();
  };

  function stepImage(delta: number) {
    const total = totalImages();
    if (total <= 1 || !props.onIndexChange) return;
    const next = (activeIdx() + delta + total) % total;
    props.onIndexChange(next);
  }

  return (
    <If when={props.open()}>
      <Dialog
        open={true}
        testID="media-lightbox"
        onOpenChange={(e) => {
          if (!e.open) props.onClose();
        }}
        animation="fade"
        backdropStyle={{ backgroundColor: "rgba(10, 10, 10, 0.90)" }}
        class="flex-1 relative"
      >
      {/* Full-screen click catcher behind interactive surfaces */}
      <View
        testID="media-lightbox-backdrop"
        onPress={props.onClose}
        focusable={false}
        class="absolute inset-0"
      />

      <View
        class="flex-1 flex-col justify-between p-5"
        style={{ pointerEvents: "box-none" }}
      >
        {/* Top Bar */}
        <View
          class="w-full flex-row items-center justify-between gap-4"
          style={{ pointerEvents: "box-none" }}
        >
          <View
            class="flex-row items-center gap-2.5 rounded-full bg-white/12 px-3 py-1 border border-white/15"
            style={{ pointerEvents: "auto" }}
            onPress={() => {}}
            focusable={false}
          >
            <Text class="text-[12px] font-medium text-white">
              {activeVideo()
                ? "视频全屏播放"
                : totalImages() > 1
                  ? `图片预览 · ${activeIdx() + 1} / ${totalImages()}`
                  : "图片预览"}
            </Text>
          </View>

          <View
            class="flex-row items-center gap-2"
            style={{ pointerEvents: "auto" }}
            onPress={() => {}}
            focusable={false}
          >
            <If when={Boolean(externalHref())}>
              <View
                onPress={() => {
                  const target = externalHref();
                  if (target) void openUrl(target);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-1.5 rounded-full bg-white/14 hover:bg-white/24 border border-white/20 active:opacity-75 px-3 py-1.5"
              >
                <Ico icon={ExternalLink} size={12.5} class="text-white" />
                <Text class="text-[12px] font-medium text-white">在浏览器打开</Text>
              </View>
            </If>
            <View
              testID="media-lightbox-close"
              onPress={props.onClose}
              role="button"
              style={{ cursor: "pointer" }}
              class="w-8 h-8 rounded-full bg-white/14 hover:bg-white/24 active:opacity-75 items-center justify-center border border-white/20"
            >
              <Ico icon={X} size={16} class="text-white" />
            </View>
          </View>
        </View>

        {/* Center Fullscreen Media Stage */}
        <View
          class="flex-1 w-full items-center justify-center py-4 px-8 min-h-0"
          style={{ pointerEvents: "box-none" }}
        >
          <If
            when={Boolean(activeVideo())}
            else={
              <View
                onPress={() => {}}
                focusable={false}
                class="items-center justify-center relative"
                style={{ width: "88%", height: "84%", pointerEvents: "auto" }}
              >
                <If when={Boolean(activeImageSrc())}>
                  <Image
                    testID="media-lightbox-image"
                    src={activeImageSrc()}
                    class="w-full h-full object-contain rounded-xl"
                  />
                </If>
                <If when={totalImages() > 1}>
                  <View
                    testID="media-lightbox-prev"
                    onPress={() => stepImage(-1)}
                    role="button"
                    style={{ cursor: "pointer", position: "absolute", left: 8 }}
                    class="w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 items-center justify-center active:opacity-75"
                  >
                    <Ico icon={ChevronLeft} size={20} class="text-white" />
                  </View>
                  <View
                    testID="media-lightbox-next"
                    onPress={() => stepImage(1)}
                    role="button"
                    style={{ cursor: "pointer", position: "absolute", right: 8 }}
                    class="w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 items-center justify-center active:opacity-75"
                  >
                    <Ico icon={ChevronRight} size={20} class="text-white" />
                  </View>
                </If>
              </View>
            }
          >
            {(() => {
              const v = activeVideo()!;
              const vUrl = resolveSocialMediaUrl(v.url, "video");
              const pUrl = v.poster ? resolveSocialMediaUrl(v.poster, "image") : undefined;
              return (
                <View
                  onPress={() => {}}
                  focusable={false}
                  class="rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl items-center justify-center"
                  style={{ width: "88%", height: "84%", pointerEvents: "auto" }}
                >
                  <If
                    when={!videoFailed()}
                    else={
                      <View class="items-center justify-center gap-3 px-6">
                        <Text class="text-[13.5px] font-medium text-[#EFECE6]">
                          内嵌播放器暂无法解码该视频流
                        </Text>
                        <View
                          onPress={() => {
                            const href = externalHref();
                            if (href) void openUrl(href);
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1.5 rounded-lg bg-[#E96F1A] hover:opacity-90 active:opacity-75 px-3.5 py-2"
                        >
                          <Ico icon={ExternalLink} size={13} class="text-white" />
                          <Text class="text-[12.5px] font-medium text-white">在浏览器观看</Text>
                        </View>
                      </View>
                    }
                  >
                    <Video
                      testID="media-lightbox-video"
                      src={vUrl}
                      poster={pUrl || undefined}
                      controls={true}
                      paused={false}
                      onError={() => videoFailed.set(true)}
                      class="w-full h-full"
                    />
                  </If>
                </View>
              );
            })()}
          </If>
        </View>

        <View style={{ height: 12 }} />
      </View>
      </Dialog>
    </If>
  );
}
