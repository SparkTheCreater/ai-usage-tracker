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
  it("演示模式直接返回七张示意卡片，不请求网络", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const snapshot = await collectUsage(now, {
      deepseekApiKey: "",
      moonshotApiKey: "",
      syncToken: "",
      demoMode: true,
      refreshIntervalMinutes: 15,
    });
    expect(snapshot.cards).toHaveLength(7);
    expect(snapshot.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("非演示模式会采集七家并写回历史缓存，失败时不编造数字", async () => {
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
    });
    expect(snapshot.cards).toHaveLength(7);
    expect(snapshot.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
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
    expect(snapshot.cards).toHaveLength(7);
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
});
