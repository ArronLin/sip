/**
 * [INPUT]: none (pure string formatting utility)
 * [OUTPUT]: exports DEFAULT_AI_MEMORY_TEMPLATE and formatAiMemoryPrefix
 * [POS]: Cycle-free Markdown memory formatter shared by appStore and aiMemory store
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export const DEFAULT_AI_MEMORY_TEMPLATE = `# 我的阅读与伴读记忆（MEMORY.md）
<!-- 同时驱动「为你推荐」「随机漫步」偏好加权，以及 AI 伴读追问风格 -->

## 关注领域
- AI 产品与工程实践、独立开发、认知与商业本质

## 不想看 / 降权方向
- 标题党情绪宣泄、纯营销软文、低信息密度水文

## 伴读与回答风格
- 直接讲结论，先给核心洞察，再展开依据与反例
- 少用空洞套话，尽量结合原文具体段落或时间戳说明

## 翻译与生词偏好
- 保留常见技术术语英文原词（如 Agent、RAG、Eval、Latency）
- 解释英文长难句时附带自然中文意译与地道用法
`;

/**
 * Formats non-empty user Markdown memory into a concise context block for AI companion prompts.
 */
export function formatAiMemoryPrefix(rawMemory?: string | null): string {
  const clean = (rawMemory ?? "").trim();
  if (!clean) return "";
  return `[用户阅读记忆 MEMORY.md]\n${clean}\n[以上为长期偏好，回答时自然遵循，无需复述]\n\n`;
}

function extractMemoryTokens(text: string): string[] {
  const out = new Set<string>();
  const latin = text.toLowerCase().match(/[a-z][a-z0-9_-]{1,}/g) ?? [];
  for (const w of latin) out.add(w);
  const cjkRuns = text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length - 1; i++) {
      out.add(run.slice(i, i + 2));
    }
  }
  return [...out];
}

/**
 * Scores a candidate text against user MEMORY.md positive/negative preference sections.
 * Returns positive value for matching interests, negative for avoided topics, 0 when neutral/empty.
 */
export function scoreTextByMemory(text: string, rawMemory?: string | null): number {
  const md = (rawMemory ?? "").trim();
  if (!md || !text.trim()) return 0;
  const posLines: string[] = [];
  const negLines: string[] = [];
  let inNeg = false;
  let inStyle = false;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("<!--")) continue;
    if (line.startsWith("#")) {
      const lower = line.toLowerCase();
      inNeg = /不想看|降权|排除|屏蔽|避开|avoid|exclude|mute/.test(lower);
      inStyle = !inNeg && /伴读|回答风格|翻译|生词/.test(lower);
      continue;
    }
    if (inStyle) continue;
    if (inNeg) negLines.push(line);
    else posLines.push(line);
  }
  const haystack = text.toLowerCase();
  let score = 0;
  for (const tok of extractMemoryTokens(posLines.join(" "))) {
    if (haystack.includes(tok)) score += 1;
  }
  for (const tok of extractMemoryTokens(negLines.join(" "))) {
    if (haystack.includes(tok)) score -= 2;
  }
  return score;
}
