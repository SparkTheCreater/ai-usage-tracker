/**
 * Asia/Shanghai（UTC+8，无夏令时）周期计算。
 * 四家服务的周期互不混用，调用方必须按服务选择对应函数。
 */

import {
  SHANGHAI_OFFSET_SECONDS,
  SHANGHAI_TIMEZONE,
  type BillingPeriod,
  type PeriodKind,
} from "./types.js";

export interface ShanghaiDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const SHANGHAI_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: SHANGHAI_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function part(
  parts: Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes,
): number {
  const value = parts.find((item) => item.type === type)?.value;
  if (!value) {
    throw new Error(`无法解析 Asia/Shanghai 时间分量：${type}`);
  }
  return Number(value);
}

/** 将任意时刻拆成 Asia/Shanghai 墙上日历时间。 */
export function getShanghaiDateTime(date: Date = new Date()): ShanghaiDateTime {
  const parts = SHANGHAI_FORMATTER.formatToParts(date);
  return {
    year: part(parts, "year"),
    month: part(parts, "month"),
    day: part(parts, "day"),
    hour: part(parts, "hour"),
    minute: part(parts, "minute"),
    second: part(parts, "second"),
  };
}

/**
 * 把 Asia/Shanghai 墙上时间转换为 UTC Date。
 * 上海全年固定 UTC+8，不存在夏令时跳变。
 */
export function shanghaiLocalToDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
): Date {
  return new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, millisecond) -
      SHANGHAI_OFFSET_SECONDS * 1000,
  );
}

export function toShanghaiDateString(date: Date = new Date()): string {
  const { year, month, day } = getShanghaiDateTime(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatShanghaiDate(date: Date): string {
  const { year, month, day } = getShanghaiDateTime(date);
  return `${year}年${month}月${day}日`;
}

export function formatShanghaiDateTime(date: Date): string {
  const { year, month, day, hour, minute } = getShanghaiDateTime(date);
  return `${year}年${month}月${day}日 ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function formatShanghaiMonthDay(date: Date, separator: string, daySuffix = ""): string {
  const { month, day } = getShanghaiDateTime(date);
  return `${month}${separator}${day}${daySuffix}`;
}

export function formatShanghaiShortDate(date: Date): string {
  return formatShanghaiMonthDay(date, "月", "日");
}

export interface CalendarMonthRange {
  start: Date;
  end: Date;
  startUnixSec: number;
  endUnixSec: number;
  startMs: number;
  endMs: number;
  year: number;
  month: number;
  dateLabel: string;
}

function formatMonthLabel(start: Date, endExclusive: Date): string {
  const endInclusive = new Date(endExclusive.getTime() - 1);
  return `${formatShanghaiShortDate(start)} – ${formatShanghaiShortDate(endInclusive)}`;
}

/**
 * DeepSeek / Kimi 开放平台使用的北京时间自然月：
 * 当月 1 日 00:00 至下月 1 日 00:00（Asia/Shanghai）。
 */
export function getShanghaiCalendarMonth(now: Date = new Date()): CalendarMonthRange {
  const { year, month } = getShanghaiDateTime(now);
  const start = shanghaiLocalToDate(year, month, 1, 0, 0, 0, 0);
  const endMonth = month === 12 ? 1 : month + 1;
  const endYear = month === 12 ? year + 1 : year;
  const end = shanghaiLocalToDate(endYear, endMonth, 1, 0, 0, 0, 0);
  return {
    start,
    end,
    startUnixSec: Math.floor(start.getTime() / 1000),
    endUnixSec: Math.floor(end.getTime() / 1000),
    startMs: start.getTime(),
    endMs: end.getTime(),
    year,
    month,
    dateLabel: formatMonthLabel(start, end),
  };
}

export function createCalendarMonthPeriod(now: Date = new Date()): BillingPeriod {
  const range = getShanghaiCalendarMonth(now);
  return {
    start: range.start.toISOString(),
    end: range.end.toISOString(),
    timeZone: SHANGHAI_TIMEZONE,
    kind: "calendar-month",
    label: `${range.year}年${range.month}月（${range.dateLabel}）`,
  };
}

export function createPeriodFromRange(
  start: Date,
  end: Date,
  kind: PeriodKind,
  label?: string,
): BillingPeriod {
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    timeZone: SHANGHAI_TIMEZONE,
    kind,
    label: label ?? formatMonthLabel(start, end),
  };
}

/** 将接口返回的时间戳（秒或毫秒，或 ISO 字符串）解析为 Date；无效则返回 null。 */
function dateFromUnixishNumber(value: number): Date | null {
  const ms = value < 1e12 ? value * 1000 : value;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateFromTimestampString(value: string): Date | null {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && value.trim() !== "") {
    if (/^\d+$/.test(value.trim())) {
      const date = dateFromUnixishNumber(numeric);
      if (date) {
        return date;
      }
    }
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseTimestamp(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return dateFromUnixishNumber(value);
  }
  if (typeof value === "string" && value.trim()) {
    return dateFromTimestampString(value);
  }
  return null;
}

export function periodFromStartEnd(
  startValue: unknown,
  endValue: unknown,
  kind: PeriodKind,
  fallbackLabel?: string,
): BillingPeriod | undefined {
  const start = parseTimestamp(startValue);
  const end = parseTimestamp(endValue);
  if (!start || !end) {
    return undefined;
  }
  return createPeriodFromRange(start, end, kind, fallbackLabel ?? formatMonthLabel(start, end));
}
