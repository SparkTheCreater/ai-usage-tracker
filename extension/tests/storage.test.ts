import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearKimiConsoleSession,
  loadCache,
  loadDeepseekUserToken,
  loadKimiConsoleSession,
  loadSettings,
  normalizeEmailReminderWebhookUrl,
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
    expect(settings.resetReminderPopupEnabled).toBe(true);
    expect(settings.resetReminderLeadHours).toBe(24);
    expect(settings.resetReminderRemainingThresholdPercent).toBe(50);
    expect(settings.emailReminderWebhookUrl).toBe("");
    expect(settings.enabledProviders).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
      "muse",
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
      resetReminderPopupEnabled: false,
      resetReminderLeadHours: 999,
      resetReminderRemainingThresholdPercent: 10,
      emailReminderWebhookUrl: "  https://relay.example.com/hook  ",
    });
    expect(local.store).toMatchObject({
      deepseekApiKey: "a",
      moonshotApiKey: "b",
      geminiAccountIndex: "2",
      syncToken: "t",
      demoMode: true,
      refreshIntervalMinutes: 15,
      enabledProviders: ["deepseek", "grok-bot"],
      resetReminderPopupEnabled: false,
      resetReminderLeadHours: 24,
      resetReminderRemainingThresholdPercent: 50,
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
  });

  it("Webhook URL 归一化拒绝凭据与非 http/https 地址，合法地址原样保留", async () =>
  {
    expect(normalizeEmailReminderWebhookUrl(" https://relay.example.com/hook ")).toBe(
      "https://relay.example.com/hook",
    );
    expect(normalizeEmailReminderWebhookUrl("http://relay.example.com/hook?token=x")).toBe(
      "http://relay.example.com/hook?token=x",
    );
    expect(normalizeEmailReminderWebhookUrl("https://user:secret@relay.example.com/hook")).toBe("");
    expect(normalizeEmailReminderWebhookUrl("https://user@relay.example.com/hook")).toBe("");
    expect(normalizeEmailReminderWebhookUrl("ftp://relay.example.com/hook")).toBe("");
    expect(normalizeEmailReminderWebhookUrl("not-a-url")).toBe("");
    expect(normalizeEmailReminderWebhookUrl("")).toBe("");
    expect(normalizeEmailReminderWebhookUrl("   ")).toBe("");
    expect(normalizeEmailReminderWebhookUrl(123)).toBe("");
    expect(normalizeEmailReminderWebhookUrl(null)).toBe("");
    expect(normalizeEmailReminderWebhookUrl(undefined)).toBe("");
    expect(normalizeEmailReminderWebhookUrl(true)).toBe("");
    expect(normalizeEmailReminderWebhookUrl({})).toBe("");
  });

  it("读取与保存设置时非法 Webhook URL 落为空，合法 URL 不变", async () =>
  {
    for (const badUrl of [
      "https://user:secret@relay.example.com/hook",
      "ftp://relay.example.com/hook",
      "not-a-url",
    ])
    {
      const local = area({ emailReminderWebhookUrl: badUrl });
      vi.stubGlobal("chrome", { storage: { local, session: undefined } });
      await expect(loadSettings()).resolves.toMatchObject({ emailReminderWebhookUrl: "" });
      await saveSettings({
        deepseekApiKey: "",
        moonshotApiKey: "",
        geminiAccountIndex: "",
        syncToken: "",
        demoMode: false,
        refreshIntervalMinutes: 15,
        enabledProviders: ["cursor"],
        resetReminderPopupEnabled: true,
        resetReminderLeadHours: 24,
        resetReminderRemainingThresholdPercent: 50,
        emailReminderWebhookUrl: badUrl,
      });
      expect(local.store.emailReminderWebhookUrl).toBe("");
    }
    const valid = area({ emailReminderWebhookUrl: " https://relay.example.com/hook " });
    vi.stubGlobal("chrome", { storage: { local: valid, session: undefined } });
    await expect(loadSettings()).resolves.toMatchObject({
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
  });

  it("提醒设置合法值原样保留，非法值回退默认", async () =>
  {
    const valid = area({
      resetReminderPopupEnabled: false,
      resetReminderLeadHours: 72,
      resetReminderRemainingThresholdPercent: 80,
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
    vi.stubGlobal("chrome", { storage: { local: valid, session: undefined } });
    await expect(loadSettings()).resolves.toMatchObject({
      resetReminderPopupEnabled: false,
      resetReminderLeadHours: 72,
      resetReminderRemainingThresholdPercent: 80,
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
    const invalid = area({
      resetReminderLeadHours: 999,
      resetReminderRemainingThresholdPercent: 10,
    });
    vi.stubGlobal("chrome", { storage: { local: invalid, session: undefined } });
    await expect(loadSettings()).resolves.toMatchObject({
      resetReminderPopupEnabled: true,
      resetReminderLeadHours: 24,
      resetReminderRemainingThresholdPercent: 50,
      emailReminderWebhookUrl: "",
    });
  });

  it("提醒去重记录缺失或非法时回退为空对象，合法映射保留字符串值", async () =>
  {
    const missing = area({});
    vi.stubGlobal("chrome", { storage: { local: missing, session: undefined } });
    await expect(loadCache()).resolves.toMatchObject({ resetReminderNotified: {} });
    const badType = area({ resetReminderNotified: "bad" });
    vi.stubGlobal("chrome", { storage: { local: badType, session: undefined } });
    await expect(loadCache()).resolves.toMatchObject({ resetReminderNotified: {} });
    const arrayType = area({ resetReminderNotified: ["popup:a"] });
    vi.stubGlobal("chrome", { storage: { local: arrayType, session: undefined } });
    await expect(loadCache()).resolves.toMatchObject({ resetReminderNotified: {} });
    const mixed = area({
      resetReminderNotified: {
        "popup:cursor:2026-12-02T00:00:00.000Z": "2026-12-01T00:00:00.000Z",
        "email:cursor:2026-12-02T00:00:00.000Z": 42,
      },
    });
    vi.stubGlobal("chrome", { storage: { local: mixed, session: undefined } });
    await expect(loadCache()).resolves.toMatchObject({
      resetReminderNotified: {
        "popup:cursor:2026-12-02T00:00:00.000Z": "2026-12-01T00:00:00.000Z",
      },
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
