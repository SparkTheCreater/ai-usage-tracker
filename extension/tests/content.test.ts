import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("控制台内容脚本", () => {
  it("DeepSeek 会读取 localStorage.userToken 并上报给后台", async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn(async () => ({ ok: true }));
    const listeners: Record<string, Function[]> = {};
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    vi.stubGlobal("localStorage", {
      getItem: vi.fn((key: string) => (key === "userToken" ? "  ds-token  " : null)),
    });
    vi.stubGlobal("window", {
      addEventListener: vi.fn((type: string, fn: Function) => {
        listeners[type] ??= [];
        listeners[type].push(fn);
      }),
    });

    await import("../src/content/deepseek.js");
    expect(sendMessage).toHaveBeenCalledWith({ type: "DEEPSEEK_USER_TOKEN", token: "ds-token" });

    sendMessage.mockClear();
    vi.advanceTimersByTime(30_000);
    expect(sendMessage).toHaveBeenCalledWith({ type: "DEEPSEEK_USER_TOKEN", token: "ds-token" });
  });

  it("Kimi 会读取 token、刷新令牌与组织，并带上当前站点 origin", async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    vi.stubGlobal("localStorage", {
      getItem: vi.fn((key: string) => {
        if (key === "token") return "kimi-token";
        if (key === "rtoken") return "kimi-refresh";
        if (key === "currentOrganizationId") return "org-1";
        return null;
      }),
    });
    vi.stubGlobal("location", { origin: "https://platform.moonshot.cn" });
    vi.stubGlobal("window", { addEventListener: vi.fn() });

    await import("../src/content/kimi-platform.js");
    expect(sendMessage).toHaveBeenCalledWith({
      type: "KIMI_CONSOLE_SESSION",
      origin: "https://platform.moonshot.cn",
      token: "kimi-token",
      refreshToken: "kimi-refresh",
      organizationId: "org-1",
    });
  });
});

  it("没有 token 时仍上报空字符串，不把字段丢掉", async () => {
    const sendMessage = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    vi.stubGlobal("localStorage", { getItem: vi.fn(() => null) });
    vi.stubGlobal("location", { origin: "https://platform.moonshot.cn" });
    vi.stubGlobal("window", { addEventListener: vi.fn() });

    await import("../src/content/deepseek.js");
    expect(sendMessage).toHaveBeenCalledWith({ type: "DEEPSEEK_USER_TOKEN", token: "" });

    sendMessage.mockClear();
    vi.resetModules();
    await import("../src/content/kimi-platform.js");
    expect(sendMessage).toHaveBeenCalledWith({
      type: "KIMI_CONSOLE_SESSION",
      origin: "https://platform.moonshot.cn",
      token: "",
      refreshToken: undefined,
      organizationId: undefined,
    });
  });
