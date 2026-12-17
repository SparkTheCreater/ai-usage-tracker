import { makeCard, withUpdatedAt } from "../cards.js";
import { formatPercent } from "../format.js";
import { asArray, firstNumber, firstString, getPath, isRecord } from "../parse-utils.js";
import { formatShanghaiDateTime, parseTimestamp } from "../periods.js";
import {
  SHANGHAI_TIMEZONE,
  type BillingPeriod,
  type DiagnosticField,
  type ProviderCard,
  type UsageMetric,
} from "../types.js";

export interface AntigravityQuotaBucket {
  id: string;
  groupName: string;
  label: string;
  window?: string;
  remainingPercent?: number;
  usedPercent?: number;
  resetTime?: Date;
  description?: string;
}

export interface AntigravityUsage {
  status?: string;
  buckets: AntigravityQuotaBucket[];
  nextReset?: Date;
}

export const ANTIGRAVITY_MISSING_USAGE_MESSAGE =
  "已调用本机 Antigravity CLI，但未解析到额度数据。请确认已在 agy 中登录。";

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function readFractionAsPercent(source: Record<string, unknown>, paths: string[]): number | undefined {
  const value = firstNumber(source, paths);
  if (value === undefined) {
    return undefined;
  }
  return clampPercent(value * 100);
}

function readDirectPercent(source: Record<string, unknown>, paths: string[]): number | undefined {
  const value = firstNumber(source, paths);
  if (value === undefined) {
    return undefined;
  }
  return clampPercent(value);
}

function shortGroupName(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("gemini")) {
    return "Gemini";
  }
  if (lower.includes("claude") || lower.includes("gpt") || lower.includes("3p")) {
    return "Claude / GPT";
  }
  return raw.trim() || "Antigravity";
}

function formatWindowName(window?: string, rawName?: string): string {
  const normalized = (window || "").toLowerCase();
  if (normalized === "weekly" || normalized.includes("week")) {
    return "周额度";
  }
  if (normalized === "5h" || normalized.includes("5h") || normalized.includes("five")) {
    return "5小时";
  }
  const lowerName = (rawName || "").toLowerCase();
  if (lowerName.includes("weekly")) {
    return "周额度";
  }
  if (lowerName.includes("five hour") || lowerName.includes("5h")) {
    return "5小时";
  }
  return rawName?.trim() || "";
}

function formatBucketLabel(groupName: string, window?: string, rawName?: string): string {
  const group = shortGroupName(groupName);
  const windowLabel = formatWindowName(window, rawName);
  return windowLabel ? `${group} ${windowLabel}` : group;
}

function deriveBucketId(groupName: string, window?: string, rawId?: string, index = 0): string {
  if (rawId?.trim()) {
    return rawId.trim();
  }
  const slug = groupName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
  const suffix = window ? `-${window.toLowerCase()}` : `-${index}`;
  return `${slug || "bucket"}${suffix}`;
}

function parseBucketPercents(source: Record<string, unknown>): {
  remainingPercent?: number;
  usedPercent?: number;
} {
  const remaining =
    readFractionAsPercent(source, ["remaining_fraction", "remainingFraction"]) ??
    readDirectPercent(source, ["remaining_percent", "remainingPercent"]);
  if (remaining !== undefined) {
    return {
      remainingPercent: remaining,
      usedPercent: clampPercent(100 - remaining),
    };
  }
  const used =
    readFractionAsPercent(source, ["used_fraction", "usedFraction"]) ??
    readDirectPercent(source, ["used_percent", "usedPercent", "usage_percent", "usagePercent"]);
  if (used !== undefined) {
    return {
      remainingPercent: clampPercent(100 - used),
      usedPercent: used,
    };
  }
  return {};
}

function parseBucketResetTime(source: Record<string, unknown>): Date | undefined {
  const raw =
    firstString(source, ["reset_time", "resetTime", "reset_at", "resetAt"]) ??
    firstNumber(source, ["reset_time", "resetTime", "reset_at", "resetAt"]);
  return parseTimestamp(raw) || undefined;
}

function parseGroupBucket(
  item: unknown,
  groupName: string,
  index: number,
): AntigravityQuotaBucket | null {
  if (!isRecord(item)) {
    return null;
  }
  const rawId = firstString(item, ["id", "bucketId", "bucket_id"]);
  const rawName = firstString(item, ["name", "displayName", "display_name"]);
  const window = firstString(item, ["window", "windowType", "window_type"]);
  const { remainingPercent, usedPercent } = parseBucketPercents(item);
  const resetTime = parseBucketResetTime(item);
  if (usedPercent === undefined && !resetTime) {
    return null;
  }
  return {
    id: deriveBucketId(groupName, window, rawId, index),
    groupName,
    label: formatBucketLabel(groupName, window, rawName),
    window,
    remainingPercent,
    usedPercent,
    resetTime,
    description: firstString(item, ["description"]),
  };
}

function extractGroups(payload: unknown): unknown[] {
  const candidates = [
    getPath(payload, "command.data.groups"),
    getPath(payload, "data.groups"),
    getPath(payload, "groups"),
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }
  return [];
}

function parseGroupsPayload(groups: unknown[]): AntigravityQuotaBucket[] {
  const buckets: AntigravityQuotaBucket[] = [];
  for (const group of groups) {
    if (!isRecord(group)) {
      continue;
    }
    const groupName = firstString(group, ["name", "displayName", "display_name"]) || "Antigravity";
    const items = asArray(group.buckets);
    for (let i = 0; i < items.length; i += 1) {
      const parsed = parseGroupBucket(items[i], groupName, i);
      if (parsed) {
        buckets.push(parsed);
      }
    }
  }
  return buckets;
}

function parseCascadeModelConfigs(payload: unknown): AntigravityQuotaBucket[] {
  const configs =
    getPath(payload, "userStatus.cascadeModelConfigData.clientModelConfigs") ??
    getPath(payload, "cascadeModelConfigData.clientModelConfigs");
  if (!Array.isArray(configs)) {
    return [];
  }
  const seen = new Set<string>();
  const buckets: AntigravityQuotaBucket[] = [];
  for (let i = 0; i < configs.length; i += 1) {
    const item = configs[i];
    if (!isRecord(item) || !isRecord(item.quotaInfo)) {
      continue;
    }
    const label = firstString(item, ["label", "modelName"]) || `Model ${i + 1}`;
    const id = deriveBucketId(label, undefined, firstString(item, ["modelName"]), i);
    if (seen.has(id)) {
      continue;
    }
    const { remainingPercent, usedPercent } = parseBucketPercents(item.quotaInfo);
    const resetTime = parseBucketResetTime(item.quotaInfo);
    if (usedPercent === undefined && !resetTime) {
      continue;
    }
    seen.add(id);
    buckets.push({
      id,
      groupName: label,
      label,
      remainingPercent,
      usedPercent,
      resetTime,
      description: firstString(item.quotaInfo, ["description"]),
    });
  }
  return buckets;
}

function earliestResetBucket(buckets: AntigravityQuotaBucket[]): AntigravityQuotaBucket | undefined {
  let earliest: AntigravityQuotaBucket | undefined;
  for (const bucket of buckets) {
    if (!bucket.resetTime) {
      continue;
    }
    if (!earliest?.resetTime || bucket.resetTime.getTime() < earliest.resetTime.getTime()) {
      earliest = bucket;
    }
  }
  return earliest;
}

/**
 * 解析 Antigravity 用量响应（支持 `agy usage --json`、`RetrieveUserQuotaSummary` 与 `GetUserStatus`）。
 * 任何关键字段缺失时绝不编造数字。
 */
export function parseAntigravityUsage(payload: unknown): AntigravityUsage {
  const status = isRecord(payload) ? firstString(payload, ["status"]) : undefined;
  const groups = extractGroups(payload);
  const buckets = groups.length > 0 ? parseGroupsPayload(groups) : parseCascadeModelConfigs(payload);
  const earliest = earliestResetBucket(buckets);
  return {
    status,
    buckets,
    nextReset: earliest?.resetTime,
  };
}

export function hasAntigravityUsage(usage: AntigravityUsage): boolean {
  return (
    usage.buckets.some((bucket) => bucket.usedPercent !== undefined) ||
    usage.nextReset !== undefined
  );
}

function bucketNote(bucket: AntigravityQuotaBucket): string | undefined {
  const parts: string[] = [];
  if (bucket.remainingPercent !== undefined) {
    parts.push(`剩余 ${formatPercent(bucket.remainingPercent)}`);
  }
  if (bucket.resetTime) {
    parts.push(`重置 ${formatShanghaiDateTime(bucket.resetTime)}`);
  }
  return parts.length > 0 ? parts.join("，") : undefined;
}

function windowDurationMs(window?: string): number {
  const normalized = (window || "").toLowerCase();
  if (normalized === "5h" || normalized.includes("5h") || normalized.includes("five")) {
    return 5 * 60 * 60 * 1000;
  }
  return 7 * 24 * 60 * 60 * 1000;
}

function buildAntigravityPeriod(buckets: AntigravityQuotaBucket[]): BillingPeriod | undefined {
  const earliest = earliestResetBucket(buckets);
  if (!earliest?.resetTime) {
    return undefined;
  }
  const end = earliest.resetTime;
  const start = new Date(end.getTime() - windowDurationMs(earliest.window));
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    timeZone: SHANGHAI_TIMEZONE,
    kind: "quota-window",
    label: `重置 ${formatShanghaiDateTime(end)}`,
  };
}

export function buildAntigravityMetrics(usage: AntigravityUsage): UsageMetric[] {
  const metrics: UsageMetric[] = [];
  for (const bucket of usage.buckets) {
    if (bucket.usedPercent !== undefined) {
      metrics.push({
        id: bucket.id,
        label: bucket.label,
        kind: "progress",
        percent: bucket.usedPercent,
        note: bucketNote(bucket),
      });
    }
  }
  if (usage.nextReset) {
    metrics.push({
      id: "reset",
      label: "下次重置",
      kind: "datetime",
      text: formatShanghaiDateTime(usage.nextReset),
    });
  }
  return metrics;
}

export function buildAntigravityCard(
  usage: AntigravityUsage,
  extras: { diagnostics?: DiagnosticField[]; now?: Date; message?: string } = {},
): ProviderCard {
  const period = buildAntigravityPeriod(usage.buckets);
  const metrics = buildAntigravityMetrics(usage);
  const hasProgress = metrics.some((metric) => metric.kind === "progress");
  const message =
    extras.message ?? (hasProgress ? undefined : ANTIGRAVITY_MISSING_USAGE_MESSAGE);

  return withUpdatedAt(
    makeCard("antigravity", {
      status: hasProgress ? "ok" : "degraded",
      period,
      metrics,
      message,
      diagnostics: extras.diagnostics,
    }),
    extras.now,
  );
}
