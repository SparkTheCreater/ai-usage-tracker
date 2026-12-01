import { describe, expect, it } from "vitest";
import { hasCursorUsageNumbers, parseCursorUsage } from "../../src/index.js";

describe("Cursor 订阅解析器", () => {
  it("读取订阅周期、双池进度和按需费用（美分需换算）", () => {
    const usage = parseCursorUsage({
      membershipType: "pro_plus",
      billingCycleStart: "2026-11-15T00:00:00.000Z",
      billingCycleEnd: "2026-12-15T00:00:00.000Z",
      autoPercentUsed: 71.2,
      apiPercentUsed: 23,
      onDemand: { usedCents: 199, currency: "USD" },
    });
    expect(usage.membershipType).toBe("pro_plus");
    expect(usage.billingCycleStart?.toISOString()).toBe("2026-11-15T00:00:00.000Z");
    expect(usage.billingCycleEnd?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(usage.autoPercentUsed).toBeCloseTo(71.2);
    expect(usage.apiPercentUsed).toBe(23);
    expect(usage.onDemandUsed).toBeCloseTo(1.99);
    expect(usage.onDemandCurrency).toBe("USD");
    expect(hasCursorUsageNumbers(usage)).toBe(true);
  });

  it("会把 period usage 里的补充字段合并进来", () => {
    const usage = parseCursorUsage(
      { billingCycleStart: "2026-11-15T00:00:00.000Z" },
      { billing_cycle_end: "2026-12-15T00:00:00.000Z", api_percent_used: 0.23, onDemand: { used: 0 } },
    );
    expect(usage.billingCycleEnd?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(usage.apiPercentUsed).toBeCloseTo(23);
    expect(usage.onDemandUsed).toBe(0);
  });

  it("字段缺失时不编造任何用量数字", () => {
    const usage = parseCursorUsage({ ok: true });
    expect(usage.autoPercentUsed).toBeUndefined();
    expect(usage.apiPercentUsed).toBeUndefined();
    expect(usage.onDemandUsed).toBeUndefined();
    expect(usage.billingCycleStart).toBeUndefined();
    expect(hasCursorUsageNumbers(usage)).toBe(false);
  });
});
