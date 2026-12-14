/**
 * [INPUT]: depends on Image/Text/View from "nsh", PlatformIcon from "./PlatformIcon", and resolveSocialMediaUrl from "../utils/socialMeta"
 * [OUTPUT]: exports SocialAvatar circular author avatar with micro bottom-right vector platform brand badge
 * [POS]: Shared social identity component used in StreamList rows, ArticleReader masthead, and SocialStreamView card headers
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Image, Text, View } from "nsh";
import { resolveSocialMediaUrl } from "../utils/socialMeta";
import { PlatformIcon } from "./PlatformIcon";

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
            class="rounded-full bg-muted items-center justify-center border border-border"
            style={{ width: sz(), height: sz() }}
          >
            <Text
              class="font-semibold text-sip-accent"
              style={{ fontSize: Math.max(9.5, Math.round(sz() * 0.44)) }}
            >
              {initial()}
            </Text>
          </View>
        }
      >
        <Image
          src={resolved()}
          class="rounded-full bg-muted border border-border object-cover"
          style={{ width: sz(), height: sz() }}
        />
      </If>
      <If when={props.showPlatformBadge !== false}>
        <View
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
          }}
        >
          <PlatformIcon
            platform={props.platform}
            size={badgeSz()}
            variant="badge"
            bordered
            ringBgClass={props.ringBgClass ?? "border-card"}
          />
        </View>
      </If>
    </View>
  );
}
