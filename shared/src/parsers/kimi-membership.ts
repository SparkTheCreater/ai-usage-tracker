import { parseTimestamp } from "../periods.js";
import { firstNumber, firstString, isRecord, toPercent, unwrapData } from "../parse-utils.js";

export interface KimiMembershipStats {
  amountUsedPercent?: number;
  kimiCodeUsedPercent?: number;
  expireTime?: Date;
  resetTime?: Date;
}

export function parseKimiMembership(payload: unknown): KimiMembershipStats {
  const root = unwrapData(payload);
  const subscription = isRecord(root)
    ? (root.subscription_balance ?? root.subscriptionBalance ?? root)
    : root;

  const amountRatio = firstNumber(subscription, [
    "amount_used_ratio",
    "amountUsedRatio",
    "used_ratio",
    "usedRatio",
  ]);
  const codeRatio = firstNumber(root, [
    "kimi_code_used_ratio",
    "kimiCodeUsedRatio",
    "subscription_balance.kimi_code_used_ratio",
  ]) ?? firstNumber(subscription, ["kimi_code_used_ratio", "kimiCodeUsedRatio"]);

  const expireRaw =
    firstString(root, ["expire_time", "expireTime", "expired_at", "expiredAt"]) ??
    firstNumber(root, ["expire_time", "expireTime", "expired_at", "expiredAt"]);
  const resetRaw =
    firstString(root, [
      "reset_time",
      "resetTime",
      "next_reset_time",
      "nextResetTime",
      "period_end",
      "periodEnd",
    ]) ??
    firstNumber(root, [
      "reset_time",
      "resetTime",
      "next_reset_time",
      "nextResetTime",
      "period_end",
      "periodEnd",
    ]);

  const expireTime = parseTimestamp(expireRaw) ?? undefined;
  const resetTime = parseTimestamp(resetRaw) ?? undefined;

  if (
    amountRatio === undefined &&
    codeRatio === undefined &&
    expireTime === undefined &&
    resetTime === undefined
  ) {
    throw new Error("Kimi 网页会员响应缺少可用字段");
  }

  return {
    amountUsedPercent: toPercent(amountRatio),
    kimiCodeUsedPercent: toPercent(codeRatio),
    expireTime,
    resetTime,
  };
}
