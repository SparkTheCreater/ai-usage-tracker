import { describe, expect, it } from "vitest";
import { hasGrokBotUsage, parseGrokBotUsage } from "../../src/index.js";

describe("Grok Bot 解析器", () => {
  it("读取本周额度百分比和下次重置时间", () => {
    const usage = parseGrokBotUsage({
      usage_percent: 34,
      next_reset_timestamp_utc: "2026-12-05T00:00:00.000Z",
    });
    expect(usage.usagePercent).toBe(34);
    expect(usage.nextReset?.toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(hasGrokBotUsage(usage)).toBe(true);
  });

  it("兼容 0–1 的比例和秒级时间戳", () => {
    const usage = parseGrokBotUsage({
      usagePercent: 0.34,
      next_reset_timestamp_utc: 1764892800,
    });
    expect(usage.usagePercent).toBeCloseTo(34);
    expect(usage.nextReset).toBeInstanceOf(Date);
  });

  it("字段为空时不编造数字，交由界面展示引导文案", () => {
    const usage = parseGrokBotUsage({ status: "ok" });
    expect(usage.usagePercent).toBeUndefined();
    expect(usage.nextReset).toBeUndefined();
    expect(hasGrokBotUsage(usage)).toBe(false);
  });
});

  it("只有百分比或只有重置时间也视为有用量", () => {
    expect(hasGrokBotUsage({ usagePercent: 0 })).toBe(true);
    expect(hasGrokBotUsage({ nextReset: new Date("2026-12-05T00:00:00.000Z") })).toBe(true);
    expect(hasGrokBotUsage({})).toBe(false);
  });
