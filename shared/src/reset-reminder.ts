import {
  PROVIDER_TITLES,
  type CardStatus,
  type ProviderCard,
  type ProviderId,
  type UsageSnapshot,
} from "./types.js";

export const RESET_REMINDER_LEAD_HOURS = [1, 6, 12, 24, 48, 72] as const;
export const RESET_REMINDER_REMAINING_THRESHOLD_PERCENTS = [30, 40, 50, 60, 70, 80] as const;
export const DEFAULT_RESET_REMINDER_LEAD_HOURS = 24;
export const DEFAULT_RESET_REMINDER_REMAINING_THRESHOLD_PERCENT = 50;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const SKIPPED_STATUSES: ReadonlySet<CardStatus> = new Set<CardStatus>([
  "error",
  "unavailable",
  "not-configured",
]);

export interface ResetReminderSettings
{
  leadHours: number;
  remainingThresholdPercent: number;
}

export interface ResetReminderMetricSummary
{
  id: string;
  label: string;
  usedPercent: number;
  remainingPercent: number;
}

export interface ResetReminder
{
  key: string;
  providerId: ProviderId;
  title: string;
  periodEnd: string;
  msUntilReset: number;
  remainingPercent: number;
  metrics: ResetReminderMetricSummary[];
  message: string;
}

function normalizeAllowedNumber(
  value: unknown,
  allowed: readonly number[],
  fallback: number,
): number
{
  if (typeof value !== "number" && typeof value !== "string")
  {
    return fallback;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && allowed.includes(numeric) ? numeric : fallback;
}

export function normalizeResetReminderLeadHours(value: unknown): number
{
  return normalizeAllowedNumber(
    value,
    RESET_REMINDER_LEAD_HOURS,
    DEFAULT_RESET_REMINDER_LEAD_HOURS,
  );
}

export function normalizeResetReminderRemainingThreshold(value: unknown): number
{
  return normalizeAllowedNumber(
    value,
    RESET_REMINDER_REMAINING_THRESHOLD_PERCENTS,
    DEFAULT_RESET_REMINDER_REMAINING_THRESHOLD_PERCENT,
  );
}

function clampPercent(value: number): number
{
  return Math.min(100, Math.max(0, value));
}

function formatMsUntilReset(msUntilReset: number): string
{
  const hours = Math.round(msUntilReset / HOUR_MS);
  if (hours >= 24)
  {
    const days = Math.max(1, Math.round(msUntilReset / DAY_MS));
    return `${days} 天`;
  }
  return `${Math.max(1, hours)} 小时`;
}

function evaluateCard(
  card: ProviderCard,
  leadHours: number,
  thresholdPercent: number,
  nowMs: number,
): ResetReminder | undefined
{
  if (SKIPPED_STATUSES.has(card.status))
  {
    return undefined;
  }
  if (!card.period)
  {
    return undefined;
  }
  const startMs = Date.parse(card.period.start);
  const endMs = Date.parse(card.period.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs))
  {
    return undefined;
  }
  if (startMs >= endMs || endMs <= nowMs)
  {
    return undefined;
  }
  const progressMetrics = (card.metrics ?? []).filter(
    (metric) =>
      metric?.kind === "progress" &&
      metric.id !== "topup-quota" &&
      typeof metric.percent === "number" &&
      Number.isFinite(metric.percent),
  );
  if (progressMetrics.length === 0)
  {
    return undefined;
  }
  const metrics: ResetReminderMetricSummary[] = progressMetrics.map((metric) =>
  {
    const usedPercent = clampPercent(metric.percent as number);
    return {
      id: metric.id,
      label: metric.label,
      usedPercent,
      remainingPercent: 100 - usedPercent,
    };
  });
  const maxUsedPercent = Math.max(...metrics.map((metric) => metric.usedPercent));
  const remainingPercent = 100 - maxUsedPercent;
  if (remainingPercent < thresholdPercent)
  {
    return undefined;
  }
  const periodDurationMs = endMs - startMs;
  const effectiveLeadMs = Math.min(leadHours * HOUR_MS, periodDurationMs / 4);
  const msUntilReset = endMs - nowMs;
  if (msUntilReset > effectiveLeadMs)
  {
    return undefined;
  }
  const title = card.title || PROVIDER_TITLES[card.id] || card.id;
  const message =
    `${title} 额度即将重置：当前还剩约 ${Math.round(remainingPercent)}% 未使用，` +
    `约 ${formatMsUntilReset(msUntilReset)}后重置，别浪费了。`;
  return {
    key: `${card.id}:${card.period.end}`,
    providerId: card.id,
    title,
    periodEnd: card.period.end,
    msUntilReset,
    remainingPercent,
    metrics,
    message,
  };
}

/**
 * 纯评估：周期即将结束且额度剩余仍多时产出提醒。无 IO、无平台依赖。
 * 只有 progress 指标能算剩余比例；balance-only 卡（如 DeepSeek/Kimi）v1 不触发。
 */
export function evaluateResetReminders(
  snapshot: UsageSnapshot,
  settings: ResetReminderSettings,
  now: Date = new Date(),
): ResetReminder[]
{
  if (!snapshot || snapshot.demo === true)
  {
    return [];
  }
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs))
  {
    return [];
  }
  const leadHours = normalizeResetReminderLeadHours(settings.leadHours);
  const thresholdPercent = normalizeResetReminderRemainingThreshold(
    settings.remainingThresholdPercent,
  );
  const reminders: ResetReminder[] = [];
  for (const card of snapshot.cards ?? [])
  {
    if (!card || typeof card !== "object")
    {
      continue;
    }
    const reminder = evaluateCard(card, leadHours, thresholdPercent, nowMs);
    if (reminder)
    {
      reminders.push(reminder);
    }
  }
  return reminders;
}
