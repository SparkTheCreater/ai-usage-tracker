import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_MISSING_USAGE_MESSAGE,
  buildAntigravityCard,
  buildAntigravityMetrics,
  hasAntigravityUsage,
  parseAntigravityUsage,
} from "../../src/index.js";

const now = new Date("2026-12-17T07:30:00.000Z");

describe("Antigravity 用量解析", () => {
  it("解析 agy usage --json 标准结构，并把 remaining_fraction 换算为已用百分比", () => {
    const payload = {
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                {
                  id: "gemini-weekly",
                  name: "Weekly Limit Remaining",
                  window: "weekly",
                  remaining_fraction: 0.1122,
                  reset_time: "2026-12-18T05:57:58Z",
                },
                {
                  id: "gemini-5h",
                  name: "Five Hour Limit Remaining",
                  window: "5h",
                  remaining_fraction: 0.5539,
                  reset_time: "2026-12-17T09:47:50Z",
                },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                {
                  id: "3p-weekly",
                  name: "Weekly Limit Remaining",
                  window: "weekly",
                  remaining_fraction: 0.8418,
                  reset_time: "2026-12-24T05:38:08Z",
                },
                {
                  id: "3p-5h",
                  name: "Five Hour Limit Remaining",
                  window: "5h",
                  remaining_fraction: 1,
                  reset_time: "2026-12-17T10:38:08Z",
                },
              ],
            },
          ],
        },
      },
    };

    const usage = parseAntigravityUsage(payload);
    expect(usage.status).toBe("SUCCESS");
    expect(hasAntigravityUsage(usage)).toBe(true);
    expect(usage.buckets).toHaveLength(4);
    expect(usage.buckets[0]?.id).toBe("gemini-weekly");
    expect(usage.buckets[0]?.label).toBe("Gemini 周额度");
    expect(usage.buckets[0]?.usedPercent).toBeCloseTo(88.78, 2);
    expect(usage.buckets[1]?.label).toBe("Gemini 5小时");
    expect(usage.buckets[1]?.usedPercent).toBeCloseTo(44.61, 2);
    expect(usage.buckets[2]?.label).toBe("Claude / GPT 周额度");
    expect(usage.buckets[2]?.usedPercent).toBeCloseTo(15.82, 2);
    expect(usage.buckets[3]?.label).toBe("Claude / GPT 5小时");
    expect(usage.buckets[3]?.usedPercent).toBe(0);
    expect(usage.nextReset?.toISOString()).toBe("2026-12-17T09:47:50.000Z");

    const card = buildAntigravityCard(usage, { now });
    expect(card.id).toBe("antigravity");
    expect(card.title).toBe("Antigravity");
    expect(card.status).toBe("ok");
    expect(card.period?.kind).toBe("quota-window");
    expect(card.period?.end).toBe("2026-12-17T09:47:50.000Z");
    expect(card.period?.start).toBe("2026-12-17T04:47:50.000Z");
    expect(card.metrics.filter((m) => m.kind === "progress")).toHaveLength(4);
    expect(card.metrics[0]?.note).toContain("剩余 11.2%");
    expect(card.metrics[0]?.note).toContain("重置 2026年12月18日 13:57");
    expect(card.metrics.find((m) => m.id === "reset")?.text).toBe("2026年12月17日 17:47");
    expect(card.updatedAt).toBe(now.toISOString());
  });

  it("remaining_fraction 为 0 时记为 100% 已用，不得按 falsy 丢弃", () => {
    const usage = parseAntigravityUsage({
      groups: [
        {
          displayName: "Gemini Models",
          buckets: [
            {
              bucketId: "gemini-weekly",
              displayName: "Weekly Limit",
              window: "weekly",
              remainingFraction: 0,
              resetTime: "2026-12-24T00:00:00Z",
            },
          ],
        },
      ],
    });
    expect(usage.buckets[0]?.usedPercent).toBe(100);
    expect(usage.buckets[0]?.remainingPercent).toBe(0);

    const card = buildAntigravityCard(usage, { now });
    expect(card.period?.start).toBe("2026-12-17T00:00:00.000Z");
    expect(card.period?.end).toBe("2026-12-24T00:00:00.000Z");
    expect(card.metrics[0]?.percent).toBe(100);
  });

  it("支持 used_fraction、remaining_percent、used_percent 以及缺省 id/window 推断", () => {
    const usage = parseAntigravityUsage({
      data: {
        groups: [
          null,
          {
            name: "Custom Pool",
            buckets: [
              null,
              { name: "Weekly Quota", used_fraction: 0.4 },
              { name: "Five Hour Cap", remaining_percent: 25, reset_at: 1797500000 },
              { name: "Daily", used_percent: 120 },
              { name: "Empty Bucket" },
            ],
          },
          {
            buckets: [{ usage_percent: -5 }],
          },
        ],
      },
    });

    expect(usage.buckets).toHaveLength(4);
    expect(usage.buckets[0]).toMatchObject({
      id: "custom-pool-1",
      label: "Custom Pool 周额度",
      usedPercent: 40,
      remainingPercent: 60,
    });
    expect(usage.buckets[1]).toMatchObject({
      id: "custom-pool-2",
      label: "Custom Pool 5小时",
      usedPercent: 75,
      remainingPercent: 25,
    });
    expect(usage.buckets[2]).toMatchObject({
      label: "Custom Pool Daily",
      usedPercent: 100,
    });
    expect(usage.buckets[3]).toMatchObject({
      label: "Antigravity",
      usedPercent: 0,
    });
  });

  it("兼容 GetUserStatus 的 cascadeModelConfigData 结构并按模型去重", () => {
    const usage = parseAntigravityUsage({
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            null,
            { modelName: "gemini-pro", label: "Gemini Pro", quotaInfo: { remainingFraction: 0.7, resetTime: "2026-12-18T00:00:00Z" } },
            { modelName: "gemini-pro", label: "Gemini Pro", quotaInfo: { remainingFraction: 0.1 } },
            { modelName: "empty-quota", quotaInfo: {} },
            { label: "Claude Sonnet", quotaInfo: { remainingFraction: 0.9 } },
          ],
        },
      },
    });

    expect(usage.buckets).toHaveLength(2);
    expect(usage.buckets[0]).toMatchObject({
      id: "gemini-pro",
      label: "Gemini Pro",
      usedPercent: 30,
    });
    expect(usage.buckets[1]).toMatchObject({
      id: "claude-sonnet-4",
      label: "Claude Sonnet",
      usedPercent: 10,
    });

    const metrics = buildAntigravityMetrics(usage);
    expect(metrics.filter((m) => m.kind === "progress")).toHaveLength(2);
    expect(metrics[1]?.note).toBe("剩余 90%");
  });

  it("空响应或只有重置时间没有比例时绝不编造数字", () => {
    const empty = parseAntigravityUsage(null);
    expect(hasAntigravityUsage(empty)).toBe(false);
    const emptyCard = buildAntigravityCard(empty, { now });
    expect(emptyCard.status).toBe("degraded");
    expect(emptyCard.message).toBe(ANTIGRAVITY_MISSING_USAGE_MESSAGE);
    expect(emptyCard.metrics).toEqual([]);

    const resetOnly = parseAntigravityUsage({
      groups: [
        {
          name: "Gemini Models",
          buckets: [{ id: "gemini-5h", window: "5h", reset_time: "2026-12-17T12:00:00Z" }],
        },
      ],
    });
    expect(hasAntigravityUsage(resetOnly)).toBe(true);
    const resetOnlyCard = buildAntigravityCard(resetOnly, { now });
    expect(resetOnlyCard.status).toBe("degraded");
    expect(resetOnlyCard.metrics.every((m) => m.kind !== "progress")).toBe(true);
    expect(resetOnlyCard.period?.end).toBe("2026-12-17T12:00:00.000Z");
  });
});
