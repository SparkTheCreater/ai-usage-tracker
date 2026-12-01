import { describe, expect, it } from "vitest";
import {
  SNAPSHOT_VERSION,
  generateDemoSnapshot,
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
  });

  it("演示快照包含五家卡片且标记为 demo", () => {
    const demo = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    expect(demo.demo).toBe(true);
    expect(demo.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "kimi-membership",
      "cursor",
      "grok-bot",
    ]);
    expect(sanitizeUsageSnapshot(demo)?.demo).toBe(true);
  });
});
