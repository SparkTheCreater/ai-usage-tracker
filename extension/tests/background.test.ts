import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";

const now = new Date("2026-12-01T08:00:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock("../src/collect.js");
});

function storageArea(initial: Record<string, unknown> = {}) {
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

async function bootBackground(
  localInit: Record<string, unknown> = {},
  options: { notificationCreate?: (...args: unknown[]) => Promise<string> } = {},
) {
  const listeners: {
    installed: Function[];
    startup: Function[];
    alarm: Function[];
    message: Function[];
  } = { installed: [], startup: [], alarm: [], message: [] };
  const local = storageArea({
    demoMode: true,
    refreshIntervalMinutes: 15,
    ...localInit,
  });
  const alarms = {
    clear: vi.fn(async () => true),
    create: vi.fn(async () => undefined),
    onAlarm: { addListener: (fn: Function) => listeners.alarm.push(fn) },
  };
  const chromeStub: Record<string, unknown> = {
    storage: { local, session: undefined },
    alarms,
    runtime: {
      onInstalled: { addListener: (fn: Function) => listeners.installed.push(fn) },
      onStartup: { addListener: (fn: Function) => listeners.startup.push(fn) },
      onMessage: { addListener: (fn: Function) => listeners.message.push(fn) },
    },
  };
  if (options.notificationCreate) {
    chromeStub.notifications = { create: options.notificationCreate };
  }
  vi.stubGlobal("chrome", chromeStub);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 503 })),
  );
  await import("../src/background.js");
  return { listeners, local, alarms };
}

async function send(listeners: { message: Function[] }, message: unknown) {
  const sendResponse = vi.fn();
  const keep = listeners.message[0]?.(message, {}, sendResponse);
  expect(keep).toBe(true);
  await vi.waitFor(() => {
    expect(sendResponse).toHaveBeenCalled();
  });
  return sendResponse.mock.calls[0]?.[0];
}

function qualifyingSnapshot()
{
  const now = new Date();
  const end = new Date(now.getTime() + 60 * 60 * 1000);
  const start = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000);
  return {
    version: 1,
    generatedAt: now.toISOString(),
    cards: [
      {
        id: "cursor",
        title: "Cursor 订阅",
        status: "ok",
        period: {
          start: start.toISOString(),
          end: end.toISOString(),
          timeZone: "Asia/Shanghai",
          kind: "subscription-cycle",
          label: "测试周期",
        },
        metrics: [{ id: "pool", label: "额度池", kind: "progress", percent: 10 }],
      },
    ],
    periodEnd: end.toISOString(),
  };
}

function installDeferredCollect(
  snapshot: ReturnType<typeof qualifyingSnapshot>,
  during: () => void,
)
{
  let release!: () => void;
  let entered!: () => void;
  const waitRelease = new Promise<void>((resolve) =>
  {
    release = resolve;
  });
  const waitEntered = new Promise<void>((resolve) =>
  {
    entered = resolve;
  });
  vi.doMock("../src/collect.js", () => ({
    collectUsage: async () =>
    {
      entered();
      await waitRelease;
      during();
      return snapshot;
    },
  }));
  return { entered: waitEntered, release };
}

describe("后台消息与刷新", () => {
  it("GET_SNAPSHOT 返回缓存快照与同步状态", async () => {
    const snapshot = generateDemoSnapshot(now);
    const { listeners } = await bootBackground({
      lastSnapshot: snapshot,
      lastSyncOk: true,
      lastSyncAt: snapshot.generatedAt,
    });
    const response = await send(listeners, { type: "GET_SNAPSHOT" });
    expect(response.snapshot.generatedAt).toBe(snapshot.generatedAt);
    expect(response.lastSyncOk).toBe(true);
    expect(response.demoMode).toBe(true);
    expect(response.enabledProviders).toEqual([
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

  it("REFRESH 会采集演示快照并写回缓存", async () => {
    const { listeners, local } = await bootBackground();
    const response = await send(listeners, { type: "REFRESH" });
    expect(response.snapshot.cards).toHaveLength(8);
    expect(local.store.lastSnapshot.cards).toHaveLength(8);
    expect(typeof local.store.lastSyncOk).toBe("boolean");
  });

  it("保存 DeepSeek token 与清空 Kimi 会话", async () => {
    const { listeners, local } = await bootBackground();
    await send(listeners, { type: "DEEPSEEK_USER_TOKEN", token: "  ds-token  " });
    expect(local.store.deepseekUserToken).toBe("ds-token");
    await send(listeners, {
      type: "KIMI_CONSOLE_SESSION",
      origin: "https://platform.moonshot.cn",
      token: "kimi",
      refreshToken: "rt",
    });
    expect(local.store.kimiConsoleSession).toMatchObject({ token: "kimi", refreshToken: "rt" });
    await send(listeners, { type: "KIMI_CONSOLE_SESSION", origin: "https://platform.moonshot.cn", token: "" });
    expect(local.store.kimiConsoleSession).toBeUndefined();
  });

  it("SETTINGS_UPDATED 会重设闹钟并按已启用工具刷新", async () => {
    const { listeners, alarms, local } = await bootBackground({
      enabledProviders: ["deepseek", "cursor"],
    });
    const response = await send(listeners, {
      type: "SETTINGS_UPDATED",
      settings: {
        deepseekApiKey: "",
        moonshotApiKey: "",
        syncToken: "",
        demoMode: true,
        refreshIntervalMinutes: 30,
        enabledProviders: ["deepseek", "cursor"],
      },
    });
    expect(response.snapshot.cards.map((card: { id: string }) => card.id)).toEqual([
      "deepseek",
      "cursor",
    ]);
    expect(response.enabledProviders).toEqual(["deepseek", "cursor"]);
    expect(alarms.clear).toHaveBeenCalled();
    expect(alarms.create).toHaveBeenCalledWith(
      "ai-usage-refresh",
      expect.objectContaining({ periodInMinutes: 30, delayInMinutes: 1 }),
    );
    expect(local.store.lastSnapshot.cards).toHaveLength(2);
  });

  it("REFRESH 写缓存后发送重置弹窗提醒并记账", async () =>
  {
    const snapshot = qualifyingSnapshot();
    vi.doMock("../src/collect.js", () => ({
      collectUsage: async () => snapshot,
    }));
    const create = vi.fn(async () => "notification-id");
    const { listeners, local } = await bootBackground(
      { syncToken: "token-1" },
      { notificationCreate: create as (...args: unknown[]) => Promise<string> },
    );
    const response = await send(listeners, { type: "REFRESH" });
    expect(response.snapshot.cards).toHaveLength(1);
    expect(local.store.lastSnapshot.cards).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      `cursor:${snapshot.periodEnd}`,
      expect.objectContaining({ type: "basic", title: "Cursor 订阅" }),
    );
    const notified = local.store.resetReminderNotified as Record<string, string>;
    expect(notified[`popup:cursor:${snapshot.periodEnd}`]).toBeTypeOf("string");
  });

  it("重置提醒发送失败不中断 REFRESH 响应", async () =>
  {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const snapshot = qualifyingSnapshot();
    vi.doMock("../src/collect.js", () => ({
      collectUsage: async () => snapshot,
    }));
    const create = vi.fn(async () =>
    {
      throw new Error("notifications unavailable");
    });
    const { listeners, local } = await bootBackground(
      { syncToken: "token-1" },
      { notificationCreate: create as (...args: unknown[]) => Promise<string> },
    );
    const response = await send(listeners, { type: "REFRESH" });
    expect(response.snapshot.cards).toHaveLength(1);
    expect(local.store.lastSnapshot.cards).toHaveLength(1);
    expect(local.store.resetReminderNotified).toBeUndefined();
  });

  it("演示快照经 REFRESH 不发送重置提醒", async () =>
  {
    vi.doUnmock("../src/collect.js");
    const create = vi.fn(async () => "notification-id");
    const { listeners, local } = await bootBackground(
      {},
      { notificationCreate: create as (...args: unknown[]) => Promise<string> },
    );
    const response = await send(listeners, { type: "REFRESH" });
    expect(response.snapshot.demo).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(local.store.resetReminderNotified).toBeUndefined();
  });

  it("采集期间关闭弹窗后在途刷新不再发送提醒", async () =>
  {
    const snapshot = qualifyingSnapshot();
    const storeHolder: { store?: Record<string, unknown> } = {};
    const gate = installDeferredCollect(snapshot, () =>
    {
      if (storeHolder.store)
      {
        storeHolder.store.resetReminderPopupEnabled = false;
      }
    });
    const create = vi.fn(async () => "notification-id");
    const { listeners, local } = await bootBackground(
      { syncToken: "token-1", resetReminderPopupEnabled: true },
      { notificationCreate: create as (...args: unknown[]) => Promise<string> },
    );
    storeHolder.store = local.store;
    const responsePromise = send(listeners, { type: "REFRESH" });
    await gate.entered;
    gate.release();
    const response = await responsePromise;
    expect(response.snapshot.cards).toHaveLength(1);
    expect(create).not.toHaveBeenCalled();
    expect(local.store.resetReminderNotified).toBeUndefined();
  });

  it("采集期间开启弹窗后在途刷新按最新设置发送提醒", async () =>
  {
    const snapshot = qualifyingSnapshot();
    const storeHolder: { store?: Record<string, unknown> } = {};
    const gate = installDeferredCollect(snapshot, () =>
    {
      if (storeHolder.store)
      {
        storeHolder.store.resetReminderPopupEnabled = true;
      }
    });
    const create = vi.fn(async () => "notification-id");
    const { listeners, local } = await bootBackground(
      { syncToken: "token-1", resetReminderPopupEnabled: false },
      { notificationCreate: create as (...args: unknown[]) => Promise<string> },
    );
    storeHolder.store = local.store;
    const responsePromise = send(listeners, { type: "REFRESH" });
    await gate.entered;
    gate.release();
    const response = await responsePromise;
    expect(response.snapshot.cards).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
    const notified = local.store.resetReminderNotified as Record<string, string>;
    expect(notified[`popup:cursor:${snapshot.periodEnd}`]).toBeTypeOf("string");
  });
});
