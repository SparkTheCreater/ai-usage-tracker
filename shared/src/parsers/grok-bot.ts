import { parseTimestamp } from "../periods.js";
import { firstNumber, firstString, isRecord, toPercent, unwrapData } from "../parse-utils.js";

export interface GrokBotUsage {
  usagePercent?: number;
  nextReset?: Date;
}

/** 非官方接口。任何关键字段缺失时返回空值，由调用方展示引导文案，绝不编造数字。 */
export function parseGrokBotUsage(payload: unknown): GrokBotUsage {
  const root = unwrapData(payload);
  const source = isRecord(root) ? root : {};
  const usagePercent = toPercent(
    firstNumber(source, [
      "usage_percent",
      "usagePercent",
      "percent",
      "used_percent",
      "usedPercent",
      "quota_percent",
    ]),
  );
  const resetRaw =
    firstString(source, [
      "next_reset_timestamp_utc",
      "nextResetTimestampUtc",
      "next_reset_at",
      "nextResetAt",
      "next_reset",
      "resetAt",
    ]) ||
    firstNumber(source, [
      "next_reset_timestamp_utc",
      "nextResetTimestampUtc",
      "next_reset_at",
      "nextResetAt",
      "next_reset",
    ]);
  return {
    usagePercent,
    nextReset: parseTimestamp(resetRaw) || undefined,
  };
}

export function hasGrokBotUsage(usage: GrokBotUsage): boolean {
  return usage.usagePercent !== undefined || usage.nextReset !== undefined;
}
