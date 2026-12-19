/**
 * [INPUT]: 复用 Popup 根层菜单、videoArtifacts 语言表和配对规则。
 * [OUTPUT]: VideoChoice 选择单项。VideoLanguages 联动解说与副字幕语言。
 * [POS]: 设置页和三类伴读栏共享视频选项，避免在窄栏铺开长列表。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, signal, Text, View } from "nsh";
import { VIDEO_LANGUAGES, type VideoLanguage, videoLanguages } from "../utils/videoArtifacts";
import { Check, ChevronDown, Ico } from "./Icons";
import { Popup, popupAnchor, SipPopoverCard } from "./Popup";

export function VideoChoice<T extends string>(props: {
  label: string;
  items: readonly { id: T; label: string }[];
  selected: () => T;
  onSelect: (id: T) => void;
  above?: boolean;
  testID?: string;
}) {
  const open = signal(false);
  const anchor = popupAnchor();
  const title = () => props.items.find((v) => v.id === props.selected())?.label ?? props.selected();
  return (
    <View class="flex-1 min-w-0">
      <View
        ref={anchor.ref}
        role="button"
        accessibilityLabel={props.label + " " + title()}
        testID={props.testID}
        style={{ cursor: "pointer", height: 30 }}
        class="flex-row items-center gap-1.5 px-2 rounded-md bg-secondary/70 hover:bg-secondary active:opacity-75"
        onPress={() => open.set(!open())}
      >
        <Text class="text-[11px] text-muted-foreground">{props.label}</Text>
        <Text class="flex-1 min-w-0 line-clamp-1 text-[11px] font-medium text-foreground">{title()}</Text>
        <Ico icon={ChevronDown} size={11} class="text-muted-foreground" />
      </View>
      <If when={open()}>
        <Popup anchor={anchor} above={props.above} align="start" close={() => open.set(false)}>
          <SipPopoverCard style={{ width: 180 }}>
            <Scroll style={{ height: Math.min(props.items.length, 9) * 29 }}>
              <Each of={props.items}>
                {(item) => (
                  <View
                    role="button"
                    style={{ cursor: "pointer", height: 29, flexShrink: 0 }}
                    class="flex-row items-center gap-2 px-2 rounded-md hover:bg-secondary active:opacity-75"
                    onPress={() => { props.onSelect(item().id); open.set(false); }}
                  >
                    <Text class="flex-1 min-w-0 text-[12px] text-foreground line-clamp-1">{item().label}</Text>
                    <If when={props.selected() === item().id}>
                      <Ico icon={Check} size={12} class="text-foreground" />
                    </If>
                  </View>
                )}
              </Each>
            </Scroll>
          </SipPopoverCard>
        </Popup>
      </If>
    </View>
  );
}

export function VideoLanguages(props: {
  primary: () => VideoLanguage;
  secondary: () => VideoLanguage;
  bilingual: () => boolean;
  voice: () => boolean;
  onChange: (values: { primaryLang: VideoLanguage; secondaryLang: VideoLanguage }) => void;
  above?: boolean;
}) {
  return (
    <View class="gap-1">
      <View class="flex-row gap-2">
        <VideoChoice
          label="主语言" testID="video-primary" above={props.above}
          items={VIDEO_LANGUAGES} selected={props.primary}
          onSelect={(value) => props.onChange(videoLanguages(value, props.secondary() === value ? props.primary() : props.secondary()))}
        />
        <If when={props.bilingual()}>
          <VideoChoice
            label="副字幕" testID="video-secondary" above={props.above}
            items={VIDEO_LANGUAGES.filter((v) => v.id !== props.primary())}
            selected={props.secondary}
            onSelect={(value) => props.onChange(videoLanguages(props.primary(), value))}
          />
        </If>
      </View>
      <If when={props.primary() !== "zh" && props.voice()}>
        <Text class="text-[11px] text-muted-foreground">英语优先用已配置的豆包，其他语言自动匹配 Edge 或系统音色。</Text>
      </If>
    </View>
  );
}
