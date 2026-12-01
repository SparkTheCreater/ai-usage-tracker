import { describe, expect, it } from "vitest";
import { buildSpendMetric, joinedMetricNote } from "../src/present-spend.js";

describe("花费指标组装", () => {
  it("组合备注、来源与截止说明，并在没有金额时显示暂无数据", () => {
    const metric = buildSpendMetric({
      value: 15.5,
      currency: "CNY",
      spendNote: "估算",
      spendSource: "console-session",
      extraNotes: ["日账单数据截止 12月14日"],
    });
    expect(metric.id).toBe("spend");
    expect(metric.label).toBe("本月花费");
    expect(metric.value).toBeCloseTo(15.5);
    expect(metric.unit).toBe("CNY");
    expect(metric.note).toBe("估算 · 来源：控制台会话 · 日账单数据截止 12月14日");
    expect(metric.text).toBeUndefined();
    expect(metric.estimated).toBeUndefined();
  });

  it("没有金额时标记暂无数据，估算时带 estimated", () => {
    const metric = buildSpendMetric({ currency: "CNY", estimated: true });
    expect(metric.value).toBeUndefined();
    expect(metric.text).toBe("暂无数据");
    expect(metric.estimated).toBe(true);
    expect(metric.note).toBeUndefined();
  });

  it("joinedMetricNote 会丢掉空备注", () => {
    expect(joinedMetricNote([undefined, "", "来源：官方 API"])).toBe("来源：官方 API");
    expect(joinedMetricNote([])).toBeUndefined();
  });
});
