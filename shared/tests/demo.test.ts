import { describe, expect, it } from "vitest";
import { generateDemoSnapshot } from "../src/demo.js";

describe("演示快照", () => {
  it("按给定时间生成八家供应商的完整预览数据，不把 On-Demand 写成 1", () => {
    const now = new Date("2026-12-01T08:00:00.000Z");
    const snapshot = generateDemoSnapshot(now);
    expect(snapshot.demo).toBe(true);
    expect(snapshot.generatedAt).toBe(now.toISOString());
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

    const antigravity = snapshot.cards.find((card) => card.id === "antigravity");
    const hour = 60 * 60 * 1000;
    const agReset = new Date(now.getTime() + 2 * hour);
    expect(antigravity?.status).toBe("ok");
    expect(antigravity?.period?.kind).toBe("quota-window");
    expect(antigravity?.period?.end).toBe(agReset.toISOString());
    expect(antigravity?.period?.start).toBe(new Date(agReset.getTime() - 5 * hour).toISOString());
    expect(antigravity?.metrics.find((item) => item.id === "gemini-weekly")?.percent).toBe(62);
    expect(antigravity?.metrics.find((item) => item.id === "gemini-5h")?.percent).toBe(28);
    expect(antigravity?.metrics.find((item) => item.id === "3p-weekly")?.percent).toBe(19);
    expect(antigravity?.metrics.find((item) => item.id === "3p-5h")?.percent).toBe(12);

    const gemini = snapshot.cards.find((card) => card.id === "gemini-web");
    expect(gemini?.unofficial).toBe(true);
    expect(gemini?.title).toBe("Gemini Pro");
    expect(gemini?.period?.kind).toBe("quota-window");
    expect(gemini?.period?.end).toBe(new Date(now.getTime() + 3 * hour).toISOString());
    expect(gemini?.period?.start).toBe(new Date(now.getTime() - 2 * hour).toISOString());
    expect(gemini?.metrics.find((item) => item.id === "five-hour-quota")?.percent).toBe(24);
    expect(gemini?.metrics.find((item) => item.id === "weekly-quota")?.percent).toBe(12);

    const notebooklm = snapshot.cards.find((card) => card.id === "notebooklm");
    expect(notebooklm?.unofficial).toBe(true);
    const notebookReset = new Date(now.getTime() + 3 * hour);
    expect(notebooklm?.period?.kind).toBe("rolling-quota");
    expect(notebooklm?.period?.end).toBe(notebookReset.toISOString());
    expect(notebooklm?.period?.start).toBe(new Date(notebookReset.getTime() - 5 * hour).toISOString());
    expect(notebooklm?.metrics.find((item) => item.id === "rolling-quota")?.percent).toBe(28);
    expect(notebooklm?.metrics.find((item) => item.id === "weekly-quota")?.percent).toBe(9);

    const muse = snapshot.cards.find((card) => card.id === "muse");
    expect(muse?.unofficial).toBe(true);
    expect(muse?.title).toBe("Muse 免费版");
    expect(muse?.period?.kind).toBe("weekly-quota");
    expect(muse?.metrics.find((item) => item.id === "weekly-quota")?.percent).toBe(18);
    expect(muse?.metrics.find((item) => item.id === "topup-quota")?.percent).toBe(0);
  });

  it("传入 enabledProviders 时只生成对应卡片，空数组回退为全部八家", () => {
    const now = new Date("2026-12-01T08:00:00.000Z");
    const filtered = generateDemoSnapshot(now, ["grok-bot", "deepseek"]);
    expect(filtered.enabledProviders).toEqual(["deepseek", "grok-bot"]);
    expect(filtered.cards.map((card) => card.id)).toEqual(["deepseek", "grok-bot"]);

    const added = generateDemoSnapshot(now, ["notebooklm", "antigravity", "gemini-web"]);
    expect(added.enabledProviders).toEqual(["antigravity", "gemini-web", "notebooklm"]);
    expect(added.cards.map((card) => card.id)).toEqual(["antigravity", "gemini-web", "notebooklm"]);

    const fallback = generateDemoSnapshot(now, []);
    expect(fallback.enabledProviders).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
      "antigravity",
      "gemini-web",
      "notebooklm",
      "muse",
    ]);
    expect(fallback.cards).toHaveLength(8);
  });
});
