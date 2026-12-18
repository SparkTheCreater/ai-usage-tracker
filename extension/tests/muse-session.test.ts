import { afterEach, describe, expect, it, vi } from "vitest";
import { hasMuseSessionCookie } from "../src/adapters/muse-session.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Muse Cookie 会话检测", () => {
  it("存在 muse.ai 非空 cookie 时返回 true", async () => {
    vi.stubGlobal("chrome", {
      cookies: {
        getAll: vi.fn(async () => [{ name: "session", value: "abc" }]),
      },
    });
    await expect(hasMuseSessionCookie()).resolves.toBe(true);
  });

  it("无 cookies API 或无非空 cookie 时返回 false", async () => {
    vi.stubGlobal("chrome", { cookies: { getAll: vi.fn(async () => []) } });
    await expect(hasMuseSessionCookie()).resolves.toBe(false);

    vi.stubGlobal("chrome", {});
    await expect(hasMuseSessionCookie()).resolves.toBe(false);
  });
});
