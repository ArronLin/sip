/**
 * [INPUT]: depends on sipSettings and updateSipTypography from ./appStore
 * [OUTPUT]: exports isFeatureTipDismissed, dismissFeatureTip, resetAllFeatureTips
 * [POS]: Persistent contextual feature-tip state store preventing repetitive onboarding noise
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { sipSettings, updateSipTypography } from "./appStore";

export function isFeatureTipDismissed(tipId: string): boolean {
  const list = sipSettings().dismissedTips ?? [];
  return list.includes(tipId);
}

export async function dismissFeatureTip(tipId: string): Promise<void> {
  const prev = sipSettings().dismissedTips ?? [];
  if (prev.includes(tipId)) return;
  await updateSipTypography({ dismissedTips: [...prev, tipId] });
}

export async function resetAllFeatureTips(): Promise<void> {
  await updateSipTypography({ dismissedTips: [] });
}
