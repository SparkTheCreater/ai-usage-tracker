/**
 * 用本地每日余额快照估算一个计费周期内的花费。
 * 当周期内出现余额回升时视为可能充值，仍给出估算但附加偏差提示。
 */

import { TOP_UP_WARNING, type BalanceSnapshot, type SpendEstimate } from "./types.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isShanghaiDateString(value: string): boolean {
  if (!DATE_RE.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() + 1 === month &&
    probe.getUTCDate() === day
  );
}

function assertDate(date: string): void {
  if (!isShanghaiDateString(date)) {
    throw new Error(`无效的 Asia/Shanghai 日期：${date}`);
  }
}

function sortByDate(history: BalanceSnapshot[]): BalanceSnapshot[] {
  return [...history].sort((a, b) => a.date.localeCompare(b.date));
}

/** 写入或覆盖某一上海日历日的余额快照。 */
export function upsertDailySnapshot(
  history: BalanceSnapshot[],
  date: string,
  balance: number,
): BalanceSnapshot[] {
  assertDate(date);
  if (!Number.isFinite(balance)) {
    throw new Error("余额必须是有限数字");
  }
  const next = history.filter((item) => item.date !== date);
  next.push({ date, balance });
  return sortByDate(next);
}

export function snapshotsInPeriod(
  history: BalanceSnapshot[],
  periodStartDate: string,
  periodEndDateExclusive: string,
): BalanceSnapshot[] {
  assertDate(periodStartDate);
  assertDate(periodEndDateExclusive);
  return sortByDate(history).filter(
    (item) => item.date >= periodStartDate && item.date < periodEndDateExclusive,
  );
}

function detectTopUp(samples: BalanceSnapshot[]): boolean {
  for (let i = 1; i < samples.length; i += 1) {
    const previous = samples[i - 1];
    const current = samples[i];
    if (!previous || !current) {
      continue;
    }
    if (current.balance > previous.balance) {
      return true;
    }
  }
  return false;
}

/**
 * 估算 [periodStartDate, periodEndDateExclusive) 内的花费。
 * 花费 = 周期内首个快照余额 − 周期内最后一个快照余额。
 * 样本不足 2 条时 amount 为 null。
 */
export function estimatePeriodSpend(
  history: BalanceSnapshot[],
  periodStartDate: string,
  periodEndDateExclusive: string,
): SpendEstimate {
  const samples = snapshotsInPeriod(history, periodStartDate, periodEndDateExclusive);
  if (samples.length < 2) {
    return {
      amount: null,
      estimated: true,
      sampleCount: samples.length,
      topUpDetected: false,
      warning: samples.length === 0 ? "暂无余额快照，无法估算本周期花费" : "快照不足两天，暂无法估算本周期花费",
    };
  }

  const first = samples[0];
  const last = samples[samples.length - 1];
  if (!first || !last) {
    return {
      amount: null,
      estimated: true,
      sampleCount: samples.length,
      topUpDetected: false,
      warning: "快照数据不完整，暂无法估算本周期花费",
    };
  }

  const topUpDetected = detectTopUp(samples);
  const amount = first.balance - last.balance;
  const result: SpendEstimate = {
    amount,
    estimated: true,
    sampleCount: samples.length,
    topUpDetected,
  };
  if (topUpDetected) {
    result.warning = TOP_UP_WARNING;
  }
  return result;
}

export function shanghaiDateOffset(date: string, days: number): string {
  assertDate(date);
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(year, month - 1, day + days));
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, "0");
  const d = String(next.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
