import { makeCard } from "./cards.js";
import {
  formatShanghaiDateTime,
  formatShanghaiShortDate,
  getShanghaiCalendarMonth,
} from "./periods.js";
import {
  normalizeEnabledProviders,
  SHANGHAI_TIMEZONE,
  SNAPSHOT_VERSION,
  type ProviderId,
  type UsageSnapshot,
} from "./types.js";

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

/** 生成贴近真实数据的演示快照，便于插件与桌面小组件预览完整界面。 */
export function generateDemoSnapshot(
  now: Date = new Date(),
  enabledProviders?: ProviderId[],
): UsageSnapshot {
  const month = getShanghaiCalendarMonth(now);
  const cursorStart = addDays(now, -18);
  const cursorEnd = addDays(now, 12);
  const grokReset = addDays(now, 3);
  const antigravityReset = addHours(now, 2);
  const geminiFiveHourReset = addHours(now, 3);
  const geminiWeeklyReset = addDays(now, 4);
  const notebookReset = addHours(now, 3);
  const museReset = addHours(now, 96);

  const allCards = [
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
    makeCard("antigravity", {
      status: "ok",
      period: {
        start: addHours(antigravityReset, -5).toISOString(),
        end: antigravityReset.toISOString(),
        timeZone: SHANGHAI_TIMEZONE,
        kind: "quota-window",
        label: `重置 ${formatShanghaiDateTime(antigravityReset)}`,
      },
      metrics: [
        { id: "gemini-weekly", label: "Gemini 周额度", kind: "progress", percent: 62 },
        { id: "gemini-5h", label: "Gemini 5小时", kind: "progress", percent: 28 },
        { id: "3p-weekly", label: "Claude / GPT 周额度", kind: "progress", percent: 19 },
        { id: "3p-5h", label: "Claude / GPT 5小时", kind: "progress", percent: 12 },
        {
          id: "reset",
          label: "下次重置",
          kind: "datetime",
          text: formatShanghaiDateTime(antigravityReset),
        },
      ],
      updatedAt: now.toISOString(),
    }),
    makeCard("gemini-web", {
      status: "ok",
      title: "Gemini Pro",
      unofficial: true,
      period: {
        start: addHours(geminiFiveHourReset, -5).toISOString(),
        end: geminiFiveHourReset.toISOString(),
        timeZone: SHANGHAI_TIMEZONE,
        kind: "quota-window",
        label: `重置 ${formatShanghaiDateTime(geminiFiveHourReset)}`,
      },
      metrics: [
        {
          id: "five-hour-quota",
          label: "5小时额度",
          kind: "progress",
          percent: 24,
          note: `重置 ${formatShanghaiDateTime(geminiFiveHourReset)}`,
        },
        {
          id: "weekly-quota",
          label: "本周额度",
          kind: "progress",
          percent: 12,
          note: `重置 ${formatShanghaiDateTime(geminiWeeklyReset)}`,
        },
        {
          id: "reset",
          label: "下次重置",
          kind: "datetime",
          text: formatShanghaiDateTime(geminiFiveHourReset),
        },
      ],
      updatedAt: now.toISOString(),
    }),
    makeCard("notebooklm", {
      status: "ok",
      unofficial: true,
      period: {
        start: addHours(notebookReset, -5).toISOString(),
        end: notebookReset.toISOString(),
        timeZone: SHANGHAI_TIMEZONE,
        kind: "rolling-quota",
        label: `重置 ${formatShanghaiDateTime(notebookReset)}`,
      },
      metrics: [
        { id: "rolling-quota", label: "5小时额度", kind: "progress", percent: 28 },
        { id: "weekly-quota", label: "本周额度", kind: "progress", percent: 9 },
        {
          id: "reset",
          label: "下次重置",
          kind: "datetime",
          text: formatShanghaiDateTime(notebookReset),
        },
      ],
      updatedAt: now.toISOString(),
    }),
    makeCard("muse", {
      status: "ok",
      title: "Muse 免费版",
      unofficial: true,
      period: {
        start: addHours(museReset, -24 * 7).toISOString(),
        end: museReset.toISOString(),
        timeZone: SHANGHAI_TIMEZONE,
        kind: "weekly-quota",
        label: `重置 ${formatShanghaiDateTime(museReset)}`,
      },
      metrics: [
        {
          id: "weekly-quota",
          label: "本周额度",
          kind: "progress",
          percent: 18,
          note: `重置 ${formatShanghaiDateTime(museReset)}`,
        },
        {
          id: "topup-quota",
          label: "额外的使用额度",
          kind: "progress",
          percent: 0,
          text: "已使用 0%（剩余 10 亿个词元）",
          note: "已使用 0%（剩余 10 亿个词元）",
        },
        {
          id: "reset",
          label: "下次重置",
          kind: "datetime",
          text: formatShanghaiDateTime(museReset),
        },
      ],
      updatedAt: now.toISOString(),
    }),
  ];

  if (enabledProviders === undefined) {
    return {
      version: SNAPSHOT_VERSION,
      generatedAt: now.toISOString(),
      demo: true,
      cards: allCards,
    };
  }

  const providers = normalizeEnabledProviders(enabledProviders);
  const allowed = new Set<ProviderId>(providers);
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    demo: true,
    enabledProviders: providers,
    cards: allCards.filter((card) => allowed.has(card.id)),
  };
}
