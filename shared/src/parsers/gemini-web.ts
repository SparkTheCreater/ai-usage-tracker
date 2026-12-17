import { makeCard, withUpdatedAt } from "../cards.js";
import { asString, isRecord } from "../parse-utils.js";
import { formatShanghaiDateTime, parseTimestamp, periodFromStartEnd } from "../periods.js";
import type { DiagnosticField, ProviderCard, UsageMetric } from "../types.js";

export const GEMINI_WEB_ORIGIN = "https://gemini.google.com";
export const GEMINI_WEB_USAGE_URL = `${GEMINI_WEB_ORIGIN}/usage`;
export const GEMINI_WEB_GRAPHQL_PATH = "/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery";
export const GEMINI_WEB_QUERY_SIGNATURE = "2/5lDNmBrHIZkSoin7wYb4bP/STTnKMgWgTsrorauoKeg=";
export const GEMINI_WEB_QUERY_VARIABLES = JSON.stringify({
  g1Request: { entrypoints: ["GEMINI_USAGE_SETTINGS_UPGRADE_BANNER"] },
  workspaceRequest: { recommendationsForSurfaceRequests: [] },
  includeUsageLimits: true,
});

export const GEMINI_WEB_FIVE_HOUR_LABEL = "5小时额度";
export const GEMINI_WEB_WEEKLY_LABEL = "本周额度";
export const GEMINI_WEB_GUIDANCE =
  "暂时无法获取 Gemini Web 用量。请先在浏览器中打开并登录 gemini.google.com/usage 后刷新。";

const FIVE_HOUR_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const PERMISSION_DENIED_CODES = new Set([7, 16]);
const NESTED_USAGE_PATH = '["viewer","if_can_see_usage_limits","rpcs","getUsageInfo"]';
const LEGACY_USAGE_PATH = '["viewer","rpcs","getUsageInfo"]';

export interface GeminiWebQuotaWindow {
  usedPercent: number;
  resetsAt?: Date;
  remainingCredits?: string;
}

export interface GeminiWebUsage {
  fiveHour?: GeminiWebQuotaWindow;
  weekly?: GeminiWebQuotaWindow;
  subscriptionTier?: string;
}

export type GeminiWebParseResult =
  | { kind: "ok"; usage: GeminiWebUsage }
  | { kind: "no-windows"; usage: GeminiWebUsage }
  | { kind: "permission-denied" }
  | { kind: "unauthenticated" }
  | { kind: "invalid" };

export function normalizeGeminiAccountIndex(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") {
    return "";
  }
  const trimmed = String(value).trim();
  return /^\d$/.test(trimmed) ? trimmed : "";
}

export function geminiWebAccountPrefixes(accountIndex?: string): string[] {
  const normalized = normalizeGeminiAccountIndex(accountIndex);
  return normalized ? [`/u/${normalized}`] : ["", "/u/1", "/u/2", "/u/3"];
}

export function geminiWebUsageQueryUrl(prefix = ""): string {
  return (
    `${GEMINI_WEB_ORIGIN}${prefix}${GEMINI_WEB_GRAPHQL_PATH}` +
    `?query_signature=${encodeURIComponent(GEMINI_WEB_QUERY_SIGNATURE)}` +
    `&variables=${encodeURIComponent(GEMINI_WEB_QUERY_VARIABLES)}`
  );
}

export function stripGoogleXssiPrefix(text: string): string {
  return text.trim().replace(/^\)\]\}'\s*/, "");
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function errorStatusCode(error: Record<string, unknown>): unknown {
  return asRecord(asRecord(error.extensions).status).code;
}

function entryErrors(entry: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(entry.errors) ? entry.errors.map(asRecord) : [];
}

function locateUsageInfo(
  viewer: unknown,
): { location: "nested" | "legacy"; value: unknown } | undefined {
  const fields = asRecord(viewer);
  if (isRecord(fields.if_can_see_usage_limits)) {
    const nested = asRecord(fields.if_can_see_usage_limits.rpcs).getUsageInfo;
    if (nested !== undefined) {
      return { location: "nested", value: nested };
    }
  }
  const legacy = asRecord(fields.rpcs).getUsageInfo;
  return legacy === undefined ? undefined : { location: "legacy", value: legacy };
}

function pathEquals(path: unknown, expected: readonly string[]): boolean {
  return (
    Array.isArray(path) &&
    path.length === expected.length &&
    expected.every((segment, index) => path[index] === segment)
  );
}

function extractViewerFragment(
  entry: Record<string, unknown>,
): { found: true; viewer: unknown } | { found: false } {
  if (isRecord(entry.data) && Object.hasOwn(entry.data, "viewer")) {
    return { found: true, viewer: entry.data.viewer };
  }
  if (!Object.hasOwn(entry, "data")) {
    return { found: false };
  }
  if (pathEquals(entry.path, ["viewer"])) {
    return { found: true, viewer: entry.data };
  }
  if (pathEquals(entry.path, ["viewer", "if_can_see_usage_limits"])) {
    return { found: true, viewer: { if_can_see_usage_limits: entry.data } };
  }
  return { found: false };
}

function hasDisabledUsageLimitsGate(viewer: unknown): boolean {
  const status = asRecord(asRecord(viewer).status);
  const gates = asRecord(status.featureGates);
  return gates.canSeeUsageLimits === false;
}

function isDeniedNullContainer(entry: Record<string, unknown>, viewerValue: unknown): boolean {
  const viewer = asRecord(viewerValue);
  if (!Object.hasOwn(viewer, "if_can_see_usage_limits") || viewer.if_can_see_usage_limits !== null) {
    return false;
  }
  const denied = entryErrors(entry).filter(
    (error) =>
      Array.isArray(error.path) &&
      error.path[0] === "viewer" &&
      error.path[1] === "if_can_see_usage_limits",
  );
  return (
    denied.length > 0 &&
    denied.every((error) => PERMISSION_DENIED_CODES.has(Number(errorStatusCode(error))))
  );
}

function isUsagePermissionDenied(
  entry: Record<string, unknown>,
  location: "nested" | "legacy",
): boolean {
  const expectedPath = location === "nested" ? NESTED_USAGE_PATH : LEGACY_USAGE_PATH;
  const matching = entryErrors(entry).filter(
    (error) => JSON.stringify(error.path) === expectedPath,
  );
  return (
    matching.length > 0 &&
    matching.every((error) => PERMISSION_DENIED_CODES.has(Number(errorStatusCode(error))))
  );
}

function parsePoolWindow(
  pools: Record<string, unknown>[],
  poolType: string,
): GeminiWebQuotaWindow | undefined {
  const pool = pools.find((item) => item.poolType === poolType);
  if (!pool) {
    return undefined;
  }
  const rawPercent = pool.percentageUsed;
  if (typeof rawPercent !== "number" || !Number.isFinite(rawPercent) || rawPercent < 0) {
    return undefined;
  }
  const rawReset = asRecord(pool.gxu).windowRefreshesAt;
  const resetsAt =
    typeof rawReset === "string" && /^\d{4}-\d{2}-\d{2}T/.test(rawReset)
      ? parseTimestamp(rawReset) || undefined
      : undefined;
  return {
    usedPercent: Math.min(100, rawPercent * 100),
    resetsAt,
    remainingCredits: asString(pool.remainingCredits),
  };
}

function parseRawPayload(payload: unknown): unknown {
  if (typeof payload !== "string") {
    return payload;
  }
  const cleaned = stripGoogleXssiPrefix(payload);
  if (!cleaned) {
    return undefined;
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    return undefined;
  }
}

/**
 * 解析 gemini.google.com/usage 的 GraphQL UsagePageQuery 响应。
 * 兼容旧版 viewer.rpcs.getUsageInfo、新版 viewer.if_can_see_usage_limits.rpcs.getUsageInfo 及 @defer 分片。
 */
export function parseGeminiWebUsageResponse(payload: unknown): GeminiWebParseResult {
  const parsed = parseRawPayload(payload);
  if (!Array.isArray(parsed)) {
    return { kind: "invalid" };
  }
  const viewerEntries: Array<{ entry: Record<string, unknown>; viewer: unknown }> = [];
  for (const item of parsed) {
    const entry = asRecord(item);
    const extracted = extractViewerFragment(entry);
    if (extracted.found) {
      viewerEntries.push({ entry, viewer: extracted.viewer });
    }
  }
  if (viewerEntries.length === 0) {
    return { kind: "invalid" };
  }

  const selected =
    viewerEntries.find((item) => locateUsageInfo(item.viewer) !== undefined) ||
    viewerEntries.find((item) => isDeniedNullContainer(item.entry, item.viewer)) ||
    viewerEntries[0]!;

  const { entry, viewer } = selected;
  if (viewer === null) {
    return { kind: "unauthenticated" };
  }

  const usageLocation = locateUsageInfo(viewer);
  if (!usageLocation) {
    if (isDeniedNullContainer(entry, viewer)) {
      return { kind: "permission-denied" };
    }
    if (viewerEntries.some((item) => hasDisabledUsageLimitsGate(item.viewer))) {
      return { kind: "no-windows", usage: {} };
    }
    return { kind: "invalid" };
  }
  if (usageLocation.value === null) {
    return isUsagePermissionDenied(entry, usageLocation.location)
      ? { kind: "permission-denied" }
      : { kind: "invalid" };
  }

  const usageRecord = asRecord(usageLocation.value);
  if (!Array.isArray(usageRecord.pools)) {
    return { kind: "invalid" };
  }

  const pools = usageRecord.pools.map(asRecord);
  const usage: GeminiWebUsage = {
    fiveHour: parsePoolWindow(pools, "GXU_FIVE_HOURLY"),
    weekly: parsePoolWindow(pools, "GXU_WEEKLY"),
    subscriptionTier: asString(usageRecord.subscriptionTier),
  };
  return hasGeminiWebUsage(usage) ? { kind: "ok", usage } : { kind: "no-windows", usage };
}

export function hasGeminiWebUsage(usage: GeminiWebUsage): boolean {
  return usage.fiveHour !== undefined || usage.weekly !== undefined;
}

export function formatGeminiPlanName(raw?: string): string {
  if (!raw) {
    return "Gemini Web";
  }
  const normalized = raw.trim().toUpperCase();
  const map: Record<string, string> = {
    TIER1: "Gemini Pro",
    PRO: "Gemini Pro",
    AI_PRO: "Gemini Pro",
    GOOGLE_AI_PRO: "Gemini Pro",
    TIER2: "Gemini Ultra",
    ULTRA: "Gemini Ultra",
    AI_ULTRA: "Gemini Ultra",
    GOOGLE_AI_ULTRA: "Gemini Ultra",
  };
  return map[normalized] || "Gemini Web";
}

export function buildGeminiWebMetrics(usage: GeminiWebUsage): UsageMetric[] {
  const metrics: UsageMetric[] = [];
  if (usage.fiveHour) {
    metrics.push({
      id: "five-hour-quota",
      label: GEMINI_WEB_FIVE_HOUR_LABEL,
      kind: "progress",
      percent: usage.fiveHour.usedPercent,
      note: usage.fiveHour.resetsAt
        ? `重置 ${formatShanghaiDateTime(usage.fiveHour.resetsAt)}`
        : undefined,
    });
  }
  if (usage.weekly) {
    metrics.push({
      id: "weekly-quota",
      label: GEMINI_WEB_WEEKLY_LABEL,
      kind: "progress",
      percent: usage.weekly.usedPercent,
      note: usage.weekly.resetsAt
        ? `重置 ${formatShanghaiDateTime(usage.weekly.resetsAt)}`
        : undefined,
    });
  }
  const primaryReset = usage.fiveHour?.resetsAt || usage.weekly?.resetsAt;
  if (primaryReset) {
    metrics.push({
      id: "reset",
      label: "下次重置",
      kind: "datetime",
      text: formatShanghaiDateTime(primaryReset),
    });
  }
  return metrics;
}

export function buildGeminiWebCard(
  usage: GeminiWebUsage,
  extras: { diagnostics?: DiagnosticField[]; now?: Date; message?: string } = {},
): ProviderCard {
  const period = usage.fiveHour?.resetsAt
    ? periodFromStartEnd(
        new Date(usage.fiveHour.resetsAt.getTime() - FIVE_HOUR_MS),
        usage.fiveHour.resetsAt,
        "quota-window",
        `重置 ${formatShanghaiDateTime(usage.fiveHour.resetsAt)}`,
      )
    : usage.weekly?.resetsAt
      ? periodFromStartEnd(
          new Date(usage.weekly.resetsAt.getTime() - SEVEN_DAYS_MS),
          usage.weekly.resetsAt,
          "weekly-quota",
          `重置 ${formatShanghaiDateTime(usage.weekly.resetsAt)}`,
        )
      : undefined;

  return withUpdatedAt(
    makeCard("gemini-web", {
      status: hasGeminiWebUsage(usage) ? "ok" : "unavailable",
      title: formatGeminiPlanName(usage.subscriptionTier),
      unofficial: true,
      period,
      metrics: buildGeminiWebMetrics(usage),
      message: extras.message,
      diagnostics: extras.diagnostics,
    }),
    extras.now,
  );
}
