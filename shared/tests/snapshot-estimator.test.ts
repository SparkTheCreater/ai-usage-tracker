import { describe, expect, it } from "vitest";
import {
  TOP_UP_WARNING,
  estimatePeriodSpend,
  isShanghaiDateString,
  shanghaiDateOffset,
  snapshotsInPeriod,
  upsertDailySnapshot,
} from "../src/index.js";

describe("余额日快照估算器", () => {
  it("同一天的快照会被覆盖", () => {
    const history = upsertDailySnapshot(
      upsertDailySnapshot([], "2026-12-01", 100),
      "2026-12-01",
      88,
    );
    expect(history).toEqual([{ date: "2026-12-01", balance: 88 }]);
  });

  it("拒绝无效日期或余额", () => {
    expect(() => upsertDailySnapshot([], "2026-13-01", 1)).toThrow();
    expect(() => upsertDailySnapshot([], "2026-02-30", 1)).toThrow();
    expect(() => upsertDailySnapshot([], "2026-12-01", Number.NaN)).toThrow();
  });

  it("快照不足两条时无法估算", () => {
    const empty = estimatePeriodSpend([], "2026-12-01", "2027-01-01");
    expect(empty.amount).toBeNull();
    expect(empty.estimated).toBe(true);
    expect(empty.warning).toContain("暂无余额快照");
    expect(empty.topUpDetected).toBe(false);
    expect(empty.sampleCount).toBe(0);

    const single = estimatePeriodSpend(
      [{ date: "2026-12-02", balance: 50 }],
      "2026-12-01",
      "2027-01-01",
    );
    expect(single.amount).toBeNull();
    expect(single.sampleCount).toBe(1);
    expect(single.warning).toContain("快照不足");
    expect(single.topUpDetected).toBe(false);
  });

  it("用周期内首尾快照差额估算花费，并忽略周期外样本", () => {
    const history = [
      { date: "2026-11-30", balance: 200 },
      { date: "2026-12-01", balance: 100 },
      { date: "2026-12-10", balance: 80 },
      { date: "2026-12-31", balance: 70 },
      { date: "2027-01-01", balance: 10 },
    ];
    const inPeriod = snapshotsInPeriod(history, "2026-12-01", "2027-01-01");
    expect(inPeriod.map((item) => item.date)).toEqual([
      "2026-12-01",
      "2026-12-10",
      "2026-12-31",
    ]);
    const estimate = estimatePeriodSpend(history, "2026-12-01", "2027-01-01");
    expect(estimate.amount).toBe(30);
    expect(estimate.topUpDetected).toBe(false);
    expect(estimate.warning).toBeUndefined();
  });

  it("周期内余额回升时标记可能充值，并给出偏差提示", () => {
    const estimate = estimatePeriodSpend(
      [
        { date: "2026-12-01", balance: 100 },
        { date: "2026-12-08", balance: 80 },
        { date: "2026-12-09", balance: 150 },
        { date: "2026-12-20", balance: 140 },
      ],
      "2026-12-01",
      "2027-01-01",
    );
    expect(estimate.amount).toBe(-40);
    expect(estimate.topUpDetected).toBe(true);
    expect(estimate.warning).toBe(TOP_UP_WARNING);
  });

  it("上海日期加减按日历日计算", () => {
    expect(shanghaiDateOffset("2026-12-31", 1)).toBe("2027-01-01");
    expect(shanghaiDateOffset("2024-02-28", 1)).toBe("2024-02-29");
  });
});

describe("上海日期字符串", () => {
  it("只接受真实存在的 YYYY-MM-DD", () => {
    expect(isShanghaiDateString("2026-12-01")).toBe(true);
    expect(isShanghaiDateString("2026-13-01")).toBe(false);
    expect(isShanghaiDateString("2026-02-30")).toBe(false);
    expect(isShanghaiDateString("26-12-01")).toBe(false);
    expect(isShanghaiDateString("2026-00-01")).toBe(false);
  });
});

  it("恰好两天快照也可估算；余额持平不算充值，首日回升要标出", () => {
    const twoDays = estimatePeriodSpend(
      [
        { date: "2026-12-01", balance: 100 },
        { date: "2026-12-02", balance: 80 },
      ],
      "2026-12-01",
      "2027-01-01",
    );
    expect(twoDays.amount).toBe(20);
    expect(twoDays.sampleCount).toBe(2);
    expect(twoDays.topUpDetected).toBe(false);
    expect(twoDays.estimated).toBe(true);

    const flat = estimatePeriodSpend(
      [
        { date: "2026-12-01", balance: 100 },
        { date: "2026-12-02", balance: 100 },
      ],
      "2026-12-01",
      "2027-01-01",
    );
    expect(flat.amount).toBe(0);
    expect(flat.topUpDetected).toBe(false);

    const firstPairTopUp = estimatePeriodSpend(
      [
        { date: "2026-12-01", balance: 50 },
        { date: "2026-12-02", balance: 80 },
        { date: "2026-12-03", balance: 70 },
      ],
      "2026-12-01",
      "2027-01-01",
    );
    expect(firstPairTopUp.topUpDetected).toBe(true);
    expect(firstPairTopUp.amount).toBe(-20);
  });
