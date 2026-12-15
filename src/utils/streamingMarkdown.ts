/**
 * [INPUT]: pure string transformations with zero external dependencies
 * [OUTPUT]: exports repairStreamingMarkdown to heal incomplete Markdown syntax (fences, inline code, bold, italic, strikethrough, trailing broken links/images, display math) during live AI token streaming
 * [POS]: Shared streaming Markdown stabilizer consumed by AiArtifactMessage across Article, Media, and Book AI Q&A panels
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

const FENCE_LINE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

interface FenceScan {
  open: boolean;
  outside: string;
  fenceMarker: string;
}

function scanFences(md: string): FenceScan {
  let open = false;
  let fenceMarker = "";
  const outside: string[] = [];
  for (const line of md.split(/\r?\n/)) {
    const m = FENCE_LINE.exec(line);
    if (m) {
      const marker = m[1]![0]!;
      if (!open) {
        open = true;
        fenceMarker = m[1]!;
        continue;
      }
      if (
        marker === fenceMarker[0] &&
        m[1]!.length >= fenceMarker.length &&
        /^[ \t]*$/.test(m[2] ?? "")
      ) {
        open = false;
        fenceMarker = "";
        continue;
      }
      continue;
    }
    if (!open) outside.push(line);
  }
  return { open, outside: outside.join("\n"), fenceMarker };
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i--) backslashes++;
  return backslashes % 2 === 1;
}

function isBulletMarker(text: string, index: number): boolean {
  const next = text[index + 1];
  if (next !== " " && next !== "\t") return false;
  for (let i = index - 1; i >= 0; i--) {
    const c = text[i];
    if (c === "\n") return true;
    if (c !== " " && c !== "\t") return false;
  }
  return true;
}

function balanceInlineCode(line: string): string {
  if (!line.includes("`")) return line;
  let inCode = false;
  let openTicks = 0;
  for (let i = 0; i < line.length; ) {
    if (line[i] !== "`" || isEscaped(line, i)) {
      i++;
      continue;
    }
    let end = i;
    while (end < line.length && line[end] === "`") end++;
    const len = end - i;
    if (!inCode) {
      inCode = true;
      openTicks = len;
    } else if (len === openTicks) {
      inCode = false;
      openTicks = 0;
    }
    i = end;
  }
  if (!inCode || openTicks <= 0) return line;
  return line + "`".repeat(openTicks);
}

function scanStarDelim(
  text: string,
  delim: "**" | "*",
): { count: number; last: number; mixed: boolean } {
  let count = 0;
  let last = -1;
  let mixed = false;
  let inCode = false;
  for (let i = 0; i < text.length; ) {
    const ch = text[i]!;
    if (ch === "`" && !isEscaped(text, i)) {
      inCode = !inCode;
      i++;
      continue;
    }
    if (inCode || ch !== "*" || isEscaped(text, i)) {
      i++;
      continue;
    }
    let runEnd = i;
    while (runEnd < text.length && text[runEnd] === "*") runEnd++;
    const runLen = runEnd - i;
    if (runLen >= 3) {
      mixed = true;
    } else if (delim === "**" && runLen === 2) {
      count += 1;
      last = i;
    } else if (delim === "*" && runLen === 1 && !isBulletMarker(text, i)) {
      count += 1;
      last = i;
    }
    i = runEnd;
  }
  return { count, last, mixed };
}

function balanceEmphasis(line: string, delim: "**" | "*"): string {
  if (!line.includes(delim)) return line;
  const { count, last, mixed } = scanStarDelim(line, delim);
  if (mixed || count % 2 === 0 || last < 0) return line;
  const rest = line.slice(last + delim.length);
  if (!rest.trim() || rest.includes("`") || /^\s/.test(rest)) return line;
  return line + delim;
}

function balanceStrike(line: string): string {
  if (!line.includes("~~")) return line;
  let count = 0;
  let last = -1;
  let inCode = false;
  for (let i = 0; i < line.length; ) {
    if (line[i] === "`" && !isEscaped(line, i)) {
      inCode = !inCode;
      i++;
      continue;
    }
    if (!inCode && line[i] === "~" && line[i + 1] === "~" && !isEscaped(line, i)) {
      count += 1;
      last = i;
      i += 2;
      continue;
    }
    i++;
  }
  if (count % 2 === 0 || last < 0) return line;
  const rest = line.slice(last + 2);
  if (!rest.trim() || rest.includes("`") || /^\s/.test(rest)) return line;
  return line + "~~";
}

/** Hide half-streamed trailing `![alt](url...` or `[label](url...` fragments so raw brackets do not flash. */
function repairTrailingLinkOrImage(line: string): string {
  // Incomplete trailing image `![alt](partial...` or `![alt`
  const incompleteImg = /!\[[^\]\n]*(?:\]\([^)\n]*)?$/;
  if (incompleteImg.test(line)) {
    return line.replace(incompleteImg, "");
  }
  // Incomplete trailing link `[label](partial...` -> render visible label text cleanly
  const incompleteLink = /\[([^\]\n]+)\]\([^)\n]*$/;
  const m = incompleteLink.exec(line);
  if (m && m[1]) {
    return line.slice(0, m.index) + m[1];
  }
  return line;
}

function repairTrailingDisplayMath(md: string): string {
  let count = 0;
  for (let i = 0; i < md.length - 1; i++) {
    if (md[i] === "$" && md[i + 1] === "$" && !isEscaped(md, i)) {
      count += 1;
      i += 1;
    }
  }
  if (count % 2 === 1) {
    return md.endsWith("\n") ? `${md}$$` : `${md}\n$$`;
  }
  return md;
}

/**
 * Heals incomplete Markdown constructs at the tail of a live streaming chunk
 * without mutating already-complete blocks. Safe to call on every token frame.
 */
export function repairStreamingMarkdown(markdown: string): string {
  if (!markdown) return "";

  const fence = scanFences(markdown);
  if (fence.open) {
    // Close an open fenced code block cleanly so TextView renders a proper code block
    const suffix = markdown.endsWith("\n") ? fence.fenceMarker : `\n${fence.fenceMarker}`;
    return markdown + suffix;
  }

  // Only heal inline syntax on the last non-empty line to avoid touching earlier paragraphs
  const lastNl = markdown.lastIndexOf("\n");
  const head = lastNl >= 0 ? markdown.slice(0, lastNl + 1) : "";
  let tail = lastNl >= 0 ? markdown.slice(lastNl + 1) : markdown;

  if (!FENCE_LINE.test(tail)) {
    tail = repairTrailingLinkOrImage(tail);
    tail = balanceInlineCode(tail);
    tail = balanceEmphasis(tail, "**");
    tail = balanceEmphasis(tail, "*");
    tail = balanceStrike(tail);
  }

  return repairTrailingDisplayMath(head + tail);
}
