/**
 * [INPUT]: depends on Image/Text/View from "nsh" and platformBadgeMeta/resolveSocialMediaUrl from "../utils/socialMeta"
 * [OUTPUT]: exports SocialAvatar circular author avatar with micro bottom-right platform brand badge
 * [POS]: Shared social identity component used in StreamList rows, ArticleReader masthead, and SocialStreamView card headers
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Image, Text, View } from "nsh";
import { platformBadgeMeta, resolveSocialMediaUrl } from "../utils/socialMeta";

export function SocialAvatar(props: {
  avatar?: string | null;
  author: string;
  platform?: string | null;
  size?: number;
  showPlatformBadge?: boolean;
  ringBgClass?: string;
}) {
  const sz = () => props.size ?? 22;
  const badgeSz = () => Math.max(11, Math.round(sz() * 0.48));
  const spec = () => platformBadgeMeta(props.platform);
  const resolved = () => (props.avatar ? resolveSocialMediaUrl(props.avatar, "image") : "");
  const initial = () => {
    const clean = (props.author || "").replace(/^@+/, "").trim();
    return (clean || "动").slice(0, 1).toUpperCase();
  };

  return (
    <View
      class="relative"
      style={{ width: sz(), height: sz(), flexShrink: 0 }}
    >
      <If
        when={Boolean(resolved())}
        else={
          <View
            class="rounded-full bg-[#F3EFE8] dark:bg-[#262420] items-center justify-center border border-black/[0.06] dark:border-white/[0.08]"
            style={{ width: sz(), height: sz() }}
          >
            <Text
              class="font-semibold text-[#AF490C] dark:text-[#FFA45C]"
              style={{ fontSize: Math.max(9.5, Math.round(sz() * 0.44)) }}
            >
              {initial()}
            </Text>
          </View>
        }
      >
        <Image
          src={resolved()}
          class="rounded-full bg-[#F3EFE8] dark:bg-[#262420] border border-black/[0.06] dark:border-white/[0.08] object-cover"
          style={{ width: sz(), height: sz() }}
        />
      </If>
      <If when={props.showPlatformBadge !== false}>
        <View
          class={`rounded-full items-center justify-center border ${
            props.ringBgClass ?? "border-white dark:border-[#181715]"
          }`}
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            width: badgeSz(),
            height: badgeSz(),
            backgroundColor: spec().badgeBg,
            borderWidth: 1.5,
          }}
        >
          <Text
            class="font-bold"
            style={{
              fontSize: Math.max(6.5, Math.round(badgeSz() * 0.62)),
              lineHeight: badgeSz(),
              color: spec().badgeFg,
            }}
          >
            {spec().glyph}
          </Text>
        </View>
      </If>
    </View>
  );
}
