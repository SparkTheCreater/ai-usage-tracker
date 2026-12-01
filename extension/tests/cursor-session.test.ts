import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CURSOR_ORIGIN,
  CURSOR_SESSION_COOKIE_NAME,
  getCursorSessionCookie,
} from "../src/adapters/cursor-session.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getCursorSessionCookie", () => {
  it("读取 cursor.com 上 WorkosCursorSessionToken 的 value", async () => {
    const get = vi.fn(async () => ({ value: "session-token" }));
    vi.stubGlobal("chrome", { cookies: { get } });

    await expect(getCursorSessionCookie()).resolves.toBe("session-token");
    expect(get).toHaveBeenCalledWith({
      url: CURSOR_ORIGIN,
      name: CURSOR_SESSION_COOKIE_NAME,
    });
    expect(CURSOR_ORIGIN).toBe("https://cursor.com");
  });

  it("没有 cookie 或 value 为空时返回 undefined", async () => {
    vi.stubGlobal("chrome", { cookies: { get: vi.fn(async () => undefined) } });
    await expect(getCursorSessionCookie()).resolves.toBeUndefined();

    vi.stubGlobal("chrome", { cookies: { get: vi.fn(async () => ({ value: "" })) } });
    await expect(getCursorSessionCookie()).resolves.toBeUndefined();
  });
});
