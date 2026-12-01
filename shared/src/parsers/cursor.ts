import { parseTimestamp } from "../periods.js";
import {
  firstNumber,
  firstString,
  isRecord,
  toPercent,
} from "../parse-utils.js";
import type { DiagnosticField, ProviderCard, UsageMetric } from "../types.js";
import { makeCard, withUpdatedAt } from "../cards.js";
import { formatUsd } from "../format.js";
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

/**
 * Cursor usage-summary / get-current-period-usage 的金额字段按美分计。
 * 例如 individualUsage.onDemand.used = 2029 表示 $20.29，而不是 $2,029.00。
 * 明确带 Usd 后缀的字段视为已是美元；带 Cents 后缀的一律除以 100。
 * 百分比字段不得走此换算。
 */
export function cursorCentsToUsd(value: number, fieldName = ""): number {
  const name = fieldName.toLowerCase();
  if (name.includes("usd")) {
    return value;
  }
  if (name.includes("cents")) {
    return value / 100;
  }
  // 控制台常见约定：整型为美分；已带小数则视为美元，避免二次换算。
  if (Number.isInteger(value)) {
    return value / 100;
  }
  return value;
}

function firstNumberWithPath(
  source: Record<string, unknown>,
  paths: string[],
): { value: number; path: string } | undefined {
  for (const path of paths) {
    const value = firstNumber(source, [path]);
    if (typeof value === "number") {
      return { value, path };
    }
  }
  return undefined;
}

function parseOnDemandFromObject(source: Record<string, unknown>, generic: boolean): {
  used?: number;
  currency?: string;
} {
  const currency =
    firstString(source, generic ? ["currency"] : ["onDemandCurrency", "currency", "on_demand_currency"]) || "USD";

  const cents = firstNumberWithPath(source, [
    "usedCents",
    "used_cents",
    "spendCents",
    "spend_cents",
    "onDemandUsedCents",
    "on_demand_used_cents",
  ]);
  if (cents) {
    return { used: cents.value / 100, currency };
  }

  const usd = firstNumberWithPath(source, ["usedUsd", "usedUSD", "used_usd", "spendUsd", "spend_usd", "onDemandUsedUsd"]);
  if (usd) {
    return { used: usd.value, currency };
  }

  const usedPaths = generic
    ? ["used", "spend", "amount", "total", "limit"]
    : [
        "onDemandUsed",
        "on_demand_used",
        "onDemandSpend",
        "on_demand_spend",
        "spendLimitUsage",
        "spend_limit_usage",
      ];
  const used = firstNumberWithPath(source, usedPaths);
  if (used) {
    return { used: cursorCentsToUsd(used.value, used.path), currency };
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
type CursorSpendPool = { used?: number; limit?: number; percent?: number };

function firstTimestampAcross(roots: Record<string, unknown>[], paths: string[]): Date | undefined {
  return parseTimestamp(firstStringAcross(roots, paths) || firstNumberAcross(roots, paths)) || undefined;
}

function cursorPoolPercents(
  roots: Record<string, unknown>[],
  includedSpend: CursorSpendPool,
  planSpend: CursorSpendPool,
  othersSpend: CursorSpendPool,
  totalSpend: CursorSpendPool,
): { autoPercent?: number; apiPercent?: number; totalPercent?: number } {
  return {
    autoPercent: percentAcross(roots, AUTO_PERCENT_PATHS) ?? includedSpend.percent ?? planSpend.percent,
    apiPercent: percentAcross(roots, API_PERCENT_PATHS) ?? othersSpend.percent,
    totalPercent: percentAcross(roots, TOTAL_PERCENT_PATHS) ?? totalSpend.percent,
  };
}

function cursorAutoPool(
  includedSpend: CursorSpendPool,
  planSpend: CursorSpendPool,
  autoPercent?: number,
): { autoUsed?: number; autoLimit?: number } {
  const usePlan = autoPercent !== undefined;
  return {
    autoUsed: includedSpend.used ?? (usePlan ? planSpend.used : undefined),
    autoLimit: includedSpend.limit ?? (usePlan ? planSpend.limit : undefined),
  };
}

export function parseCursorUsage(summary: unknown, periodUsage?: unknown): CursorUsage {
  const roots = collectCursorRoots(summary, periodUsage);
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
  const percents = cursorPoolPercents(roots, includedSpend, planSpend, othersSpend, totalSpend);
  const autoPool = cursorAutoPool(includedSpend, planSpend, percents.autoPercent);
  const onDemand = parseOnDemand(roots);

  return {
    billingCycleStart: firstTimestampAcross(roots, START_PATHS),
    billingCycleEnd: firstTimestampAcross(roots, END_PATHS),
    autoPercentUsed: percents.autoPercent,
    apiPercentUsed: percents.apiPercent,
    totalPercentUsed: percents.totalPercent,
    autoUsed: autoPool.autoUsed,
    autoLimit: autoPool.autoLimit,
    apiUsed: othersSpend.used,
    apiLimit: othersSpend.limit,
    totalUsed: totalSpend.used,
    totalLimit: totalSpend.limit,
    onDemandUsed: onDemand.used,
    onDemandCurrency: onDemand.currency,
    membershipType: firstStringAcross(roots, [
      "membershipType",
      "membership_type",
      "planName",
      "plan_name",
      "membership.plan",
      "membership.name",
    ]),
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
  const pretty = map[normalized.toLowerCase()] || normalized;
  return pretty.toLowerCase().startsWith("cursor") ? pretty : `Cursor ${pretty}`;
}

function usageNote(used?: number, limit?: number): string | undefined {
  if (typeof used !== "number" || typeof limit !== "number") {
    return undefined;
  }
  // used / limit 与接口金额同为美分，进度条百分比用原始比值，注释换算为美元。
  return `已用 ${formatUsd(cursorCentsToUsd(used))} / 上限 ${formatUsd(cursorCentsToUsd(limit))}`;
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
      unit: usage.onDemandCurrency || "USD",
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
