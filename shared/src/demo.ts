import { makeCard } from "./cards.js";
import {
  formatShanghaiDateTime,
  formatShanghaiShortDate,
  getShanghaiCalendarMonth,
  shanghaiLocalToDate,
} from "./periods.js";
import { SHANGHAI_TIMEZONE, SNAPSHOT_VERSION, type UsageSnapshot } from "./types.js";

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

/** 生成贴近真实数据的演示快照，便于插件与桌面小组件预览完整界面。 */
export function generateDemoSnapshot(now: Date = new Date()): UsageSnapshot {
  const month = getShanghaiCalendarMonth(now);
  const cursorStart = addDays(now, -18);
  const cursorEnd = addDays(now, 12);
  const grokReset = addDays(now, 3);
  const expire = shanghaiLocalToDate(month.year, month.month, 20);

  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    demo: true,
    cards: [
      makeCard("deepseek", {
        status: "ok",
        period: {
          start: month.start.toISOString(),
          end: month.end.toISOString(),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "calendar-month",
          label: `${month.year}年${month.month}月（${month.dateLabel}）`,
        },
        metrics: [
          { id: "balance", label: "余额", kind: "balance", value: 47.32, unit: "CNY" },
          { id: "spend", label: "本月花费", kind: "spend", value: 12.68, unit: "CNY" },
        ],
        updatedAt: now.toISOString(),
      }),
      makeCard("moonshot", {
        status: "estimated",
        period: {
          start: month.start.toISOString(),
          end: month.end.toISOString(),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "calendar-month",
          label: `${month.year}年${month.month}月（${month.dateLabel}）`,
        },
        metrics: [
          { id: "balance", label: "可用余额", kind: "balance", value: 86.5, unit: "CNY" },
          {
            id: "spend",
            label: "本月花费",
            kind: "spend",
            value: 13.5,
            unit: "CNY",
            estimated: true,
          },
        ],
        updatedAt: now.toISOString(),
      }),
      makeCard("kimi-membership", {
        status: "ok",
        unofficial: true,
        period: {
          start: now.toISOString(),
          end: expire.toISOString(),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "subscription-cycle",
          label: `到期 ${formatShanghaiShortDate(expire)}`,
        },
        metrics: [
          { id: "membership", label: "会员额度", kind: "progress", percent: 62 },
          { id: "kimi-code", label: "Kimi Code", kind: "progress", percent: 18 },
          {
            id: "expire",
            label: "到期时间",
            kind: "datetime",
            text: `${month.year}年${month.month}月20日`,
          },
        ],
        updatedAt: now.toISOString(),
      }),
      makeCard("cursor", {
        status: "ok",
        period: {
          start: cursorStart.toISOString(),
          end: cursorEnd.toISOString(),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "subscription-cycle",
          label: `${formatShanghaiShortDate(cursorStart)} – ${formatShanghaiShortDate(cursorEnd)}`,
        },
        metrics: [
          { id: "auto-pool", label: "Included（Cursor）", kind: "progress", percent: 71 },
          { id: "api-pool", label: "Others（第三方）", kind: "progress", percent: 23 },
          { id: "on-demand", label: "On-Demand 按需计费", kind: "currency", value: 0, unit: "USD" },
        ],
        updatedAt: now.toISOString(),
      }),
      makeCard("grok-bot", {
        status: "ok",
        unofficial: true,
        period: {
          start: addDays(grokReset, -7).toISOString(),
          end: grokReset.toISOString(),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "weekly-quota",
          label: `重置 ${formatShanghaiDateTime(grokReset)}`,
        },
        metrics: [
          { id: "weekly-quota", label: "本周额度", kind: "progress", percent: 34 },
          {
            id: "reset",
            label: "下次重置",
            kind: "datetime",
            text: formatShanghaiDateTime(grokReset),
          },
        ],
        updatedAt: now.toISOString(),
      }),
    ],
  };
}
