import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  generateDemoSnapshot,
  SYNC_HEALTH_PATH,
  SYNC_PAIRING_PATH,
  SYNC_PATH,
  SYNC_TOKEN_HEADER,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import { createWidgetStore } from "../src/persist.js";
import { createSyncServer } from "../src/sync-server.js";
import { generateSyncToken } from "../src/token.js";

async function withServer(
  run: (ctx: {
    url: string;
    token: string;
    store: ReturnType<typeof createWidgetStore>;
    current: { snapshot: UsageSnapshot | null };
  }) => Promise<void>,
): Promise<void> {
  const token = generateSyncToken();
  const store = createWidgetStore(await mkdtemp(join(tmpdir(), "ai-usage-")));
  const current: { snapshot: UsageSnapshot | null } = { snapshot: null };
  const server = await createSyncServer({
    host: "127.0.0.1",
    port: 0,
    token,
    getSnapshot: () => current.snapshot,
    onSnapshot: async (snapshot) => {
      current.snapshot = snapshot;
      await store.saveSnapshot(snapshot);
    },
  });
  try {
    await run({ url: server.url, token, store, current });
  } finally {
    await server.close();
  }
}

describe("本机同步服务", () => {
  it("只绑定回环地址，健康检查无需 Token，且响应不含 Token", async () => {
    await withServer(async ({ url, token }) => {
      expect(url.startsWith("http://127.0.0.1:")).toBe(true);
      const response = await fetch(`${url}${SYNC_HEALTH_PATH}`);
      expect(response.ok).toBe(true);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ ok: true });
      expect(text.includes(token)).toBe(false);
    });
  });

  it("配对接口无需 Token 即可返回同步 Token，用量接口仍需鉴权", async () => {
    await withServer(async ({ url, token }) => {
      const pairing = await fetch(`${url}${SYNC_PAIRING_PATH}`);
      expect(pairing.ok).toBe(true);
      const body = (await pairing.json()) as { ok: boolean; token: string };
      expect(body.ok).toBe(true);
      expect(body.token).toHaveLength(token.length);
      expect(body.token === token).toBe(true);

      const usageGet = await fetch(`${url}${SYNC_PATH}`);
      expect(usageGet.status).toBe(401);
      const usageText = await usageGet.text();
      expect(usageText.includes(token)).toBe(false);
    });
  });

  it("缺少或错误的 X-Sync-Token 一律返回 401", async () => {
    await withServer(async ({ url, token }) => {
      const missing = await fetch(`${url}/api/usage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(generateDemoSnapshot()),
      });
      expect(missing.status).toBe(401);

      const wrong = await fetch(`${url}/api/usage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", [SYNC_TOKEN_HEADER]: `${token}00` },
        body: JSON.stringify(generateDemoSnapshot()),
      });
      expect(wrong.status).toBe(401);
    });
  });

  it("合法快照推送成功后会持久化，并剥掉密钥字段", async () => {
    await withServer(async ({ url, token, store, current }) => {
      const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
      const response = await fetch(`${url}/api/usage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", [SYNC_TOKEN_HEADER]: token },
        body: JSON.stringify({ ...snapshot, apiKey: "sk-should-not-persist", cookie: "secret" }),
      });
      expect(response.status).toBe(200);
      expect(current.snapshot?.generatedAt).toBe(snapshot.generatedAt);
      expect(current.snapshot).not.toHaveProperty("apiKey");
      const loaded = await store.loadSnapshot();
      expect(loaded?.cards.map((card) => card.id)).toContain("grok-bot");
      expect(JSON.stringify(loaded)).not.toContain("sk-should-not-persist");

      const readBack = await fetch(`${url}/api/usage`, {
        headers: { [SYNC_TOKEN_HEADER]: token },
      });
      const body = (await readBack.json()) as { ok: boolean; snapshot: UsageSnapshot };
      expect(body.ok).toBe(true);
      expect(body.snapshot.demo).toBe(true);
    });
  });

  it("拒绝非法 JSON 或无效快照", async () => {
    await withServer(async ({ url, token }) => {
      const invalidJson = await fetch(`${url}/api/usage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", [SYNC_TOKEN_HEADER]: token },
        body: "{",
      });
      expect(invalidJson.status).toBe(400);

      const invalidSnapshot = await fetch(`${url}/api/usage`, {
        method: "POST",
        headers: { "Content-Type": "application/json", [SYNC_TOKEN_HEADER]: token },
        body: JSON.stringify({ apiKey: "sk-only" }),
      });
      expect(invalidSnapshot.status).toBe(400);
    });
  });

  it("响应 CORS 预检，方便浏览器插件跨源推送", async () => {
    await withServer(async ({ url }) => {
      for (const path of [SYNC_PATH, SYNC_PAIRING_PATH, SYNC_HEALTH_PATH]) {
        const response = await fetch(`${url}${path}`, { method: "OPTIONS" });
        expect(response.status).toBe(204);
        expect(response.headers.get("access-control-allow-origin")).toBe("*");
        expect(response.headers.get("access-control-allow-headers")).toContain("X-Sync-Token");
      }
    });
  });
});

  it("未知路径返回 404，不泄露 Token", async () => {
    await withServer(async ({ url, token }) => {
      const response = await fetch(`${url}/not-a-route`);
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body.ok).toBe(false);
      expect(JSON.stringify(body)).not.toContain(token);
    });
  });

  it("不支持的方法返回 405；推送处理失败时返回 500，且不含 Token", async () => {
    const token = generateSyncToken();
    const server = await createSyncServer({
      host: "127.0.0.1",
      port: 0,
      token,
      getSnapshot: () => null,
      onSnapshot: async () => {
        throw new Error("disk full");
      },
    });
    try {
      const pairing = await fetch(`${server.url}${SYNC_PAIRING_PATH}`, { method: "POST" });
      expect(pairing.status).toBe(405);
      const usage = await fetch(`${server.url}${SYNC_PATH}`, {
        method: "PUT",
        headers: { [SYNC_TOKEN_HEADER]: token },
      });
      expect(usage.status).toBe(405);
      const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
      const failed = await fetch(`${server.url}${SYNC_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [SYNC_TOKEN_HEADER]: token,
        },
        body: JSON.stringify(snapshot),
      });
      expect(failed.status).toBe(500);
      const body = await failed.json();
      expect(body.message).toBe("disk full");
      expect(JSON.stringify(body)).not.toContain(token);
    } finally {
      await server.close();
    }
  });

  it("默认绑定回环地址；非 Error 失败返回通用 500；重复关闭会被拒绝", async () => {
    const token = generateSyncToken();
    const server = await createSyncServer({
      port: 0,
      token,
      getSnapshot: () => null,
      onSnapshot: async () => {
        throw "boom";
      },
    });
    try {
      expect(server.url.startsWith("http://127.0.0.1:")).toBe(true);
      const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
      const failed = await fetch(`${server.url}${SYNC_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [SYNC_TOKEN_HEADER]: token,
        },
        body: JSON.stringify(snapshot),
      });
      expect(failed.status).toBe(500);
      const body = await failed.json();
      expect(body.message).toBe("服务器内部错误");
      expect(JSON.stringify(body)).not.toContain(token);
    } finally {
      await server.close();
    }
    await expect(server.close()).rejects.toBeTruthy();
  });
