/**
 * [INPUT]: depends on nsh (Clipboard, effect, signal, Text, View), TextInput from "nsh/base", aiMemory store, notify from appStore, SipDialog, SipButton, Icons
 * [OUTPUT]: exports AiMemoryDialog transparent Markdown editor for user reading preferences (MEMORY.md)
 * [POS]: Global AI reading memory dialog mounted in SipShell and accessible from Cmd+K or AI Settings
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  aiMemoryModalOpen,
  closeAiMemoryModal,
  DEFAULT_AI_MEMORY_TEMPLATE,
  getAiMemoryMarkdown,
  saveAiMemoryMarkdown,
} from "../store/aiMemory";
import { notify } from "../store/appStore";
import { Copy, Feather, RotateCcw } from "./Icons";
import { SipButton } from "./SipButton";
import { SipDialog } from "./SipDialog";

export function AiMemoryDialog() {
  const draft = signal("");
  const saving = signal(false);

  effect(() => {
    if (aiMemoryModalOpen()) {
      draft.set(getAiMemoryMarkdown());
    }
  });

  async function handleSave() {
    if (saving()) return;
    saving.set(true);
    try {
      await saveAiMemoryMarkdown(draft());
      closeAiMemoryModal();
    } finally {
      saving.set(false);
    }
  }

  return (
    <SipDialog
      open={aiMemoryModalOpen}
      onClose={closeAiMemoryModal}
      closeDisabled={saving}
      title="AI 阅读记忆（MEMORY.md）"
      subtitle="用纯 Markdown 写下你的关注领域、伴读口吻与术语偏好，所有精读与追问自动遵循。"
      titleIcon={Feather}
      size="lg"
      testID="ai-memory-dialog"
      footerLeft={
        <>
          <SipButton
            label="填入示例模板"
            icon={RotateCcw}
            variant="ghost"
            size="sm"
            onPress={() => draft.set(DEFAULT_AI_MEMORY_TEMPLATE)}
          />
          <SipButton
            label="复制"
            icon={Copy}
            variant="ghost"
            size="sm"
            disabled={() => !draft().trim()}
            onPress={() => {
              void Clipboard.writeText(draft());
              notify("已复制 MEMORY.md 内容");
            }}
          />
        </>
      }
      footerRight={
        <>
          <SipButton
            label="取消"
            variant="ghost"
            size="sm"
            disabled={saving}
            onPress={closeAiMemoryModal}
          />
          <SipButton
            label="保存记忆"
            loadingLabel="保存中…"
            variant="primary"
            size="sm"
            fixedWidth={96}
            loading={saving}
            onPress={() => void handleSave()}
          />
        </>
      }
    >
      <View class="p-5 gap-2.5">
        <Input
          testID="ai-memory-input"
          multiline
          value={draft()}
          onChange={(e) => draft.set(e.value)}
          placeholder={DEFAULT_AI_MEMORY_TEMPLATE}
          class="h-[280px] rounded-xl border border-border bg-background px-3.5 py-3 text-[12.5px] leading-[20px] font-mono text-foreground"
        />
        <View class="flex-row items-center justify-between">
          <Text class="text-[11px] text-muted-foreground">
            纯文本持久化在本机设置中，留空即停用长期记忆注入。
          </Text>
          <Text class="text-[11px] font-mono text-muted-foreground">
            {draft().trim().length} 字
          </Text>
        </View>
      </View>
    </SipDialog>
  );
}
