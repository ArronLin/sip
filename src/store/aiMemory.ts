/**
 * [INPUT]: depends on nsh (signal), sipSettings / updateSipTypography / notify from ./appStore, and aiMemoryPrompt utils
 * [OUTPUT]: exports DEFAULT_AI_MEMORY_TEMPLATE, aiMemoryModalOpen, openAiMemoryModal, closeAiMemoryModal, getAiMemoryMarkdown, saveAiMemoryMarkdown, buildAiMemoryPromptPrefix
 * [POS]: Transparent, user-editable Markdown reading memory (MEMORY.md) shared across AI companion, deep reading, and settings
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal } from "nsh";
import { DEFAULT_AI_MEMORY_TEMPLATE, formatAiMemoryPrefix } from "../utils/aiMemoryPrompt";
import { notify, sipSettings, updateSipTypography } from "./appStore";

export { DEFAULT_AI_MEMORY_TEMPLATE };

export const aiMemoryModalOpen = signal(false);

export function openAiMemoryModal() {
  aiMemoryModalOpen.set(true);
}

export function closeAiMemoryModal() {
  aiMemoryModalOpen.set(false);
}

export function getAiMemoryMarkdown(): string {
  return (sipSettings().aiMemoryMarkdown ?? "").trim();
}

export async function saveAiMemoryMarkdown(markdown: string): Promise<void> {
  const normalized = markdown.trim();
  await updateSipTypography({ aiMemoryMarkdown: normalized });
  notify(normalized ? "已保存 AI 阅读记忆（MEMORY.md）" : "已清空 AI 阅读记忆");
}

export function buildAiMemoryPromptPrefix(rawMemory = getAiMemoryMarkdown()): string {
  return formatAiMemoryPrefix(rawMemory);
}
