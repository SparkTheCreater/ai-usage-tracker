import { describe, expect, it } from "vitest";
import { parseKimiMembership } from "../../src/index.js";

describe("Kimi 网页会员解析器", () => {
  it("将 0–1 的占用比例转换为百分比，并读取到期时间", () => {
    const stats = parseKimiMembership({
      subscription_balance: { amount_used_ratio: 0.62 },
      kimi_code_used_ratio: 0.18,
      expire_time: "2026-12-20T00:00:00+08:00",
    });
    expect(stats.amountUsedPercent).toBeCloseTo(62);
    expect(stats.kimiCodeUsedPercent).toBeCloseTo(18);
    expect(stats.expireTime?.toISOString()).toBe("2026-12-19T16:00:00.000Z");
  });

  it("兼容已经是百分比的字段和 camelCase", () => {
    const stats = parseKimiMembership({
      subscriptionBalance: { amountUsedRatio: 40 },
      kimiCodeUsedRatio: 12,
    });
    expect(stats.amountUsedPercent).toBe(40);
    expect(stats.kimiCodeUsedPercent).toBe(12);
  });

  it("关键字段都缺失时失败，而不是填入假数据", () => {
    expect(() => parseKimiMembership({ hello: "world" })).toThrow(/缺少可用字段/);
  });
});
