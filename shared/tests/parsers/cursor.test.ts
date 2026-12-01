import { describe, expect, it } from "vitest";
import {
  CURSOR_INCLUDED_LABEL,
  CURSOR_MISSING_USAGE_MESSAGE,
  CURSOR_OTHERS_LABEL,
  CURSOR_TOTAL_LABEL,
  buildCursorCard,
  cursorCentsToUsd,
  buildCursorMetrics,
  formatCursorPlanName,
  hasCursorUsageNumbers,
  parseCursorUsage,
} from "../../src/index.js";

describe("Cursor 订阅解析器", () => {
  it("读取顶层订阅周期、双池进度和按需费用（美分需换算）", () => {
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
    expect(hasCursorUsageNumbers(usage)).toBe(true);
  });

  it("从 usage-summary 的 individualUsage.plan 读取双池百分比，0% 也必须保留", () => {
    const usage = parseCursorUsage({
      membershipType: "pro_plus",
      billingCycleStart: "2026-11-05T16:00:00.000Z",
      billingCycleEnd: "2026-12-05T16:00:00.000Z",
      individualUsage: {
        plan: {
          autoPercentUsed: 0,
          apiPercentUsed: 0,
          totalPercentUsed: 0,
          used: 0,
          limit: 100,
          remaining: 100,
        },
        onDemand: { usedCents: 0, currency: "USD" },
      },
    });
    expect(usage.autoPercentUsed).toBe(0);
    expect(usage.apiPercentUsed).toBe(0);
    expect(usage.totalPercentUsed).toBe(0);
    expect(usage.onDemandUsed).toBe(0);

    const metrics = buildCursorMetrics(usage);
    expect(metrics.map((item) => item.label)).toEqual([
      CURSOR_INCLUDED_LABEL,
      CURSOR_OTHERS_LABEL,
      "On-Demand 按需计费",
    ]);
    expect(metrics[0]?.percent).toBe(0);
    expect(metrics[1]?.percent).toBe(0);
  });

  it("从 get-current-period-usage 的 planUsage 读取双池百分比", () => {
    const usage = parseCursorUsage(
      { billingCycleStart: "2026-11-05T16:00:00.000Z", membershipType: "pro_plus" },
      {
        planUsage: {
          autoPercentUsed: 12.5,
          apiPercentUsed: 0,
          totalPercentUsed: 12.5,
          includedSpend: 5,
          totalSpend: 5,
          limit: 40,
          remaining: 35,
        },
      },
    );
    expect(usage.billingCycleStart).toBeTruthy();
    expect(usage.autoPercentUsed).toBeCloseTo(12.5);
    expect(usage.apiPercentUsed).toBe(0);
  });

  it("百分比缺失时用 used/limit 或 totalPercentUsed 兜底，避免进度条空白", () => {
    const byLimit = parseCursorUsage({
      billingCycleStart: "2026-11-06T00:00:00.000Z",
      billingCycleEnd: "2026-12-06T00:00:00.000Z",
      individualUsage: { plan: { used: 20, limit: 80, remaining: 60 } },
    });
    expect(byLimit.autoPercentUsed).toBeCloseTo(25);
    expect(buildCursorMetrics(byLimit).some((item) => item.id === "auto-pool")).toBe(true);

    const byTotal = parseCursorUsage({
      billingCycleStart: "2026-11-06T00:00:00.000Z",
      billingCycleEnd: "2026-12-06T00:00:00.000Z",
      planUsage: { totalPercentUsed: 40, totalSpend: 8, limit: 20 },
    });
    expect(byTotal.autoPercentUsed).toBeUndefined();
    expect(byTotal.apiPercentUsed).toBeUndefined();
    expect(byTotal.totalPercentUsed).toBe(40);
    const metrics = buildCursorMetrics(byTotal);
    expect(metrics).toHaveLength(1);
    expect(metrics[0]?.id).toBe("total-pool");
    expect(metrics[0]?.label).toBe(CURSOR_TOTAL_LABEL);
    expect(metrics[0]?.percent).toBe(40);
  });

  it("只有周期没有用量字段时仍给出卡片，并提示展开诊断信息", () => {
    const usage = parseCursorUsage({
      membershipType: "pro_plus",
      billingCycleStart: "2026-11-05T16:00:00.000Z",
      billingCycleEnd: "2026-12-05T16:00:00.000Z",
    });
    expect(hasCursorUsageNumbers(usage)).toBe(true);
    const card = buildCursorCard(usage, {
      diagnostics: [{ path: "usage-summary.membershipType", value: "pro_plus" }],
    });
    expect(card.title).toBe("Cursor Pro+");
    expect(card.metrics).toHaveLength(0);
    expect(card.message).toBe(CURSOR_MISSING_USAGE_MESSAGE);
    expect(card.diagnostics?.[0]?.path).toBe("usage-summary.membershipType");
    expect(card.status).toBe("degraded");
  });

  it("会把 period usage 里的补充字段合并进来", () => {
    const usage = parseCursorUsage(
      { billingCycleStart: "2026-11-15T00:00:00.000Z" },
      {
        billing_cycle_end: "2026-12-15T00:00:00.000Z",
        api_percent_used: 0.23,
        onDemand: { used: 0 },
      },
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

  it("格式化套餐名称，并不会把 plan 对象误当成套餐名", () => {
    expect(formatCursorPlanName("pro_plus")).toBe("Cursor Pro+");
    const usage = parseCursorUsage({
      plan: { autoPercentUsed: 10, apiPercentUsed: 2 },
      planName: "business",
    });
    expect(usage.membershipType).toBe("business");
    expect(usage.autoPercentUsed).toBe(10);
  });

  it("把 individualUsage.onDemand.used 的美分 2029 解析为 20.29 美元", () => {
    const usage = parseCursorUsage({
      membershipType: "pro_plus",
      billingCycleStart: "2026-11-06T00:00:00.000Z",
      billingCycleEnd: "2026-12-06T00:00:00.000Z",
      individualUsage: {
        plan: {
          autoPercentUsed: 41.2,
          apiPercentUsed: 8,
          used: 2029,
          limit: 10000,
        },
        onDemand: { used: 2029, currency: "USD" },
      },
    });
    expect(usage.onDemandUsed).toBeCloseTo(20.29);
    expect(usage.onDemandCurrency).toBe("USD");
    // 进度条用 used/limit 的原始比值，不得把百分比再除以 100。
    expect(usage.autoPercentUsed).toBeCloseTo(41.2);
    expect(usage.apiPercentUsed).toBe(8);

    const metrics = buildCursorMetrics(usage);
    const onDemand = metrics.find((item) => item.id === "on-demand");
    expect(onDemand?.kind).toBe("currency");
    expect(onDemand?.value).toBeCloseTo(20.29);
    expect(onDemand?.unit).toBe("USD");
    const included = metrics.find((item) => item.id === "auto-pool");
    expect(included?.percent).toBeCloseTo(41.2);
    expect(included?.note).toBe("已用 $20.29 / 上限 $100.00");
  });

  it("usedUsd 已是美元不再换算；顶层 onDemandSpend 整型按美分处理", () => {
    const alreadyUsd = parseCursorUsage({
      onDemand: { usedUsd: 20.29, currency: "USD" },
    });
    expect(alreadyUsd.onDemandUsed).toBeCloseTo(20.29);

    const spend = parseCursorUsage({
      onDemandSpend: 2029,
    });
    expect(spend.onDemandUsed).toBeCloseTo(20.29);

    const fractional = parseCursorUsage({
      onDemand: { used: 20.29 },
    });
    expect(fractional.onDemandUsed).toBeCloseTo(20.29);
  });

  it("百分比缺失时按 used/limit 计算进度，比值不受美分换算影响", () => {
    const usage = parseCursorUsage({
      individualUsage: { plan: { used: 2029, limit: 10000 } },
    });
    expect(usage.autoPercentUsed).toBeCloseTo(20.29);
    const metrics = buildCursorMetrics(usage);
    expect(metrics[0]?.percent).toBeCloseTo(20.29);
  });
});

describe("Cursor 卡片与套餐名", () => {
  it("把套餐标识格式化为 Cursor 前缀的展示名", () => {
    expect(formatCursorPlanName()).toBe("Cursor 订阅");
    expect(formatCursorPlanName("pro_plus")).toBe("Cursor Pro+");
    expect(formatCursorPlanName("Cursor Pro")).toBe("Cursor Pro");
    expect(formatCursorPlanName("free")).toBe("Cursor Free");
  });

  it("有计费周期但没有进度条时给出提示，有 On-Demand 仍视为成功", () => {
    const card = buildCursorCard(
      {
        billingCycleStart: new Date("2026-11-06T00:00:00+08:00"),
        billingCycleEnd: new Date("2026-12-06T00:00:00+08:00"),
        onDemandUsed: 20.29,
        onDemandCurrency: "USD",
        membershipType: "pro_plus",
      },
      { now: new Date("2026-12-01T08:00:00.000Z") },
    );
    expect(card.title).toBe("Cursor Pro+");
    expect(card.status).toBe("ok");
    expect(card.metrics.some((item) => item.id === "on-demand" && item.value === 20.29)).toBe(true);
    expect(card.period?.kind).toBe("subscription-cycle");
  });
});

  it("没有计费周期时仍可展示用量，且明确 usd/cents 字段名按规则换算", () => {
    expect(cursorCentsToUsd(20.29, "usedUsd")).toBeCloseTo(20.29);
    expect(cursorCentsToUsd(2029, "usedCents")).toBeCloseTo(20.29);
    const card = buildCursorCard(
      { membershipType: "pro", autoPercentUsed: 20 },
      { now: new Date("2026-12-01T08:00:00.000Z") },
    );
    expect(card.period).toBeUndefined();
    expect(card.status).toBe("ok");
    expect(card.metrics.some((item) => item.kind === "progress")).toBe(true);
  });

  it("limit 为 0 不算进度，limit 为 1 时进度是 100%", () => {
    const zeroLimit = parseCursorUsage({ used: 10, limit: 0 });
    expect(zeroLimit.autoPercentUsed).toBeUndefined();
    expect(zeroLimit.totalLimit).toBe(0);
    expect(Number.isFinite(zeroLimit.autoPercentUsed as number | undefined)).toBe(false);

    const full = parseCursorUsage({ used: 1, limit: 1 });
    expect(full.autoPercentUsed).toBe(100);
    expect(full.autoUsed).toBe(1);
    expect(full.autoLimit).toBe(1);
  });

  it("included 池为 0 时不得被 plan 的 used/limit 覆盖", () => {
    const usage = parseCursorUsage({
      includedSpend: 0,
      includedLimit: 0,
      used: 50,
      limit: 100,
      autoPercentUsed: 10,
    });
    expect(usage.autoUsed).toBe(0);
    expect(usage.autoLimit).toBe(0);
    expect(usage.autoPercentUsed).toBe(10);
  });

  it("支持数字时间戳，非法日期不编造周期", () => {
    const startMs = Date.parse("2026-11-15T00:00:00.000Z");
    const usage = parseCursorUsage({
      billingCycleStart: startMs,
      billingCycleEnd: "not-a-date",
    });
    expect(usage.billingCycleStart?.toISOString()).toBe("2026-11-15T00:00:00.000Z");
    expect(usage.billingCycleEnd).toBeUndefined();
  });

  it("按需费用缺货币时默认 USD，并识别未知套餐名", () => {
    const usage = parseCursorUsage({ onDemandSpend: 199 });
    expect(usage.onDemandUsed).toBeCloseTo(1.99);
    expect(usage.onDemandCurrency).toBe("USD");
    const metrics = buildCursorMetrics({ onDemandUsed: 3, onDemandCurrency: "" });
    expect(metrics[0]?.unit).toBe("USD");
    const euro = buildCursorMetrics({ onDemandUsed: 3, onDemandCurrency: "EUR" });
    expect(euro[0]?.unit).toBe("EUR");
    expect(formatCursorPlanName("ultra")).toBe("Cursor ultra");
  });

describe("Cursor 用量判定与卡片文案", () => {
  it("任一用量字段或完整周期都算有数据，缺一半周期不算", () => {
    expect(hasCursorUsageNumbers({ autoPercentUsed: 0 })).toBe(true);
    expect(hasCursorUsageNumbers({ apiPercentUsed: 0 })).toBe(true);
    expect(hasCursorUsageNumbers({ totalPercentUsed: 0 })).toBe(true);
    expect(hasCursorUsageNumbers({ onDemandUsed: 0 })).toBe(true);
    expect(hasCursorUsageNumbers({
      billingCycleStart: new Date("2026-11-01T00:00:00.000Z"),
      billingCycleEnd: new Date("2026-12-01T00:00:00.000Z"),
    })).toBe(true);
    expect(hasCursorUsageNumbers({
      billingCycleStart: new Date("2026-11-01T00:00:00.000Z"),
    })).toBe(false);
    expect(hasCursorUsageNumbers({
      billingCycleEnd: new Date("2026-12-01T00:00:00.000Z"),
    })).toBe(false);
  });

  it("显式空消息不会被默认提示覆盖，自定义消息优先生效", () => {
    const period = {
      billingCycleStart: new Date("2026-11-06T00:00:00.000Z"),
      billingCycleEnd: new Date("2026-12-06T00:00:00.000Z"),
    };
    expect(buildCursorCard(period, { message: "" }).message).toBe("");
    expect(buildCursorCard(period, { message: "手动提示" }).message).toBe("手动提示");
    expect(buildCursorCard(period).message).toBe(CURSOR_MISSING_USAGE_MESSAGE);
  });
});
