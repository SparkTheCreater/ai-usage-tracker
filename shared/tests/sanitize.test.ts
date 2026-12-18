import { describe, expect, it } from "vitest";
import {
  SNAPSHOT_VERSION,
  generateDemoSnapshot,
  sanitizeProviderCard,
  sanitizeUsageSnapshot,
  stripForbiddenFields,
} from "../src/index.js";

describe("快照脱敏与校验", () => {
  it("去掉疑似密钥字段，只保留归一化快照", () => {
    const stripped = stripForbiddenFields({
      version: SNAPSHOT_VERSION,
      generatedAt: "2026-12-01T00:00:00.000Z",
      apiKey: "sk-secret",
      cookie: "WorkosCursorSessionToken=abc",
      sessionToken: "hidden",
      cards: [
        {
          id: "deepseek",
          title: "DeepSeek",
          status: "ok",
          metrics: [{ id: "balance", label: "余额", kind: "balance", value: 1, unit: "CNY" }],
        },
      ],
    });
    expect(stripped).not.toHaveProperty("apiKey");
    expect(stripped).not.toHaveProperty("cookie");
    expect(stripped).not.toHaveProperty("sessionToken");
    const snapshot = sanitizeUsageSnapshot(stripped);
    expect(snapshot?.cards).toHaveLength(1);
    expect(snapshot?.cards[0]?.id).toBe("deepseek");
  });

  it("非法结构返回 null", () => {
    expect(sanitizeUsageSnapshot({ hello: 1 })).toBeNull();
    expect(sanitizeUsageSnapshot(null)).toBeNull();
    const validCard = {
      id: "deepseek",
      title: "DeepSeek",
      status: "ok",
      metrics: [],
    };
    expect(
      sanitizeUsageSnapshot({ version: "0.0", generatedAt: "2026-12-01T00:00:00.000Z", cards: [validCard] }),
    ).toBeNull();
    expect(
      sanitizeUsageSnapshot({ version: SNAPSHOT_VERSION, generatedAt: "2026-12-01T00:00:00.000Z", cards: { id: "x" } }),
    ).toBeNull();
    expect(
      sanitizeUsageSnapshot({ version: SNAPSHOT_VERSION, cards: [validCard] }),
    ).toBeNull();
  });

  it("演示快照包含八家卡片且标记为 demo", () => {
    const demo = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    expect(demo.demo).toBe(true);
    expect(demo.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
      "muse",
    ]);
    expect(sanitizeUsageSnapshot(demo)?.demo).toBe(true);
  });

  it("单张卡片脱敏会剔除密钥字段并拦截非法供应商 ID", () => {
    const sanitized = sanitizeProviderCard({
      id: "antigravity",
      title: "Antigravity",
      status: "ok",
      apiKey: "secret",
      metrics: [{ id: "gemini-5h", label: "Gemini 5小时", kind: "progress", percent: 20 }],
    });
    expect(sanitized?.id).toBe("antigravity");
    expect(sanitized).not.toHaveProperty("apiKey");
    expect(sanitizeProviderCard({ id: "unknown", title: "X", status: "ok", metrics: [] })).toBeNull();
    expect(sanitizeProviderCard(null)).toBeNull();
  });
});

  it("卡片缺 title 或 metrics、或 cards 含 null 时判定为非法", () => {
    const base = { version: SNAPSHOT_VERSION, generatedAt: "2026-12-01T00:00:00.000Z" };
    expect(sanitizeUsageSnapshot({ ...base, cards: [null] })).toBeNull();
    expect(sanitizeUsageSnapshot({ ...base, cards: ["nope"] })).toBeNull();
    expect(
      sanitizeUsageSnapshot({
        ...base,
        cards: [{ id: "deepseek", title: "DeepSeek" }],
      }),
    ).toBeNull();
    expect(
      sanitizeUsageSnapshot({
        ...base,
        cards: [{ id: "deepseek", metrics: [] }],
      }),
    ).toBeNull();
  });

  it("超过 20 层的嵌套对象停止递归并丢弃深处密钥，恰好 20 层仍会剥离", () => {
    const wrap = (value: unknown, times: number): unknown => {
      let current = value;
      for (let i = 0; i < times; i += 1) {
        current = { wrap: current };
      }
      return current;
    };
    const tooDeep = wrap({ apiKey: "sk-deep", visible: "ok" }, 21);
    const capped = stripForbiddenFields(tooDeep) as { wrap?: unknown };
    let cursor: unknown = capped;
    for (let i = 0; i < 21; i += 1) {
      cursor = (cursor as { wrap?: unknown }).wrap;
    }
    expect(cursor).toEqual({});

    const atCap = wrap({ apiKey: "sk-keep-out", visible: "ok" }, 20);
    const stripped = stripForbiddenFields(atCap);
    expect(JSON.stringify(stripped)).not.toContain("sk-keep-out");
    expect(JSON.stringify(stripped)).toContain("ok");

    let tooDeepArr: unknown = { apiKey: "sk-arr", visible: "ok" };
    for (let i = 0; i < 21; i += 1) {
      tooDeepArr = [tooDeepArr];
    }
    let arrCursor: unknown = stripForbiddenFields(tooDeepArr);
    for (let i = 0; i < 21; i += 1) {
      arrCursor = (arrCursor as unknown[])[0];
    }
    expect(arrCursor).toEqual({});

    let deepPrimitive: unknown = "keep-primitive";
    for (let i = 0; i < 21; i += 1) {
      deepPrimitive = [deepPrimitive];
    }
    let primitiveCursor: unknown = stripForbiddenFields(deepPrimitive);
    for (let i = 0; i < 21; i += 1) {
      primitiveCursor = (primitiveCursor as unknown[])[0];
    }
    expect(primitiveCursor).toBe("keep-primitive");
  });

  it("脱敏时规范化 enabledProviders，并过滤掉未启用或非法卡片", () => {
    const snapshot = sanitizeUsageSnapshot({
      version: SNAPSHOT_VERSION,
      generatedAt: "2026-12-01T00:00:00.000Z",
      enabledProviders: ["cursor", "deepseek", "cursor", "invalid", "notebooklm", "antigravity"],
      cards: [
        { id: "deepseek", title: "DeepSeek", status: "ok", metrics: [] },
        { id: "moonshot", title: "Kimi", status: "ok", metrics: [] },
        { id: "cursor", title: "Cursor", status: "ok", metrics: [] },
        { id: "antigravity", title: "Antigravity", status: "ok", metrics: [] },
        { id: "gemini-web", title: "Gemini Web", status: "ok", metrics: [] },
        { id: "notebooklm", title: "NotebookLM", status: "ok", metrics: [] },
      ],
    });
    expect(snapshot?.enabledProviders).toEqual(["deepseek", "cursor", "antigravity", "notebooklm"]);
    expect(snapshot?.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "cursor",
      "antigravity",
      "notebooklm",
    ]);

    const legacy = sanitizeUsageSnapshot({
      version: SNAPSHOT_VERSION,
      generatedAt: "2026-12-01T00:00:00.000Z",
      enabledProviders: [],
      cards: [{ id: "deepseek", title: "DeepSeek", status: "ok", metrics: [] }],
    });
    expect(legacy?.enabledProviders).toBeUndefined();
    expect(legacy?.cards.map((card) => card.id)).toEqual(["deepseek"]);
  });
