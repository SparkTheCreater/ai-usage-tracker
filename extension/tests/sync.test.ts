import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDemoSnapshot, SYNC_PAIRING_PATH, SYNC_PATH, SYNC_TOKEN_HEADER } from "@ai-usage-tracker/shared";
import { fetchWidgetPairingToken, pushSnapshotToWidget, pushSnapshotWithAutoPair } from "../src/sync.js";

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

function headerToken(init?: RequestInit): string {
  return new Headers(init?.headers).get(SYNC_TOKEN_HEADER) ?? "";
}

function pathOf(input: RequestInfo | URL): string {
  return new URL(String(input), "http://127.0.0.1").pathname;
}

describe("本机自动配对", () => {
  it("空 Token 时会先配对、持久化，再推送", async () => {
    const token = "a".repeat(64);
    const persisted: string[] = [];
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === SYNC_PAIRING_PATH) {
        return jsonResponse({ ok: true, token });
      }
      if (path === SYNC_PATH && init?.method === "POST") {
        expect(headerToken(init) === token).toBe(true);
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ ok: false }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await pushSnapshotWithAutoPair(snapshot, "", async (next) => {
      persisted.push(next);
    });
    expect(result.ok).toBe(true);
    expect(result.autoPaired).toBe(true);
    expect(persisted).toHaveLength(1);
    expect(persisted[0] === token).toBe(true);
  });

  it("已配置 Token 返回 401 时会再配对一次并保存新 Token 后重试", async () => {
    const oldToken = "b".repeat(64);
    const newToken = "c".repeat(64);
    const persisted: string[] = [];
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    let posts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === SYNC_PAIRING_PATH) {
        return jsonResponse({ ok: true, token: newToken });
      }
      if (path === SYNC_PATH && init?.method === "POST") {
        posts += 1;
        const provided = headerToken(init);
        if (posts === 1) {
          expect(provided === oldToken).toBe(true);
          return jsonResponse({ ok: false, message: "unauthorized" }, 401);
        }
        expect(provided === newToken).toBe(true);
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ ok: false }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await pushSnapshotWithAutoPair(snapshot, oldToken, async (next) => {
      persisted.push(next);
    });
    expect(result.ok).toBe(true);
    expect(result.autoPaired).toBe(true);
    expect(posts).toBe(2);
    expect(persisted).toHaveLength(1);
    expect(persisted[0] === newToken).toBe(true);
  });

  it("小组件未运行时保留无法连接的错误，且不清空已有 Token", async () => {
    const existing = "d".repeat(64);
    const persisted: string[] = [];
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );

    const result = await pushSnapshotWithAutoPair(snapshot, existing, async (next) => {
      persisted.push(next);
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("无法连接桌面小组件");
    expect(persisted).toHaveLength(0);
  });

  it("空 Token 且小组件未运行时不会按未配置而跳过", async () => {
    const persisted: string[] = [];
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );

    const result = await pushSnapshotWithAutoPair(snapshot, "  ", async (next) => {
      persisted.push(next);
    });
    expect(result.ok).toBe(false);
    expect(result.skipped).toBeUndefined();
    expect(result.message).toContain("无法连接桌面小组件");
    expect(persisted).toHaveLength(0);
  });

  it("401 后配对失败时不覆盖已有 Token", async () => {
    const existing = "e".repeat(64);
    const persisted: string[] = [];
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === SYNC_PATH && init?.method === "POST") {
        return jsonResponse({ ok: false }, 401);
      }
      if (path === SYNC_PAIRING_PATH) {
        throw new TypeError("fetch failed");
      }
      return jsonResponse({ ok: false }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await pushSnapshotWithAutoPair(snapshot, existing, async (next) => {
      persisted.push(next);
    });
    expect(result.ok).toBe(false);
    expect(result.unauthorized).toBe(true);
    expect(persisted).toHaveLength(0);
  });

  it("配对接口成功时返回 Token 但不在消息里带出密钥", async () => {
    const token = "f".repeat(64);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ ok: true, token })),
    );
    const result = await fetchWidgetPairingToken();
    expect(result.ok).toBe(true);
    expect(result.token === token).toBe(true);
    expect(result.message).toBe("已自动从本机小组件获取同步 Token");
    expect(result.message.includes(token)).toBe(false);
  });
});

  it("已有 Token 推送成功时不会标记为自动配对；非 401 失败不会再配对", async () => {
    const token = "g".repeat(64);
    const persisted: string[] = [];
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = pathOf(input);
      if (path === SYNC_PATH && init?.method === "POST") {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ ok: false }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);
    const ok = await pushSnapshotWithAutoPair(snapshot, token, async (next) => {
      persisted.push(next);
    });
    expect(ok.ok).toBe(true);
    expect(ok.autoPaired).toBeUndefined();
    expect(persisted).toHaveLength(0);
    expect(fetchMock.mock.calls.every((call) => pathOf(call[0]) !== SYNC_PAIRING_PATH)).toBe(true);

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (pathOf(input) === SYNC_PATH) {
        return jsonResponse({ ok: false }, 500);
      }
      return jsonResponse({ ok: true, token: "h".repeat(64) });
    });
    const failed = await pushSnapshotWithAutoPair(snapshot, token, async (next) => {
      persisted.push(next);
    });
    expect(failed.ok).toBe(false);
    expect(failed.unauthorized).toBeUndefined();
    expect(failed.message).toContain("500");
    expect(persisted).toHaveLength(0);
  });

  it("直接推送时跳过空 Token，并拒绝无效快照", async () => {
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    const skipped = await pushSnapshotToWidget(snapshot, "  ");
    expect(skipped.ok).toBe(false);
    expect(skipped.skipped).toBe(true);
    expect(skipped.message).toContain("未配置同步 Token");

    const invalid = await pushSnapshotToWidget({ hello: true } as never, "t".repeat(64));
    expect(invalid.ok).toBe(false);
    expect(invalid.skipped).toBeUndefined();
    expect(invalid.message).toContain("校验失败");
  });

  it("配对接口按状态与正文校验，超时与其它连接错误要区分", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: false }, 503)));
    const unavailable = await fetchWidgetPairingToken();
    expect(unavailable.ok).toBe(false);
    expect(unavailable.message).toContain("503");

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: true, token: "   " })));
    await expect(fetchWidgetPairingToken()).resolves.toMatchObject({ ok: false });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: false, token: "x".repeat(64) })));
    await expect(fetchWidgetPairingToken()).resolves.toMatchObject({ ok: false });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation was aborted.", "AbortError");
      }),
    );
    const timeout = await fetchWidgetPairingToken();
    expect(timeout.ok).toBe(false);
    expect(timeout.unreachable).toBe(true);
    expect(timeout.message).toContain("同步超时");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("offline", "NetworkError");
      }),
    );
    const other = await fetchWidgetPairingToken();
    expect(other.ok).toBe(false);
    expect(other.unreachable).toBe(true);
    expect(other.message).toContain("无法连接桌面小组件");
  });
