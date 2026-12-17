import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasNotebookLMSessionCookie,
  NOTEBOOKLM_SESSION_COOKIE_NAMES,
} from "../src/adapters/notebooklm-session.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("hasNotebookLMSessionCookie", () => {
  it("检测到任一 Google 会话 Cookie 即返回 true", async () => {
    const get = vi.fn(async ({ url, name }: { url: string; name: string }) => {
      if (url === "https://notebooklm.google.com" && name === "SID") {
        return { value: "sid-value" };
      }
      return undefined;
    });
    vi.stubGlobal("chrome", { cookies: { get } });

    await expect(hasNotebookLMSessionCookie()).resolves.toBe(true);
    expect(NOTEBOOKLM_SESSION_COOKIE_NAMES).toContain("__Secure-1PSID");
  });

  it("无 Cookie 或缺少 cookies API 时返回 false", async () => {
    vi.stubGlobal("chrome", { cookies: { get: vi.fn(async () => ({ value: "" })) } });
    await expect(hasNotebookLMSessionCookie()).resolves.toBe(false);

    vi.stubGlobal("chrome", {});
    await expect(hasNotebookLMSessionCookie()).resolves.toBe(false);
  });
});
