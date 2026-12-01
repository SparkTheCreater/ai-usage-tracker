import { parseTimestamp } from "../periods.js";
import { firstNumber, firstString, isRecord, toPercent } from "../parse-utils.js";

export interface CursorUsage {
  billingCycleStart?: Date;
  billingCycleEnd?: Date;
  autoPercentUsed?: number;
  apiPercentUsed?: number;
  onDemandUsed?: number;
  onDemandCurrency?: string;
  membershipType?: string;
}

const START_PATHS = [
  "billingCycleStart",
  "billing_cycle_start",
  "periodStart",
  "period_start",
  "currentPeriodStart",
  "current_period_start",
  "startDate",
  "start_date",
  "start",
];

const END_PATHS = [
  "billingCycleEnd",
  "billing_cycle_end",
  "periodEnd",
  "period_end",
  "currentPeriodEnd",
  "current_period_end",
  "endDate",
  "end_date",
  "end",
];

function mergeObjects(values: unknown[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const value of values) {
    if (isRecord(value)) {
      Object.assign(result, value);
      if (isRecord(value.data)) {
        Object.assign(result, value.data);
      }
      if (isRecord(value.usage)) {
        Object.assign(result, value.usage);
      }
    }
  }
  return result;
}

function parseOnDemand(source: Record<string, unknown>): {
  used?: number;
  currency?: string;
} {
  const onDemand = source.onDemand ?? source.on_demand ?? source.ondemand;
  if (isRecord(onDemand)) {
    const usedCents = firstNumber(onDemand, ["usedCents", "used_cents", "spendCents"]);
    if (usedCents !== undefined) {
      return {
        used: usedCents / 100,
        currency: firstString(onDemand, ["currency"]) ?? "USD",
      };
    }
    const used = firstNumber(onDemand, ["used", "spend", "amount", "total", "usedUsd", "usedUSD"]);
    return {
      used,
      currency: firstString(onDemand, ["currency"]) ?? "USD",
    };
  }
  const usedCents = firstNumber(source, ["onDemandUsedCents", "on_demand_used_cents"]);
  if (usedCents !== undefined) {
    return { used: usedCents / 100, currency: "USD" };
  }
  const used = firstNumber(source, ["onDemandUsed", "on_demand_used", "onDemandSpend"]);
  return { used, currency: firstString(source, ["onDemandCurrency"]) ?? "USD" };
}

/** 合并 usage-summary 与 get-current-period-usage，缺字段时不编造数字。 */
export function parseCursorUsage(summary: unknown, periodUsage?: unknown): CursorUsage {
  const source = mergeObjects([summary, periodUsage]);
  const start = parseTimestamp(firstString(source, START_PATHS) ?? firstNumber(source, START_PATHS));
  const end = parseTimestamp(firstString(source, END_PATHS) ?? firstNumber(source, END_PATHS));
  const autoPercent = toPercent(
    firstNumber(source, [
      "autoPercentUsed",
      "auto_percent_used",
      "individualPercentUsed",
      "namedPercentUsed",
      "plan.autoPercentUsed",
    ]),
  );
  const apiPercent = toPercent(
    firstNumber(source, [
      "apiPercentUsed",
      "api_percent_used",
      "thirdPartyPercentUsed",
      "third_party_percent_used",
    ]),
  );
  const onDemand = parseOnDemand(source);

  return {
    billingCycleStart: start ?? undefined,
    billingCycleEnd: end ?? undefined,
    autoPercentUsed: autoPercent,
    apiPercentUsed: apiPercent,
    onDemandUsed: onDemand.used,
    onDemandCurrency: onDemand.currency,
    membershipType: firstString(source, ["membershipType", "membership_type", "plan", "planName"]),
  };
}

export function hasCursorUsageNumbers(usage: CursorUsage): boolean {
  return (
    usage.autoPercentUsed !== undefined ||
    usage.apiPercentUsed !== undefined ||
    usage.onDemandUsed !== undefined ||
    (usage.billingCycleStart !== undefined && usage.billingCycleEnd !== undefined)
  );
}
