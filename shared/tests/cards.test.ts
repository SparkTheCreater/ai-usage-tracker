import { describe, expect, it } from "vitest";
import { errorCard, makeCard, notConfiguredCard, unavailableCard, withUpdatedAt, worstStatus } from "../src/cards.js";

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

  it("makeCard 使用默认标题、ok 状态和空指标，并接受自定义覆盖", () => {
    const defaults = makeCard("cursor");
    expect(defaults.title).toBe("Cursor 订阅");
    expect(defaults.status).toBe("ok");
    expect(defaults.metrics).toEqual([]);

    const custom = makeCard("cursor", {
      title: "My Cursor",
      status: "degraded",
      metrics: [{ id: "auto-pool", label: "Included", kind: "progress", percent: 10 }],
    });
    expect(custom.title).toBe("My Cursor");
    expect(custom.status).toBe("degraded");
    expect(custom.metrics).toHaveLength(1);

    const withMetrics = errorCard("deepseek", "失败", {
      metrics: [{ id: "balance", label: "余额", kind: "balance", value: 1, unit: "CNY" }],
    });
    expect(withMetrics.metrics).toHaveLength(1);
    expect(withMetrics.metrics[0]?.value).toBe(1);
  });

  it("errorCard 在没有 extras 时不抛错，字段保持空缺", () => {
    const card = errorCard("cursor", "读取失败");
    expect(card.status).toBe("error");
    expect(card.message).toBe("读取失败");
    expect(card.metrics).toEqual([]);
    expect(card.period).toBeUndefined();
    expect(card.unofficial).toBeUndefined();
    expect(card.updatedAt).toBeUndefined();
    expect(card.diagnostics).toBeUndefined();
  });

  it("worstStatus 取最严重的状态，空列表视为 ok", () => {
    expect(worstStatus([])).toBe("ok");
    expect(worstStatus(["ok", "estimated"])).toBe("estimated");
    expect(worstStatus(["ok", "estimated", "degraded"])).toBe("degraded");
    expect(worstStatus(["ok", "error", "degraded"])).toBe("error");
    expect(worstStatus(["unavailable", "not-configured"])).toBe("unavailable");
  });
