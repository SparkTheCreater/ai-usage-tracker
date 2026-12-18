import { afterEach, describe, expect, it, vi } from "vitest";
import { collectUsage } from "../src/collect.js";

const now = new Date("2026-12-01T08:00:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
  };
}

describe("汇总采集", () => {
  it("演示模式直接返回八张示意卡片，不请求网络", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const snapshot = await collectUsage(now, {
      deepseekApiKey: "",
      moonshotApiKey: "",
      syncToken: "",
      demoMode: true,
      refreshIntervalMinutes: 15,
      enabledProviders: [
        "deepseek",
        "moonshot",
        "cursor",
        "grok-bot",
        "antigravity",
        "gemini-web",
        "notebooklm",
        "muse",
      ],
    });
    expect(snapshot.cards).toHaveLength(8);
    expect(snapshot.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
      "muse",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("非演示模式会采集八家并写回历史缓存，失败时不编造数字", async () => {
    const local = storageArea();
    vi.stubGlobal("chrome", {
      cookies: { get: vi.fn(async () => undefined) },
      storage: { local, session: undefined },
    });
    vi.stubGlobal("fetch", vi.fn());
    const snapshot = await collectUsage(now, {
      deepseekApiKey: "",
      moonshotApiKey: "",
      syncToken: "",
      demoMode: false,
      refreshIntervalMinutes: 15,
      enabledProviders: [
        "deepseek",
        "moonshot",
        "cursor",
        "grok-bot",
        "antigravity",
        "gemini-web",
        "notebooklm",
        "muse",
      ],
    });
    expect(snapshot.cards).toHaveLength(8);
    expect(snapshot.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
      "muse",
    ]);
    expect(snapshot.cards.every((card) => card.status === "not-configured" || card.status === "unavailable")).toBe(
      true,
    );
    expect(snapshot.cards.every((card) => (card.metrics ?? []).every((metric) => metric.value === undefined))).toBe(
      true,
    );
    expect(local.store.deepseekHistory).toEqual([]);
    expect(local.store.moonshotHistory).toEqual([]);
  });

  it("未传入覆盖配置时从存储加载设置，并在自动配对 Antigravity 时持久化同步 Token", async () => {
    const local = storageArea({ demoMode: true, refreshIntervalMinutes: 15 });
    vi.stubGlobal("chrome", { storage: { local, session: undefined } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const snapshot = await collectUsage(now);
    expect(snapshot.demo).toBe(true);
    expect(snapshot.cards).toHaveLength(8);
    expect(fetchMock).not.toHaveBeenCalled();

    const liveLocal = storageArea({ demoMode: false, refreshIntervalMinutes: 15, syncToken: "" });
    vi.stubGlobal("chrome", {
      cookies: { get: vi.fn(async () => undefined) },
      storage: { local: liveLocal, session: undefined },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/pairing")) {
          return new Response(JSON.stringify({ ok: true, token: "auto-paired-token" }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            card: {
              id: "antigravity",
              title: "Antigravity",
              status: "ok",
              metrics: [{ id: "gemini-5h", label: "Gemini 5小时", kind: "progress", percent: 25 }],
            },
          }),
          { status: 200 },
        );
      }),
    );
    const liveSnapshot = await collectUsage(now);
    expect(liveSnapshot.cards.find((card) => card.id === "antigravity")?.status).toBe("ok");
    expect(liveLocal.store.syncToken).toBe("auto-paired-token");
  });
  it("只采集并输出配置中启用的 AI 工具，跳过未启用的采集与历史覆盖", async () => {
    const existingHistory = [{ date: "2026-12-01", balance: 42 }];
    const local = storageArea({
      deepseekHistory: existingHistory,
      moonshotHistory: existingHistory,
    });
    vi.stubGlobal("chrome", {
      cookies: { get: vi.fn(async () => undefined) },
      storage: { local, session: undefined },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const demoSubset = await collectUsage(now, {
      deepseekApiKey: "",
      moonshotApiKey: "",
      syncToken: "",
      demoMode: true,
      refreshIntervalMinutes: 15,
      enabledProviders: ["cursor", "deepseek"],
    });
    expect(demoSubset.enabledProviders).toEqual(["deepseek", "cursor"]);
    expect(demoSubset.cards.map((card) => card.id)).toEqual(["deepseek", "cursor"]);

    const cursorOnly = await collectUsage(now, {
      deepseekApiKey: "sk-should-not-fetch",
      moonshotApiKey: "sk-should-not-fetch",
      syncToken: "",
      demoMode: false,
      refreshIntervalMinutes: 15,
      enabledProviders: ["cursor"],
    });
    expect(cursorOnly.enabledProviders).toEqual(["cursor"]);
    expect(cursorOnly.cards.map((card) => card.id)).toEqual(["cursor"]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(local.set).not.toHaveBeenCalled();
    expect(local.store.deepseekHistory).toEqual(existingHistory);
    expect(local.store.moonshotHistory).toEqual(existingHistory);

    const dsOnly = await collectUsage(now, {
      deepseekApiKey: "",
      moonshotApiKey: "",
      syncToken: "",
      demoMode: false,
      refreshIntervalMinutes: 15,
      enabledProviders: ["deepseek"],
    });
    expect(dsOnly.cards.map((card) => card.id)).toEqual(["deepseek"]);
    expect(local.set).toHaveBeenCalledWith({ deepseekHistory: existingHistory });
  });

  it("演示模式按七家中的新增三家筛选展示工具", async () => {
    const snapshot = await collectUsage(now, {
      deepseekApiKey: "",
      moonshotApiKey: "",
      syncToken: "",
      demoMode: true,
      refreshIntervalMinutes: 15,
      enabledProviders: ["notebooklm", "antigravity", "gemini-web"],
    });
    expect(snapshot.enabledProviders).toEqual(["antigravity", "gemini-web", "notebooklm"]);
    expect(snapshot.cards.map((card) => card.id)).toEqual([
      "antigravity",
      "gemini-web",
      "notebooklm",
    ]);
  });
});
