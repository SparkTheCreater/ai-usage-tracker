import { describe, expect, it } from "vitest";
import { generateDemoSnapshot } from "../src/demo.js";

describe("演示快照", () => {
  it("按给定时间生成五家供应商的完整预览数据，不把 On-Demand 写成 1", () => {
    const now = new Date("2026-12-01T08:00:00.000Z");
    const snapshot = generateDemoSnapshot(now);
    expect(snapshot.demo).toBe(true);
    expect(snapshot.generatedAt).toBe(now.toISOString());
    expect(snapshot.cards.map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "notebooklm",
    ]);

    const moonshot = snapshot.cards.find((card) => card.id === "moonshot");
    expect(moonshot?.status).toBe("estimated");
    expect(moonshot?.metrics.find((item) => item.id === "spend")).toEqual(
      expect.objectContaining({ value: 13.5, estimated: true, unit: "CNY" }),
    );

    const cursor = snapshot.cards.find((card) => card.id === "cursor");
    const day = 24 * 60 * 60 * 1000;
    expect(cursor?.period?.start).toBe(new Date(now.getTime() - 18 * day).toISOString());
    expect(cursor?.period?.end).toBe(new Date(now.getTime() + 12 * day).toISOString());
    expect(cursor?.metrics.find((item) => item.id === "on-demand")).toEqual({
      id: "on-demand",
      label: "On-Demand 按需计费",
      kind: "currency",
      value: 0,
      unit: "USD",
    });

    const grok = snapshot.cards.find((card) => card.id === "grok-bot");
    expect(grok?.unofficial).toBe(true);
    const grokReset = new Date(now.getTime() + 3 * day);
    expect(grok?.period?.end).toBe(grokReset.toISOString());
    expect(grok?.period?.start).toBe(new Date(grokReset.getTime() - 7 * day).toISOString());
    expect(grok?.metrics.find((item) => item.id === "weekly-quota")?.percent).toBe(34);

    const notebooklm = snapshot.cards.find((card) => card.id === "notebooklm");
    expect(notebooklm?.unofficial).toBe(true);
    const hour = 60 * 60 * 1000;
    const notebookReset = new Date(now.getTime() + 3 * hour);
    expect(notebooklm?.period?.kind).toBe("rolling-quota");
    expect(notebooklm?.period?.end).toBe(notebookReset.toISOString());
    expect(notebooklm?.period?.start).toBe(new Date(notebookReset.getTime() - 5 * hour).toISOString());
    expect(notebooklm?.metrics.find((item) => item.id === "rolling-quota")?.percent).toBe(28);
    expect(notebooklm?.metrics.find((item) => item.id === "weekly-quota")?.percent).toBe(9);
  });
});
