import { parseTimestamp } from "../periods.js";
import {
  firstNumber,
  firstString,
  isRecord,
  toPercent,
} from "../parse-utils.js";
import type { DiagnosticField, ProviderCard, UsageMetric } from "../types.js";
import { makeCard, withUpdatedAt } from "../cards.js";
import { formatShanghaiShortDate, periodFromStartEnd } from "../periods.js";

export const CURSOR_INCLUDED_LABEL = "Included（Cursor）";
export const CURSOR_OTHERS_LABEL = "Others（第三方）";
export const CURSOR_ON_DEMAND_LABEL = "On-Demand 按需计费";
export const CURSOR_TOTAL_LABEL = "本期总用量";
export const CURSOR_MISSING_USAGE_MESSAGE =
  "已取得订阅周期，但未解析到用量进度。请展开下方诊断信息，把字段名发给我们。";

export interface CursorUsage {
  billingCycleStart?: Date;
  billingCycleEnd?: Date;
  autoPercentUsed?: number;
  apiPercentUsed?: number;
  totalPercentUsed?: number;
  autoUsed?: number;
  autoLimit?: number;
  apiUsed?: number;
  apiLimit?: number;
  totalUsed?: number;
  totalLimit?: number;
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

const AUTO_PERCENT_PATHS = [
  "autoPercentUsed",
  "auto_percent_used",
  "includedPercentUsed",
  "included_percent_used",
  "individualUsage.plan.autoPercentUsed",
  "individualUsage.plan.auto_percent_used",
  "individual_usage.plan.autoPercentUsed",
  "planUsage.autoPercentUsed",
  "plan_usage.autoPercentUsed",
  "plan.autoPercentUsed",
];

const API_PERCENT_PATHS = [
  "apiPercentUsed",
  "api_percent_used",
  "othersPercentUsed",
  "otherPercentUsed",
  "thirdPartyPercentUsed",
  "third_party_percent_used",
  "individualUsage.plan.apiPercentUsed",
  "individualUsage.plan.api_percent_used",
  "planUsage.apiPercentUsed",
  "plan_usage.apiPercentUsed",
  "plan.apiPercentUsed",
];

const TOTAL_PERCENT_PATHS = [
  "totalPercentUsed",
  "total_percent_used",
  "individualUsage.plan.totalPercentUsed",
  "planUsage.totalPercentUsed",
  "plan.totalPercentUsed",
];

function pushRoot(roots: Record<string, unknown>[], value: unknown): void {
  if (!isRecord(value) || roots.includes(value)) {
    return;
  }
  roots.push(value);
  const nestedKeys = [
    "data",
    "usage",
    "individualUsage",
    "individual_usage",
    "planUsage",
    "plan_usage",
    "plan",
  ];
  for (const key of nestedKeys) {
    pushRoot(roots, value[key]);
  }
}

export function collectCursorRoots(...values: unknown[]): Record<string, unknown>[] {
  const roots: Record<string, unknown>[] = [];
  for (const value of values) {
    pushRoot(roots, value);
  }
  return roots;
}

function firstNumberAcross(
  roots: Record<string, unknown>[],
  paths: string[],
): number | undefined {
  for (const root of roots) {
    const found = firstNumber(root, paths);
    if (typeof found === "number") {
      return found;
    }
  }
  return undefined;
}

function firstStringAcross(
  roots: Record<string, unknown>[],
  paths: string[],
): string | undefined {
  for (const root of roots) {
    const found = firstString(root, paths);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function percentAcross(
  roots: Record<string, unknown>[],
  paths: string[],
): number | undefined {
  const raw = firstNumberAcross(roots, paths);
  return typeof raw === "number" ? toPercent(raw) : undefined;
}

function usedLimit(
  roots: Record<string, unknown>[],
  usedPaths: string[],
  limitPaths: string[],
): { used?: number; limit?: number; percent?: number } {
  const used = firstNumberAcross(roots, usedPaths);
  const limit = firstNumberAcross(roots, limitPaths);
  if (typeof used !== "number" || typeof limit !== "number" || limit <= 0) {
    return { used, limit };
  }
  return { used, limit, percent: (used / limit) * 100 };
}

function parseOnDemandFromObject(source: Record<string, unknown>, generic = false): {
  used?: number;
  currency?: string;
} {
  const usedCents = firstNumber(source, ["usedCents", "used_cents", "spendCents"]);
  if (typeof usedCents === "number") {
    return {
      used: usedCents / 100,
      currency: firstString(source, ["currency"]) ?? "USD",
    };
  }
  const usedPaths = generic
    ? ["used", "spend", "amount", "total", "usedUsd", "usedUSD"]
    : ["onDemandUsed", "on_demand_used", "onDemandSpend", "onDemandUsedCents", "on_demand_used_cents"];
  const used = firstNumber(source, usedPaths);
  if (typeof used === "number") {
    const cents = firstNumber(source, ["onDemandUsedCents", "on_demand_used_cents"]);
    if (!generic && typeof cents === "number") {
      return { used: cents / 100, currency: firstString(source, ["onDemandCurrency", "currency"]) ?? "USD" };
    }
    return {
      used,
      currency: firstString(source, ["currency", "onDemandCurrency"]) ?? "USD",
    };
  }
  return {};
}

function parseOnDemand(roots: Record<string, unknown>[]): {
  used?: number;
  currency?: string;
} {
  for (const source of roots) {
    const embedded = source.onDemand ?? source.on_demand ?? source.ondemand;
    if (isRecord(embedded)) {
      const parsed = parseOnDemandFromObject(embedded, true);
      if (typeof parsed.used === "number") {
        return parsed;
      }
    }
    const parsed = parseOnDemandFromObject(source, false);
    if (typeof parsed.used === "number") {
      return parsed;
    }
  }
  return {};
}

/** 合并 usage-summary 与 get-current-period-usage。0 是合法用量，不得按 falsy 丢掉。 */
export function parseCursorUsage(summary: unknown, periodUsage?: unknown): CursorUsage {
  const roots = collectCursorRoots(summary, periodUsage);
  const start = parseTimestamp(
    firstStringAcross(roots, START_PATHS) ?? firstNumberAcross(roots, START_PATHS),
  );
  const end = parseTimestamp(
    firstStringAcross(roots, END_PATHS) ?? firstNumberAcross(roots, END_PATHS),
  );

  const includedSpend = usedLimit(
    roots,
    ["includedSpend", "included_spend", "autoUsed", "auto_used"],
    ["includedLimit", "included_limit", "autoLimit", "auto_limit"],
  );
  const planSpend = usedLimit(roots, ["used"], ["limit"]);
  const othersSpend = usedLimit(
    roots,
    ["apiUsed", "api_used", "othersSpend", "otherSpend"],
    ["apiLimit", "api_limit", "othersLimit", "otherLimit"],
  );
  const totalSpend = usedLimit(
    roots,
    ["totalSpend", "total_spend", "totalUsed", "total_used"],
    ["limit", "totalLimit", "total_limit"],
  );

  let autoPercent = percentAcross(roots, AUTO_PERCENT_PATHS);
  let apiPercent = percentAcross(roots, API_PERCENT_PATHS);
  const totalPercent = percentAcross(roots, TOTAL_PERCENT_PATHS) ?? totalSpend.percent;

  if (autoPercent === undefined) {
    autoPercent = includedSpend.percent ?? planSpend.percent;
  }
  if (apiPercent === undefined) {
    apiPercent = othersSpend.percent;
  }

  const onDemand = parseOnDemand(roots);

  const membershipType = firstStringAcross(roots, [
    "membershipType",
    "membership_type",
    "planName",
    "plan_name",
    "membership.plan",
    "membership.name",
  ]);

  return {
    billingCycleStart: start ?? undefined,
    billingCycleEnd: end ?? undefined,
    autoPercentUsed: autoPercent,
    apiPercentUsed: apiPercent,
    totalPercentUsed: totalPercent,
    autoUsed: includedSpend.used ?? (autoPercent !== undefined ? planSpend.used : undefined),
    autoLimit: includedSpend.limit ?? (autoPercent !== undefined ? planSpend.limit : undefined),
    apiUsed: othersSpend.used,
    apiLimit: othersSpend.limit,
    totalUsed: totalSpend.used,
    totalLimit: totalSpend.limit,
    onDemandUsed: onDemand.used,
    onDemandCurrency: onDemand.currency,
    membershipType,
  };
}

export function hasCursorUsageNumbers(usage: CursorUsage): boolean {
  return (
    usage.autoPercentUsed !== undefined ||
    usage.apiPercentUsed !== undefined ||
    usage.totalPercentUsed !== undefined ||
    usage.onDemandUsed !== undefined ||
    (usage.billingCycleStart !== undefined && usage.billingCycleEnd !== undefined)
  );
}

export function formatCursorPlanName(raw?: string): string {
  if (!raw) {
    return "Cursor 订阅";
  }
  const normalized = raw.trim();
  const map: Record<string, string> = {
    pro_plus: "Pro+",
    proplus: "Pro+",
    pro: "Pro",
    business: "Business",
    team: "Team",
    free: "Free",
    hobby: "Hobby",
    enterprise: "Enterprise",
  };
  const pretty = map[normalized.toLowerCase()] ?? normalized;
  return pretty.toLowerCase().startsWith("cursor") ? pretty : `Cursor ${pretty}`;
}

function usageNote(used?: number, limit?: number): string | undefined {
  if (typeof used !== "number" || typeof limit !== "number") {
    return undefined;
  }
  return `已用 ${used} / 上限 ${limit}`;
}

export function buildCursorMetrics(usage: CursorUsage): UsageMetric[] {
  const metrics: UsageMetric[] = [];
  if (typeof usage.autoPercentUsed === "number") {
    metrics.push({
      id: "auto-pool",
      label: CURSOR_INCLUDED_LABEL,
      kind: "progress",
      percent: usage.autoPercentUsed,
      note: usageNote(usage.autoUsed, usage.autoLimit),
    });
  }
  if (typeof usage.apiPercentUsed === "number") {
    metrics.push({
      id: "api-pool",
      label: CURSOR_OTHERS_LABEL,
      kind: "progress",
      percent: usage.apiPercentUsed,
      note: usageNote(usage.apiUsed, usage.apiLimit),
    });
  }
  if (
    metrics.every((metric) => metric.kind !== "progress") &&
    typeof usage.totalPercentUsed === "number"
  ) {
    metrics.push({
      id: "total-pool",
      label: CURSOR_TOTAL_LABEL,
      kind: "progress",
      percent: usage.totalPercentUsed,
      note: usageNote(usage.totalUsed, usage.totalLimit),
    });
  }
  if (typeof usage.onDemandUsed === "number") {
    metrics.push({
      id: "on-demand",
      label: CURSOR_ON_DEMAND_LABEL,
      kind: "currency",
      value: usage.onDemandUsed,
      unit: usage.onDemandCurrency ?? "USD",
    });
  }
  return metrics;
}

export function buildCursorCard(
  usage: CursorUsage,
  extras: { diagnostics?: DiagnosticField[]; now?: Date; message?: string } = {},
): ProviderCard {
  const period =
    usage.billingCycleStart && usage.billingCycleEnd
      ? periodFromStartEnd(
          usage.billingCycleStart,
          usage.billingCycleEnd,
          "subscription-cycle",
          `${formatShanghaiShortDate(usage.billingCycleStart)} – ${formatShanghaiShortDate(usage.billingCycleEnd)}`,
        )
      : undefined;
  const metrics = buildCursorMetrics(usage);
  const hasProgress = metrics.some((metric) => metric.kind === "progress");
  const message =
    extras.message ??
    (hasProgress ? undefined : period ? CURSOR_MISSING_USAGE_MESSAGE : undefined);

  return withUpdatedAt(
    makeCard("cursor", {
      status: hasProgress || usage.onDemandUsed !== undefined ? "ok" : "degraded",
      title: formatCursorPlanName(usage.membershipType),
      period,
      metrics,
      message,
      diagnostics: extras.diagnostics,
    }),
    extras.now,
  );
}
