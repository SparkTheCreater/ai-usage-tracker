import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearKimiConsoleSession,
  loadCache,
  loadDeepseekUserToken,
  loadKimiConsoleSession,
  loadSettings,
  normalizeRefreshInterval,
  saveCache,
  saveDeepseekUserToken,
  saveKimiConsoleSession,
  saveSettings,
} from "../src/storage.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function area(initial: Record<string, unknown> = {}) {
  const store = { ...initial };
  return {
    store,
    get: vi.fn(async (keys?: string | string[]) => {
      const list = keys === undefined ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
      const result: Record<string, unknown> = {};
      for (const key of list) {
        result[key] = store[key];
      }
      return result;
    }),
    set: vi.fn(async (payload: Record<string, unknown>) => {
      Object.assign(store, payload);
    }),
    remove: vi.fn(async (key: string) => {
      delete store[key];
    }),
  };
}

describe("插件存储", () => {
  it("normalizeRefreshInterval 只接受 5/15/30/60，其余回退到 15", () => {
    expect(normalizeRefreshInterval(5)).toBe(5);
    expect(normalizeRefreshInterval(30)).toBe(30);
    expect(normalizeRefreshInterval(999)).toBe(15);
    expect(normalizeRefreshInterval("nope")).toBe(15);
  });

  it("读取设置时补齐缺省值，并规范化刷新间隔", async () => {
    const local = area({ deepseekApiKey: "sk-a", refreshIntervalMinutes: 30 });
    vi.stubGlobal("chrome", { storage: { local, session: undefined } });
    const settings = await loadSettings();
    expect(settings.deepseekApiKey).toBe("sk-a");
    expect(settings.moonshotApiKey).toBe("");
    expect(settings.geminiAccountIndex).toBe("");
    expect(settings.syncToken).toBe("");
    expect(settings.demoMode).toBe(false);
    expect(settings.refreshIntervalMinutes).toBe(30);
    expect(settings.enabledProviders).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
    ]);
  });

  it("非法刷新间隔回退为 15，保存时只写入规范化后的字段", async () => {
    const local = area({ refreshIntervalMinutes: 999, enabledProviders: ["cursor", "bad", "deepseek"] });
    vi.stubGlobal("chrome", { storage: { local, session: undefined } });
    const loaded = await loadSettings();
    expect(loaded.refreshIntervalMinutes).toBe(15);
    expect(loaded.enabledProviders).toEqual(["deepseek", "cursor"]);
    await saveSettings({
      deepseekApiKey: "a",
      moonshotApiKey: "b",
      geminiAccountIndex: " 2 ",
      syncToken: "t",
      demoMode: true,
      refreshIntervalMinutes: 999,
      enabledProviders: ["grok-bot", "deepseek"],
    });
    expect(local.store).toMatchObject({
      deepseekApiKey: "a",
      moonshotApiKey: "b",
      geminiAccountIndex: "2",
      syncToken: "t",
      demoMode: true,
      refreshIntervalMinutes: 15,
      enabledProviders: ["deepseek", "grok-bot"],
    });
  });

  it("缓存缺失或历史不是数组时回退为空历史", async () => {
    const local = area({ moonshotHistory: "bad" });
    vi.stubGlobal("chrome", { storage: { local, session: undefined } });
    await expect(loadCache()).resolves.toMatchObject({
      deepseekHistory: [],
      moonshotHistory: [],
    });
    await saveCache({ lastSyncOk: true, lastSyncError: undefined, deepseekHistory: [] });
    expect(local.store.lastSyncOk).toBe(true);
  });

  it("读写 DeepSeek userToken，空值会清除存储", async () => {
    const local = area();
    vi.stubGlobal("chrome", { storage: { local, session: undefined } });
    await saveDeepseekUserToken("  tok  ");
    expect(local.store.deepseekUserToken).toBe("tok");
    await expect(loadDeepseekUserToken()).resolves.toBe("tok");
    await saveDeepseekUserToken("   ");
    expect(local.store.deepseekUserToken).toBeUndefined();
    await expect(loadDeepseekUserToken()).resolves.toBeUndefined();
  });

  it("优先从 session storage 读取 Kimi 控制台会话，并忽略空 organizationId", async () => {
    const session = area({
      kimiConsoleSession: {
        origin: "https://platform.kimi.com",
        token: "t1",
        refreshToken: "r1",
        organizationId: "",
      },
    });
    const local = area({
      kimiConsoleSession: { origin: "https://platform.kimi.com", token: "legacy" },
    });
    vi.stubGlobal("chrome", { storage: { local, session } });
    await expect(loadKimiConsoleSession()).resolves.toEqual({
      origin: "https://platform.kimi.com",
      token: "t1",
      refreshToken: "r1",
      organizationId: undefined,
    });

    await saveKimiConsoleSession({
      origin: "https://platform.moonshot.cn",
      token: "t2",
    });
    expect(session.store.kimiConsoleSession).toMatchObject({
      origin: "https://platform.moonshot.cn",
      token: "t2",
    });
  });

  it("session 无有效会话时回退到 local，并可清除会话", async () => {
    const session = area({ kimiConsoleSession: { origin: "https://platform.kimi.com" } });
    const local = area({
      kimiConsoleSession: { origin: "https://platform.kimi.com", token: "from-local" },
    });
    vi.stubGlobal("chrome", { storage: { local, session } });
    await expect(loadKimiConsoleSession()).resolves.toMatchObject({ token: "from-local" });
    await clearKimiConsoleSession();
    expect(session.store.kimiConsoleSession).toBeUndefined();
  });
});

  it("空字符串设置保持为空，session 存在时 token 写入 session 而非 local", async () => {
    const local = area({ deepseekApiKey: "", moonshotApiKey: "", syncToken: "" });
    const session = area();
    vi.stubGlobal("chrome", { storage: { local, session } });
    const settings = await loadSettings();
    expect(settings.deepseekApiKey).toBe("");
    expect(settings.moonshotApiKey).toBe("");
    expect(settings.syncToken).toBe("");

    await saveDeepseekUserToken("sess-token");
    expect(session.store.deepseekUserToken).toBe("sess-token");
    expect(local.store.deepseekUserToken).toBeUndefined();
    await expect(loadDeepseekUserToken()).resolves.toBe("sess-token");

    await clearKimiConsoleSession();
    expect(session.remove).toHaveBeenCalledWith("kimiConsoleSession");
    const sessionEmpty = area({
      kimiConsoleSession: { origin: "https://platform.kimi.com", token: "" },
    });
    const localValid = area({
      kimiConsoleSession: { origin: "https://platform.kimi.com", token: "from-local" },
    });
    vi.stubGlobal("chrome", { storage: { local: localValid, session: sessionEmpty } });
    await expect(loadKimiConsoleSession()).resolves.toMatchObject({ token: "from-local" });

    const nullSession = area({ kimiConsoleSession: null });
    vi.stubGlobal("chrome", { storage: { local: area(), session: nullSession } });
    await expect(loadKimiConsoleSession()).resolves.toBeUndefined();
  });
