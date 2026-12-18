import { describe, expect, it } from "vitest";
import {
  evaluateResetReminders,
  normalizeResetReminderLeadHours,
  normalizeResetReminderRemainingThreshold,
  RESET_REMINDER_LEAD_HOURS,
  RESET_REMINDER_REMAINING_THRESHOLD_PERCENTS,
  SHANGHAI_TIMEZONE,
  SNAPSHOT_VERSION,
  type ProviderCard,
  type UsageMetric,
  type UsageSnapshot,
}
from "../src/index.js";

const NOW = new Date("2026-12-01T08:00:00.000Z");
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SETTINGS = { leadHours: 24, remainingThresholdPercent: 50 };

function isoAt(ms: number): string
{
  return new Date(NOW.getTime() + ms).toISOString();
}

function makeCard(overrides: Partial<ProviderCard> = {}): ProviderCard
{
  const metrics: UsageMetric[] = overrides.metrics ?? [
    { id: "pool", label: "额度池", kind: "progress", percent: 20 },
  ];
  return {
    id: "cursor",
    title: "Cursor 订阅",
    status: "ok",
    period: {
      start: isoAt(-20 * DAY_MS),
      end: isoAt(12 * HOUR_MS),
      timeZone: SHANGHAI_TIMEZONE,
      kind: "subscription-cycle",
      label: "测试周期",
    },
    metrics,
    ...overrides,
  };
}

function makeSnapshot(cards: ProviderCard[], demo?: boolean): UsageSnapshot
{
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: NOW.toISOString(),
    demo,
    cards,
  };
}

describe("重置提醒评估器", () =>
{
  it("归一化只接受允许集，其余回退默认 24h / 50%", () =>
  {
    expect([...RESET_REMINDER_LEAD_HOURS]).toEqual([1, 6, 12, 24, 48, 72]);
    expect([...RESET_REMINDER_REMAINING_THRESHOLD_PERCENTS]).toEqual([30, 40, 50, 60, 70, 80]);
    expect(normalizeResetReminderLeadHours(6)).toBe(6);
    expect(normalizeResetReminderLeadHours("72")).toBe(72);
    expect(normalizeResetReminderLeadHours(999)).toBe(24);
    expect(normalizeResetReminderLeadHours("nope")).toBe(24);
    expect(normalizeResetReminderLeadHours(undefined)).toBe(24);
    expect(normalizeResetReminderRemainingThreshold(80)).toBe(80);
    expect(normalizeResetReminderRemainingThreshold(10)).toBe(50);
    expect(normalizeResetReminderRemainingThreshold(undefined)).toBe(50);
  });

  it("布尔与非数值类型不被 Number 强制转换进允许集", () =>
  {
    const coerceOnlyValues: unknown[] = [true, false, null, undefined, {}, [], [24], [50]];
    for (const value of coerceOnlyValues)
    {
      expect(normalizeResetReminderLeadHours(value)).toBe(24);
      expect(normalizeResetReminderRemainingThreshold(value)).toBe(50);
    }
    expect(normalizeResetReminderLeadHours(Number.NaN)).toBe(24);
    expect(normalizeResetReminderLeadHours(Number.POSITIVE_INFINITY)).toBe(24);
    expect(normalizeResetReminderRemainingThreshold(Number.NaN)).toBe(50);
  });

  it("提前量与剩余阈值刚好等于边界时触发", () =>
  {
    const exactlyLead = makeCard({
      period: {
        start: isoAt(-20 * DAY_MS),
        end: isoAt(24 * HOUR_MS),
        timeZone: SHANGHAI_TIMEZONE,
        kind: "subscription-cycle",
        label: "测试周期",
      },
      metrics: [{ id: "pool", label: "额度池", kind: "progress", percent: 50 }],
    });
    const reminders = evaluateResetReminders(makeSnapshot([exactlyLead]), SETTINGS, NOW);
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.key).toBe(`cursor:${isoAt(24 * HOUR_MS)}`);
    expect(reminders[0]?.providerId).toBe("cursor");
    expect(reminders[0]?.title).toBe("Cursor 订阅");
    expect(reminders[0]?.periodEnd).toBe(isoAt(24 * HOUR_MS));
    expect(reminders[0]?.msUntilReset).toBe(24 * HOUR_MS);
    expect(reminders[0]?.remainingPercent).toBe(50);
    expect(reminders[0]?.metrics).toEqual([
      { id: "pool", label: "额度池", usedPercent: 50, remainingPercent: 50 },
    ]);
    expect(reminders[0]?.message).toBe(
      "Cursor 订阅 额度即将重置：当前还剩约 50% 未使用，约 1 天后重置，别浪费了。",
    );
  });

  it("刚超过提前量或剩余低于阈值时不触发", () =>
  {
    const tooEarly = makeCard({
      period: {
        start: isoAt(-20 * DAY_MS),
        end: isoAt(24 * HOUR_MS + 1),
        timeZone: SHANGHAI_TIMEZONE,
        kind: "subscription-cycle",
        label: "测试周期",
      },
    });
    const tooLittleLeft = makeCard({
      metrics: [{ id: "pool", label: "额度池", kind: "progress", percent: 51 }],
    });
    expect(evaluateResetReminders(makeSnapshot([tooEarly]), SETTINGS, NOW)).toEqual([]);
    expect(evaluateResetReminders(makeSnapshot([tooLittleLeft]), SETTINGS, NOW)).toEqual([]);
  });

  it("短周期按周期时长的四分之一缩放提前量", () =>
  {
    const shortPeriod = (endOffsetMs: number): ProviderCard =>
      makeCard({
        period: {
          start: isoAt(endOffsetMs - 8 * HOUR_MS),
          end: isoAt(endOffsetMs),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "quota-window",
          label: "短周期",
        },
      });
    const settings = { leadHours: 24, remainingThresholdPercent: 50 };
    expect(evaluateResetReminders(makeSnapshot([shortPeriod(3 * HOUR_MS)]), settings, NOW)).toEqual([]);
    expect(evaluateResetReminders(makeSnapshot([shortPeriod(2 * HOUR_MS)]), settings, NOW)).toHaveLength(1);
    expect(evaluateResetReminders(makeSnapshot([shortPeriod(1 * HOUR_MS)]), settings, NOW)).toHaveLength(1);
  });

  it("卡片剩余按已用最高的子指标计算", () =>
  {
    const multiMetric = (percents: number[]): ProviderCard =>
      makeCard({
        metrics: percents.map((percent, index) => ({
          id: `pool-${index}`,
          label: `额度池 ${index}`,
          kind: "progress" as const,
          percent,
        })),
      });
    expect(evaluateResetReminders(makeSnapshot([multiMetric([20, 50])]), SETTINGS, NOW)).toHaveLength(1);
    expect(evaluateResetReminders(makeSnapshot([multiMetric([20, 60])]), SETTINGS, NOW)).toEqual([]);
  });

  it("演示快照、错误状态与无有效周期一律跳过", () =>
  {
    expect(evaluateResetReminders(makeSnapshot([makeCard()], true), SETTINGS, NOW)).toEqual([]);
    for (const status of ["error", "unavailable", "not-configured"] as const)
    {
      expect(evaluateResetReminders(makeSnapshot([makeCard({ status })]), SETTINGS, NOW)).toEqual([]);
    }
    expect(
      evaluateResetReminders(makeSnapshot([makeCard({ status: "degraded" })]), SETTINGS, NOW),
    ).toHaveLength(1);
    expect(evaluateResetReminders(makeSnapshot([makeCard({ period: undefined })]), SETTINGS, NOW)).toEqual([]);
    expect(
      evaluateResetReminders(
        makeSnapshot([
          makeCard({
            period: {
              start: "not-a-date",
              end: isoAt(1 * HOUR_MS),
              timeZone: SHANGHAI_TIMEZONE,
              kind: "quota-window",
              label: "坏周期",
            },
          }),
        ]),
        SETTINGS,
        NOW,
      ),
    ).toEqual([]);
    expect(
      evaluateResetReminders(
        makeSnapshot([
          makeCard({
            period: {
              start: isoAt(2 * HOUR_MS),
              end: isoAt(1 * HOUR_MS),
              timeZone: SHANGHAI_TIMEZONE,
              kind: "quota-window",
              label: "倒置周期",
            },
          }),
        ]),
        SETTINGS,
        NOW,
      ),
    ).toEqual([]);
    expect(
      evaluateResetReminders(
        makeSnapshot([
          makeCard({
            period: {
              start: isoAt(-2 * HOUR_MS),
              end: isoAt(0),
              timeZone: SHANGHAI_TIMEZONE,
              kind: "quota-window",
              label: "已结束周期",
            },
          }),
        ]),
        SETTINGS,
        NOW,
      ),
    ).toEqual([]);
  });

  it("只有 progress 指标能触发，balance-only 卡不触发，percent 先 clamp", () =>
  {
    const balanceOnly = makeCard({
      id: "deepseek",
      title: "DeepSeek",
      metrics: [
        { id: "balance", label: "余额", kind: "balance", value: 90, unit: "CNY" },
        { id: "spend", label: "本月花费", kind: "spend", value: 10, unit: "CNY" },
      ],
    });
    expect(evaluateResetReminders(makeSnapshot([balanceOnly]), SETTINGS, NOW)).toEqual([]);
    const nanPercent = makeCard({
      metrics: [{ id: "pool", label: "额度池", kind: "progress", percent: Number.NaN }],
    });
    expect(evaluateResetReminders(makeSnapshot([nanPercent]), SETTINGS, NOW)).toEqual([]);
    const overHundred = makeCard({
      metrics: [{ id: "pool", label: "额度池", kind: "progress", percent: 120 }],
    });
    expect(evaluateResetReminders(makeSnapshot([overHundred]), SETTINGS, NOW)).toEqual([]);
    const negative = makeCard({
      metrics: [{ id: "pool", label: "额度池", kind: "progress", percent: -10 }],
    });
    const reminders = evaluateResetReminders(makeSnapshot([negative]), SETTINGS, NOW);
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.remainingPercent).toBe(100);
    expect(reminders[0]?.message).toContain("还剩约 100%");
  });

  it("距重置时间按小时或天四舍五入写进文案", () =>
  {
    const hoursCard = makeCard();
    const hourReminders = evaluateResetReminders(makeSnapshot([hoursCard]), SETTINGS, NOW);
    expect(hourReminders[0]?.message).toContain("约 12 小时后重置");
    const daysCard = makeCard({
      period: {
        start: isoAt(-60 * DAY_MS),
        end: isoAt(50 * HOUR_MS),
        timeZone: SHANGHAI_TIMEZONE,
        kind: "subscription-cycle",
        label: "长周期",
      },
    });
    const dayReminders = evaluateResetReminders(
      makeSnapshot([daysCard]),
      { leadHours: 72, remainingThresholdPercent: 50 },
      NOW,
    );
    expect(dayReminders[0]?.message).toContain("约 2 天后重置");
  });

  it("畸形卡片与指标条目被跳过，不影响正常卡片", () =>
  {
    const malformedMetrics = makeCard({
      metrics: [
        null,
        { id: "pool", label: "额度池", kind: "progress", percent: 20 },
      ] as unknown as UsageMetric[],
    });
    const malformedCards = [null, malformedMetrics] as unknown as ProviderCard[];
    const reminders = evaluateResetReminders(makeSnapshot(malformedCards), SETTINGS, NOW);
    expect(reminders).toHaveLength(1);
    expect(
      evaluateResetReminders(null as unknown as UsageSnapshot, SETTINGS, NOW),
    ).toEqual([]);
    expect(reminders[0]?.metrics).toHaveLength(1);
  });

  it("非法设置在评估内归一化回退默认，非法 now 不产出提醒", () =>
  {
    const card = makeCard({
      metrics: [{ id: "pool", label: "额度池", kind: "progress", percent: 45 }],
    });
    expect(
      evaluateResetReminders(
        makeSnapshot([card]),
        { leadHours: 999, remainingThresholdPercent: 999 },
        NOW,
      ),
    ).toHaveLength(1);
    expect(
      evaluateResetReminders(makeSnapshot([makeCard()]), SETTINGS, new Date("not-a-date")),
    ).toEqual([]);
  });
});

describe("Muse 重置提醒集成", () => {
  it("周额度临近重置且剩余充足时触发提醒，不受 topup-quota 已用比例干扰", () => {
    const now = new Date("2026-12-24T08:00:00.000Z"); // 重置前约 5.7 小时
    const resetsAt = new Date("2026-12-24T13:41:11.000Z");
    const snapshot = {
      version: 1 as const,
      generatedAt: now.toISOString(),
      cards: [
        {
          id: "muse" as const,
          title: "Muse 免费版",
          status: "ok" as const,
          unofficial: true,
          period: {
            start: new Date(resetsAt.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
            end: resetsAt.toISOString(),
            timeZone: "Asia/Shanghai" as const,
            kind: "weekly-quota" as const,
            label: "重置 2026年12月24日 21:41",
          },
          metrics: [
            { id: "weekly-quota", label: "本周额度", kind: "progress" as const, percent: 2 },
            {
              id: "topup-quota",
              label: "额外的使用额度",
              kind: "progress" as const,
              percent: 95,
              text: "已使用 95%",
            },
          ],
        },
      ],
    };

    const reminders = evaluateResetReminders(
      snapshot,
      { leadHours: 24, remainingThresholdPercent: 50 },
      now,
    );
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.providerId).toBe("muse");
    expect(reminders[0]?.remainingPercent).toBe(98);
    expect(reminders[0]?.message).toContain("Muse 免费版");
  });
});
