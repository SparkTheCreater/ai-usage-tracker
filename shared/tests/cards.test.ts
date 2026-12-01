import { describe, expect, it } from "vitest";
import { errorCard, notConfiguredCard, unavailableCard, withUpdatedAt } from "../src/cards.js";

describe("卡片工厂", () => {
  it("errorCard 保留周期、非官方标记和诊断，默认 metrics 为空", () => {
    const period = {
      start: "2026-12-01T00:00:00.000+08:00",
      end: "2027-01-01T00:00:00.000+08:00",
      timeZone: "Asia/Shanghai" as const,
      kind: "calendar-month" as const,
    };
    const diagnostics = [{ name: "httpStatus", value: "401" }];
    const card = errorCard("cursor", "读取 Cursor 订阅用量失败", {
      period,
      unofficial: true,
      diagnostics,
    });
    expect(card.status).toBe("error");
    expect(card.title).toBe("Cursor 订阅");
    expect(card.message).toBe("读取 Cursor 订阅用量失败");
    expect(card.metrics).toEqual([]);
    expect(card.period).toEqual(period);
    expect(card.unofficial).toBe(true);
    expect(card.diagnostics).toEqual(diagnostics);
  });

  it("unavailableCard 保留 extras，但不带上诊断字段", () => {
    const card = unavailableCard("grok-bot", "暂时无法获取 Grok Bot 用量", {
      unofficial: true,
      diagnostics: [{ name: "httpStatus", value: "403" }],
    });
    expect(card.status).toBe("unavailable");
    expect(card.title).toBe("Grok Bot");
    expect(card.message).toBe("暂时无法获取 Grok Bot 用量");
    expect(card.unofficial).toBe(true);
    expect(card.diagnostics).toBeUndefined();
  });

  it("notConfiguredCard 只设置文案，withUpdatedAt 写入 ISO 时间", () => {
    const card = notConfiguredCard("deepseek", "填写 API Key，或在浏览器登录 platform.deepseek.com");
    expect(card.status).toBe("not-configured");
    expect(card.metrics).toEqual([]);
    const stamped = withUpdatedAt(card, new Date("2026-12-01T07:53:00.000Z"));
    expect(stamped.updatedAt).toBe("2026-12-01T07:53:00.000Z");
    expect(stamped.message).toBe(card.message);
  });
});
