import { afterEach, describe, expect, it, vi } from "vitest";
import { GEMINI_WEB_ORIGIN } from "@ai-usage-tracker/shared";
import {
  GEMINI_SESSION_COOKIE_NAMES,
  hasGeminiSessionCookie,
} from "../src/adapters/gemini-session.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Gemini Web 会话 Cookie 检测", () => {
  it("按顺序检测 Google 会话 Cookie，命中后立即返回 true", async () => {
    const get = vi.fn(async ({ name }: { name: string }) =>
      name === "__Secure-3PSID" ? { value: "cookie-val" } : null,
    );
    vi.stubGlobal("chrome", { cookies: { get } });

    await expect(hasGeminiSessionCookie()).resolves.toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenNthCalledWith(1, {
      url: GEMINI_WEB_ORIGIN,
      name: GEMINI_SESSION_COOKIE_NAMES[0],
    });
    expect(get).toHaveBeenNthCalledWith(2, {
      url: GEMINI_WEB_ORIGIN,
      name: GEMINI_SESSION_COOKIE_NAMES[1],
    });
  });

  it("所有候选 Cookie 缺失或为空值时返回 false", async () => {
    const get = vi.fn(async () => ({ value: "" }));
    vi.stubGlobal("chrome", { cookies: { get } });

    await expect(hasGeminiSessionCookie()).resolves.toBe(false);
    expect(get).toHaveBeenCalledTimes(GEMINI_SESSION_COOKIE_NAMES.length);
  });
});
