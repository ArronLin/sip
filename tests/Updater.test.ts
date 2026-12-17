/**
 * [INPUT]: depends on expect, test from "nsh/test" and updater helpers from ../src/utils/updater
 * [OUTPUT]: verifies native-first update priority, error surfacing (no false "up to date"), byte/percentage progress formatting, and AbortError detection
 * [POS]: Automated regression suite guarding Sip's dual-track OTA & native shell auto-updater
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import {
  formatUpdateBytes,
  formatUpdateProgressText,
  isAbortError,
  resolveAvailableUpdate,
} from "../src/utils/updater";

test("resolveAvailableUpdate prioritizes native app update over TSX hot-package", async () => {
  let pkgCalled = false;
  const res = await resolveAvailableUpdate({
    checkApp: async () => ({
      version: "0.3.7",
      notes: "native backend upgrade",
      url: "https://github.com/joeseesun/sip/releases/download/v0.3.7/Sip.tar.gz",
      canInstall: true,
      shell: false,
    }),
    checkPkg: async () => {
      pkgCalled = true;
      return { version: "0.3.7", build: 17, notes: "ota hotfix", size: 9_800_000 };
    },
  });
  expect(res?.kind).toBe("app");
  if (res?.kind === "app") {
    expect(res.version).toBe("0.3.7");
    expect(res.canInstall).toBe(true);
    expect(res.shell).toBe(false);
  }
  expect(pkgCalled).toBe(false);
});

test("resolveAvailableUpdate falls back to hot-package when native shell is up to date", async () => {
  const res = await resolveAvailableUpdate({
    checkApp: async () => null,
    checkPkg: async () => ({
      version: "0.3.7",
      build: 18,
      notes: "tsx hotfix",
      size: 9_600_000,
    }),
  });
  expect(res?.kind).toBe("pkg");
  if (res?.kind === "pkg") {
    expect(res.build).toBe(18);
    expect(res.size).toBe(9_600_000);
  }
});

test("resolveAvailableUpdate surfaces network error instead of falsely reporting latest", async () => {
  let caught = "";
  try {
    await resolveAvailableUpdate({
      checkApp: async () => {
        throw new Error("TLS handshake failed");
      },
      checkPkg: async () => {
        throw new Error("TLS handshake failed");
      },
    });
  } catch (e) {
    caught = String(e);
  }
  expect(caught.includes("TLS handshake failed")).toBe(true);
});

test("resolveAvailableUpdate returns null only when both checks succeed with no update", async () => {
  const res = await resolveAvailableUpdate({
    checkApp: async () => null,
    checkPkg: async () => null,
  });
  expect(res).toBe(null);
});

test("formatUpdateBytes and formatUpdateProgressText render clear progress without NaN", () => {
  expect(formatUpdateBytes(0)).toBe("0 B");
  expect(formatUpdateBytes(512 * 1024)).toBe("512 KB");
  expect(formatUpdateBytes(9.6 * 1024 * 1024)).toBe("9.6 MB");

  const start = formatUpdateProgressText(0, 0);
  expect(start.pct).toBe(0);
  expect(start.text.includes("连接")).toBe(true);

  const mid = formatUpdateProgressText(6_300_000, 10_000_000);
  expect(mid.pct).toBe(63);
  expect(mid.text.includes("63%")).toBe(true);
  expect(mid.text.includes("MB")).toBe(true);

  const unknownTotal = formatUpdateProgressText(2 * 1024 * 1024, null);
  expect(unknownTotal.pct).toBe(0);
  expect(unknownTotal.text.includes("2.0 MB")).toBe(true);
});

test("isAbortError detects AbortError and ABORT_ERR accurately", () => {
  expect(isAbortError({ name: "AbortError" })).toBe(true);
  expect(isAbortError({ code: "ABORT_ERR" })).toBe(true);
  expect(isAbortError(new Error("Request aborted (ABORT_ERR)"))).toBe(true);
  expect(isAbortError(new Error("Connection reset by peer"))).toBe(false);
  expect(isAbortError(null)).toBe(false);
});
