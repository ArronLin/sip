/**
 * [INPUT]: nsh/test and the article segmentation and batching helpers
 * [OUTPUT]: covers long articles, missing results and stale requests
 * [POS]: Offline regression tests using synthetic paragraphs only
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { extractTranslatableBlocks, translateArticleBatches } from "../src/utils/bilingual";

function paragraphs(count: number) {
  return Array.from({ length: count }, (_, i) => `An English paragraph number ${i + 1}.`);
}

test("long articles keep all eligible blocks and respect the native request limit", async () => {
  for (const size of [0, 1, 47, 48, 49, 68, 96, 97]) {
    const texts = paragraphs(size);
    const html = texts.map((text) => `<p>${text}</p>`).join("");
    const { translatableTexts } = extractTranslatableBlocks(html);
    expect(translatableTexts).toEqual(texts);
    const sizes: number[] = [];
    const output: Record<string, string> = {};
    const count = await translateArticleBatches(
      translatableTexts,
      async (batch) => {
        sizes.push(batch.length);
        return { translations: batch.map((text) => "译文 " + text) };
      },
      () => true,
      (map) => Object.assign(output, map),
    );
    expect(count).toBe(size);
    expect(sizes.length).toBe(Math.ceil(size / 48));
    expect(sizes.every((n) => n <= 48)).toBe(true);
    expect(texts.every((text) => output[text] === "译文 " + text)).toBe(true);
  }
});

test("a missing translation never shifts the next batch", async () => {
  const texts = paragraphs(49);
  const output: Record<string, string> = {};
  const count = await translateArticleBatches(
    texts,
    async (batch) => ({ translations: batch.map((text) => text === texts[47] ? null : "译文 " + text) }),
    () => true,
    (map) => Object.assign(output, map),
  );
  expect(count).toBe(48);
  expect(texts[47] in output).toBe(false);
  expect(output[texts[48]]).toBe("译文 " + texts[48]);
});

test("switching articles discards the in-flight result and stops later requests", async () => {
  let current = true;
  let calls = 0;
  const count = await translateArticleBatches(
    paragraphs(97),
    async (batch) => {
      calls++;
      current = false;
      return { translations: batch.map(() => "旧译文") };
    },
    () => current,
    () => { throw new Error("stale result"); },
  );
  expect(calls).toBe(1);
  expect(count).toBe(0);
});
