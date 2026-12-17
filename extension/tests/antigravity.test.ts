import { afterEach, describe, expect, it, vi } from "vitest";
import {
  makeCard,
  SYNC_ANTIGRAVITY_PATH,
  SYNC_PAIRING_PATH,
  SYNC_TOKEN_HEADER,
} from "@ai-usage-tracker/shared";
import {
  ANTIGRAVITY_FETCH_FAILED_MESSAGE,
  ANTIGRAVITY_TIMEOUT_MESSAGE,
  ANTIGRAVITY_WIDGET_REQUIRED_MESSAGE,
  collectAntigravity,
} from "../src/adapters/antigravity.js";

const now = new Date("2026-12-17T07:30:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Antigravity 插件适配器", () => {
  it("使用已有同步 Token 从桌面小组件读取脱敏后的 Antigravity 卡片", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(`http://127.0.0.1:47891${SYNC_ANTIGRAVITY_PATH}`);
      expect((init?.headers as Record<string, string>)[SYNC_TOKEN_HEADER]).toBe("tok-1");
      return jsonResponse({
        ok: true,
        card: {
          ...makeCard("antigravity", {
            status: "ok",
            metrics: [{ id: "gemini-5h", label: "Gemini 5小时", kind: "progress", percent: 45 }],
          }),
          secretToken: "must-strip",
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectAntigravity({ syncToken: "tok-1", now });
    expect(card.id).toBe("antigravity");
    expect(card.status).toBe("ok");
    expect(card.metrics[0]?.percent).toBe(45);
    expect(card.updatedAt).toBe(now.toISOString());
    expect(card).not.toHaveProperty("secretToken");
  });

  it("保留服务端已写入的 updatedAt", async () => {
    const stamp = "2026-12-17T07:29:00.000Z";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          ok: true,
          card: makeCard("antigravity", { status: "ok", updatedAt: stamp }),
        }),
      ),
    );

    const card = await collectAntigravity({ syncToken: "tok-1", now });
    expect(card.updatedAt).toBe(stamp);
  });

  it("未配置 Token 时自动配对并回调持久化，再读取用量", async () => {
    const onSyncToken = vi.fn(async () => undefined);
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith(SYNC_PAIRING_PATH)) {
        return jsonResponse({ ok: true, token: "paired-tok" });
      }
      return jsonResponse({
        ok: true,
        card: makeCard("antigravity", {
          status: "ok",
          metrics: [{ id: "gemini-weekly", label: "Gemini 周额度", kind: "progress", percent: 80 }],
        }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectAntigravity({ syncToken: "", now, onSyncToken });
    expect(onSyncToken).toHaveBeenCalledWith("paired-tok");
    expect(card.status).toBe("ok");
    expect(card.metrics[0]?.percent).toBe(80);
  });

  it("收到 401 时重新配对并重试一次；若配对无变化则返回暂不可用", async () => {
    const onSyncToken = vi.fn(async () => undefined);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ ok: false }, 401))
      .mockResolvedValueOnce(jsonResponse({ ok: true, token: "new-tok" }))
      .mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          card: makeCard("antigravity", { status: "ok" }),
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectAntigravity({ syncToken: "old-tok", now, onSyncToken });
    expect(onSyncToken).toHaveBeenCalledWith("new-tok");
    expect(card.status).toBe("ok");

    const sameTokenMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ ok: false }, 401))
      .mockResolvedValueOnce(jsonResponse({ ok: true, token: "old-tok" }));
    vi.stubGlobal("fetch", sameTokenMock);

    const failed = await collectAntigravity({ syncToken: "old-tok", now });
    expect(failed.status).toBe("unavailable");
    expect(failed.message).toContain("认证失败");
  });

  it("桌面小组件未启动、响应非法或超时时返回明确降级卡片", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const unreachable = await collectAntigravity({ syncToken: "", now });
    expect(unreachable.status).toBe("unavailable");
    expect(unreachable.message).toBe(ANTIGRAVITY_WIDGET_REQUIRED_MESSAGE);

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError")));
    const timedOut = await collectAntigravity({ syncToken: "tok-1", now });
    expect(timedOut.status).toBe("unavailable");
    expect(timedOut.message).toBe(ANTIGRAVITY_TIMEOUT_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: false }, 503)));
    const httpErr = await collectAntigravity({ syncToken: "tok-1", now });
    expect(httpErr.status).toBe("unavailable");
    expect(httpErr.message).toContain("暂时不可用");

    for (const badBody of [null, { ok: false }, { ok: true, card: makeCard("deepseek") }]) {
      vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(badBody, 200)));
      const invalid = await collectAntigravity({ syncToken: "tok-1", now });
      expect(invalid.status).toBe("unavailable");
      expect(invalid.message).toBe(ANTIGRAVITY_FETCH_FAILED_MESSAGE);
    }
  });
});
