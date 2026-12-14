/**
 * [INPUT]: depends on View/Text from "nsh", Icon from "nsh-icon", and platformBadgeMeta from "../utils/socialMeta"
 * [OUTPUT]: exports PLATFORM_SVG_URIS and PlatformIcon (crisp zero-network vector brand icons & rounded platform badges)
 * [POS]: Shared social platform iconography component used across StreamList, SocialAvatar, SocialStreamView, and ArticleReader
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { View } from "nsh";
import { Icon } from "nsh-icon";
import { platformBadgeMeta } from "../utils/socialMeta";

function svgUri(body: string): string {
  const raw = `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'>${body}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(raw)}`;
}

export const PLATFORM_SVG_URIS: Record<string, string> = {
  x: svgUri(
    "<path fill='currentColor' d='M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z'/>"
  ),
  weibo: svgUri(
    "<path fill-rule='evenodd' fill='currentColor' d='M10.2 9.4C5.9 9.4 2.5 11.8 2.5 14.9s3.4 5.5 7.7 5.5 7.7-2.4 7.7-5.5-3.4-5.5-7.7-5.5zm-.9 2.7a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zm0 1.4a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8z'/><path stroke='currentColor' stroke-width='2' stroke-linecap='round' fill='none' d='M14.1 6.7a4.6 4.6 0 0 1 4.2 4.2M15.4 3.7a7.8 7.8 0 0 1 6.9 6.9'/>"
  ),
  bluesky: svgUri(
    "<path fill='currentColor' d='M5.6 4.2c2.5 1.9 5.3 5.7 6.4 7.8 1.1-2.1 3.9-5.9 6.4-7.8 1.8-1.4 4.6-2.4 4.6 1 0 .7-.4 5.7-.6 6.5-.8 2.8-3.6 3.5-6.2 3.1 4.4.7 5.6 3.2 3.1 5.7-4.6 4.7-6.6-1.2-7.1-2.7l-.2-.4-.2.4c-.5 1.5-2.5 7.4-7.1 2.7-2.5-2.5-1.3-5 3.1-5.7-2.6.4-5.4-.3-6.2-3.1C1.4 10.9 1 5.9 1 5.2c0-3.4 2.8-2.4 4.6-1z'/>"
  ),
  jike: svgUri(
    "<path fill='currentColor' d='M15.8 4.2v10.1c0 3.4-2.3 5.6-5.7 5.6-2.2 0-4-1-5-2.6l2.5-1.6c.5.9 1.3 1.4 2.4 1.4 1.6 0 2.5-.9 2.5-2.8V4.2h3.3z'/>"
  ),
  threads: svgUri(
    "<path fill='currentColor' d='M16.1 11.2c-.3-2.5-1.7-4-4.2-4-1.7 0-3.1.8-3.8 2.1l1.9 1.1c.4-.8 1.1-1.2 1.9-1.2 1.1 0 1.8.6 1.9 1.7-.9-.2-1.9-.3-2.9-.2-2.6.2-4.2 1.6-4.1 3.7.1 2.1 1.7 3.5 4 3.5 1.8 0 3.2-.8 3.9-2.2.4 1.3 1.3 2.1 2.7 2.1 2 0 3.2-1.8 3.2-4.8 0-4.9-3.6-8.4-8.8-8.4-5.4 0-9.2 3.8-9.2 9.1 0 5.4 3.7 9 9.3 9 2.4 0 4.4-.6 6-1.7l-1.2-1.7c-1.3.9-2.8 1.4-4.7 1.4-4.4 0-7.2-2.8-7.2-7s2.8-7.1 7.1-7.1c4.1 0 6.8 2.7 6.8 6.5 0 1.8-.5 2.9-1.2 2.9-.6 0-.9-.5-.9-1.5zm-4.9 4.5c-1.2 0-2-.6-2-1.6 0-1 .8-1.6 2.2-1.7.8-.1 1.6 0 2.3.2-.2 1.9-1.1 3.1-2.5 3.1z'/>"
  ),
  mastodon: svgUri(
    "<path fill='currentColor' d='M20.3 14.1c-.3 1.6-2.7 3.3-5.4 3.6-1.4.2-2.8.3-4.3.2-2.4-.1-4.2-.6-4.2-.6 0 .3.1.6.1.9.3 2.2 2.2 2.3 4 2.4 1.8.1 3.5-.4 3.5-.4l.1 1.7s-1.3.7-3.6.8c-1.3.1-2.8 0-4.7-.5-4-1.1-4.7-5.4-4.8-9.8V7.8C3 4 5.5 2.9 5.5 2.9c2-.9 5.5-1.3 9.1-1.3h.2c3.6 0 7.1.4 9.1 1.3 0 0 2.5 1.1 2.5 4.9 0 0-.1 2.8-.6 5.3zM17.2 8.2c0-1.4-.4-2.5-1.1-3.3-.7-.8-1.7-1.2-2.9-1.2-1.4 0-2.4.5-3.1 1.6l-.7 1.1-.7-1.1C8 4.2 7 3.7 5.6 3.7c-1.2 0-2.2.4-2.9 1.2-.7.8-1.1 1.9-1.1 3.3v6.5h2.4V8.4c0-1.3.6-2 1.7-2 1.2 0 1.9.8 1.9 2.4v3.4h2.4V8.8c0-1.6.6-2.4 1.9-2.4 1.1 0 1.7.7 1.7 2v6.3h2.4V8.2z'/>"
  ),
  xiaohongshu: svgUri(
    "<path fill='currentColor' d='M6 3.5h12A2.5 2.5 0 0 1 20.5 6v12a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18V6A2.5 2.5 0 0 1 6 3.5zm3.3 5.2H7.2v6.6h2.1v-2.4h2.5v2.4h2.1V8.7h-2.1v2.3H9.3zm6.9 0h-2v6.6h2v-6.6z'/>"
  ),
  zhihu: svgUri(
    "<path fill='currentColor' d='M11.6 15.8h-2l-.9 3.6c-.1.4-.4.7-.9.7H6.2l.8-4.3H4.6c-.5 0-.9-.4-.9-.9s.4-.9.9-.9h2.7l.4-2.6H5.1c-.5 0-.9-.4-.9-.9s.4-.9.9-.9H8l.3-2H6.4l-.8 1.4c-.3.5-.9.6-1.3.3-.4-.3-.6-.9-.3-1.3l1.7-3c.2-.3.5-.5.8-.5h5.2c.5 0 .9.4.9.9s-.4.9-.9.9H9.9l-.3 2h2.2c.5 0 .9.4.9.9s-.4.9-.9.9H9.4l-.4 2.6h2.6c.5 0 .9.4.9.9s-.4.9-.9.9zm8.4 1.9c0 .9-.7 1.6-1.6 1.6h-3.8c-.9 0-1.6-.7-1.6-1.6V6.3c0-.9.7-1.6 1.6-1.6h3.8c.9 0 1.6.7 1.6 1.6v11.4zm-5.1-.4h3.2V6.7h-3.2v10.6z'/>"
  ),
  reddit: svgUri(
    "<circle cx='12' cy='13.5' r='6.2' fill='none' stroke='currentColor' stroke-width='2'/><circle cx='9.8' cy='13.2' r='1.1' fill='currentColor'/><circle cx='14.2' cy='13.2' r='1.1' fill='currentColor'/><path stroke='currentColor' stroke-width='1.8' stroke-linecap='round' fill='none' d='M9.5 16c.8.8 4.2.8 5 0M12 7.3L13.6 4l2.7.7'/><circle cx='17.5' cy='5' r='1.3' fill='currentColor'/>"
  ),
  github: svgUri(
    "<path fill='currentColor' d='M12 2C6.48 2 2 6.58 2 12.26c0 4.54 2.87 8.39 6.84 9.75.5.09.68-.22.68-.49v-1.73c-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.85.09-.66.35-1.12.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.31.1-2.73 0 0 .84-.27 2.75 1.05A9.3 9.3 0 0 1 12 6.84c.85 0 1.7.12 2.5.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.42.2 2.47.1 2.73.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9v2.81c0 .27.18.59.69.49A10.25 10.25 0 0 0 22 12.26C22 6.58 17.52 2 12 2z'/>"
  ),
  hn: svgUri(
    "<path fill='currentColor' d='M6.5 4h2.9l2.6 5.5L14.6 4h2.9l-4.2 8.3V20h-2.6v-7.7L6.5 4z'/>"
  ),
  substack: svgUri(
    "<path fill='currentColor' d='M5 4h14v2.3H5V4zm0 4.3h14v2.3H5V8.3zM5 12.6v7.9l7-3.9 7 3.9v-7.9H5z'/>"
  ),
  v2ex: svgUri(
    "<path fill='currentColor' d='M4.5 5h3.2L12 15.8 16.3 5h3.2l-6 14h-3L4.5 5z'/>"
  ),
  bilibili: svgUri(
    "<rect x='3.5' y='6.5' width='17' height='12.5' rx='3.2' fill='none' stroke='currentColor' stroke-width='2'/><path stroke='currentColor' stroke-width='2' stroke-linecap='round' fill='none' d='M8.5 4l2 2.5M15.5 4l-2 2.5M8.5 11.5v2M15.5 11.5v2'/>"
  ),
  rsshub: svgUri(
    "<path stroke='currentColor' stroke-width='2.2' stroke-linecap='round' fill='none' d='M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14'/><circle cx='6' cy='18' r='2' fill='currentColor'/>"
  ),
};

function platformSvgFor(platform?: string | null): string {
  const key = (platform ?? "").trim().toLowerCase();
  return PLATFORM_SVG_URIS[key] ?? PLATFORM_SVG_URIS.rsshub;
}

export function PlatformIcon(props: {
  platform?: string | null;
  size?: number;
  variant?: "badge" | "glyph";
  class?: string;
  bordered?: boolean;
  ringBgClass?: string;
}) {
  const sz = () => props.size ?? 14;
  const spec = () => platformBadgeMeta(props.platform);
  const svg = () => platformSvgFor(props.platform);

  if (props.variant === "glyph") {
    return (
      <Icon
        icon={svg()}
        size={sz()}
        strokeWidth={null}
        class={props.class ?? "text-[#6B6761] dark:text-[#ABA69E]"}
      />
    );
  }

  const iconSz = () => Math.max(7, Math.round(sz() * 0.62));
  return (
    <View
      class={`${props.bordered ? "rounded-full" : "rounded-[4px]"} items-center justify-center ${spec().badgeContainerClass} ${
        props.bordered ? `border ${props.ringBgClass ?? "border-white dark:border-[#181715]"}` : ""
      }`}
      style={{
        width: sz(),
        height: sz(),
        borderWidth: props.bordered ? 1.5 : 0,
        flexShrink: 0,
      }}
    >
      <Icon
        icon={svg()}
        size={iconSz()}
        strokeWidth={null}
        class={spec().badgeGlyphClass}
      />
    </View>
  );
}
