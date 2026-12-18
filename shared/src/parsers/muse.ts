import { makeCard, unavailableCard, withUpdatedAt } from "../cards.js";
import { formatShanghaiDateTime, parseTimestamp } from "../periods.js";
import {
  SHANGHAI_TIMEZONE,
  type DiagnosticField,
  type ProviderCard,
  type UsageMetric,
} from "../types.js";

export const MUSE_ORIGIN = "https://muse.ai";
export const MUSE_URL = `${MUSE_ORIGIN}/`;
export const MUSE_SUBSCRIPTION_ACTION_NAME = "fetchSubscriptionAction";
export const DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID = "40b8543b16fd341fb0eabb78dda06647b09e0e8472";
export const MUSE_SUBSCRIPTION_ACTION_BODY = '[{"includeAgreement":true}]';
export const MUSE_GUIDANCE =
  "请先在当前浏览器打开 muse.ai（设置 → 通用 → 使用情况）登录并确认账号地区可用后刷新。";

const WEEKLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const HEX_ACTION_ID_RE = /^[0-9a-f]{40,42}$/i;

export interface MuseSubscriptionUsage {
  tierName?: string;
  usageRowLabel?: string;
  state?: string;
  percentUsed?: number;
  resetsAt?: Date;
  quotaStatus?: string;
  statusSubtitle?: string;
  topupBalance?: number;
  topupTotal?: number;
  topupPercentUsed?: number;
  topupRowLabel?: string;
  topupRowValueLabel?: string;
}

export type MuseParseResult =
  | { kind: "ok"; usage: MuseSubscriptionUsage }
  | { kind: "unauthenticated"; reason?: string }
  | { kind: "unavailable"; reason?: string }
  | { kind: "invalid"; reason?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function clampPercent(value: number): number {
  const clamped = Math.min(100, Math.max(0, value));
  return Math.round(clamped * 100) / 100;
}

function parseJsonSafe(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * 从 muse.ai HTML 中提取 Next.js 客户端 JS chunk URL，供动态发现最新 Server Action ID。
 */
export function extractMuseChunkUrls(html: string, origin: string = MUSE_ORIGIN): string[] {
  if (!html) {
    return [];
  }
  const normalizedOrigin = origin.replace(/\/+$/, "");
  const seen = new Set<string>();
  const urls: string[] = [];
  const pattern = /(?:https?:\/\/[^"'\s<>]+)?(\/_next\/static\/chunks\/[^"'\s<>?]+\.js)/g;

  for (const match of html.matchAll(pattern)) {
    const raw = match[0];
    const path = match[1];
    if (!path) {
      continue;
    }
    const url = raw.startsWith("http") ? raw : `${normalizedOrigin}${path}`;
    if (!seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }

  // 优先扫描更可能包含业务 Server Action 的 app/page/layout chunk
  urls.sort((a, b) => {
    const score = (u: string) =>
      /\/app\/|page-|layout-|settings|subscription/i.test(u)
        ? 0
        : /framework|polyfills|webpack/i.test(u)
          ? 2
          : 1;
    return score(a) - score(b);
  });

  return urls;
}

/**
 * 从 Next.js 客户端 chunk 源码中提取 fetchSubscriptionAction 对应的 Server Action ID。
 */
export function extractMuseSubscriptionActionId(scriptText: string): string | null {
  if (!scriptText || !scriptText.includes(MUSE_SUBSCRIPTION_ACTION_NAME)) {
    return null;
  }

  const patterns = [
    // createServerReference("40b8...", callServer, undefined, findSourceMapURL, "fetchSubscriptionAction")
    /["']([0-9a-f]{40,42})["'][^;\n]{0,160}["']fetchSubscriptionAction["']/i,
    // {"fetchSubscriptionAction":"40b8..."} 或 fetchSubscriptionAction:"40b8..."
    /fetchSubscriptionAction["']?\s*[:=,]\s*["']([0-9a-f]{40,42})["']/i,
    // 反向相邻出现
    /["']([0-9a-f]{40,42})["']\s*[:,]\s*["']fetchSubscriptionAction["']/i,
  ];

  for (const re of patterns) {
    const match = scriptText.match(re);
    const candidate = match?.[1];
    if (candidate && HEX_ACTION_ID_RE.test(candidate)) {
      return candidate.toLowerCase();
    }
  }

  return null;
}

function isAuthErrorText(text: string): boolean {
  return /unauth|not\s+logged\s+in|sign\s*in|login|session\s+expired|forbidden|未登录|请先登录/i.test(
    text,
  );
}

function isRegionOrWaitlistText(text: string): boolean {
  return /waitlist|not\s+available\s+in\s+your\s+(?:region|country)|region[_\s-]?(?:restricted|blocked|unavailable)|候补|地区不可用|地区限制/i.test(
    text,
  );
}

function extractFlightPayloads(body: string): unknown[] {
  const trimmed = body.trim();
  if (!trimmed) {
    return [];
  }

  const payloads: unknown[] = [];

  // 兼容直接返回 JSON 的情况
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const direct = parseJsonSafe(trimmed);
    if (direct !== undefined) {
      payloads.push(direct);
      return payloads;
    }
  }

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const flightMatch = line.match(/^[0-9a-fA-F]+:(.*)$/);
    if (!flightMatch) {
      continue;
    }
    const rest = (flightMatch[1] ?? "").trim();
    if (!rest) {
      continue;
    }
    // React Flight 错误帧形如 1:E{"digest":"...","message":"..."}
    const jsonPart = rest.startsWith("E{") ? rest.slice(1) : rest;
    if (jsonPart.startsWith("{") || jsonPart.startsWith("[")) {
      const parsed = parseJsonSafe(jsonPart);
      if (parsed !== undefined) {
        payloads.push(parsed);
      }
    }
  }

  return payloads;
}

function findSubscriptionEnvelope(payloads: unknown[]): Record<string, unknown> | undefined {
  for (const item of payloads) {
    if (!isRecord(item)) {
      continue;
    }
    if ("subscription" in item) {
      return item;
    }
    if (isRecord(item.data) && "subscription" in item.data) {
      return item.data;
    }
  }
  return undefined;
}

function findErrorPayload(payloads: unknown[]): string | undefined {
  for (const item of payloads) {
    if (!isRecord(item)) {
      continue;
    }
    if (item.success === false) {
      return (
        asNonEmptyString(item.error) ||
        asNonEmptyString(item.message) ||
        asNonEmptyString(item.code) ||
        "action_failed"
      );
    }
    if (typeof item.digest === "string" || typeof item.message === "string") {
      const msg = asNonEmptyString(item.message) || asNonEmptyString(item.digest);
      if (msg && !("a" in item && "b" in item)) {
        return msg;
      }
    }
  }
  return undefined;
}

function parseSubscriptionObject(subscription: Record<string, unknown>): MuseSubscriptionUsage {
  const tier = isRecord(subscription.tier) ? subscription.tier : undefined;
  const usage = isRecord(subscription.usage) ? subscription.usage : undefined;

  const tierName = asNonEmptyString(tier?.name);
  const usageRowLabel = asNonEmptyString(subscription.usageRowLabel);
  const state = asNonEmptyString(usage?.state);
  const rawPercent = asFiniteNumber(usage?.percentUsed);
  const percentUsed = rawPercent !== undefined ? clampPercent(rawPercent) : undefined;
  const parsedResetsAt = parseTimestamp(usage?.resetsAt) ?? undefined;
  // 过滤 <= 0 的时间戳，避免产出 1970 年重置时间并污染重置提醒。
  const resetsAt = parsedResetsAt && parsedResetsAt.getTime() > 0 ? parsedResetsAt : undefined;
  const quotaStatus = asNonEmptyString(usage?.quotaStatus);
  const statusSubtitle = asNonEmptyString(subscription.statusSubtitle);

  const topupBalance = asFiniteNumber(subscription.topupBalance);
  const topupTotal = asFiniteNumber(subscription.topupTotal);
  const topupRowLabel = asNonEmptyString(subscription.topupRowLabel);
  const topupRowValueLabel = asNonEmptyString(subscription.topupRowValueLabel);

  let topupPercentUsed: number | undefined;
  if (topupTotal !== undefined && topupTotal > 0 && topupBalance !== undefined) {
    topupPercentUsed = clampPercent(((topupTotal - topupBalance) / topupTotal) * 100);
  }

  return {
    tierName,
    usageRowLabel,
    state,
    percentUsed,
    resetsAt,
    quotaStatus,
    statusSubtitle,
    topupBalance,
    topupTotal,
    topupPercentUsed,
    topupRowLabel,
    topupRowValueLabel,
  };
}

/**
 * 解析 muse.ai fetchSubscriptionAction 的 React Flight (text/x-component) 或 JSON 响应。
 */
export function parseMuseSubscriptionResponse(body: string): MuseParseResult {
  const trimmed = body.trim();
  if (!trimmed) {
    return { kind: "invalid", reason: "empty_response" };
  }
  if (trimmed.startsWith("<!") || trimmed.startsWith("<html") || trimmed.startsWith("<HTML")) {
    return isRegionOrWaitlistText(trimmed)
      ? { kind: "unavailable", reason: "region_or_waitlist" }
      : { kind: "unauthenticated", reason: "html_response" };
  }

  const payloads = extractFlightPayloads(trimmed);
  if (payloads.length === 0) {
    return { kind: "invalid", reason: "no_flight_payload" };
  }

  const envelope = findSubscriptionEnvelope(payloads);
  if (envelope) {
    if (envelope.success === false) {
      const reason =
        asNonEmptyString(envelope.error) ||
        asNonEmptyString(envelope.message) ||
        "subscription_failed";
      if (isAuthErrorText(reason)) {
        return { kind: "unauthenticated", reason };
      }
      return { kind: "unavailable", reason };
    }

    if (envelope.subscription === null || envelope.subscription === undefined) {
      return { kind: "unauthenticated", reason: "null_subscription" };
    }

    if (!isRecord(envelope.subscription)) {
      return { kind: "invalid", reason: "invalid_subscription_shape" };
    }

    const parsed = parseSubscriptionObject(envelope.subscription);
    if (
      parsed.percentUsed === undefined &&
      parsed.topupPercentUsed === undefined &&
      !parsed.topupRowValueLabel
    ) {
      return { kind: "unavailable", reason: "no_usage_metrics" };
    }
    return { kind: "ok", usage: parsed };
  }

  const errorMessage = findErrorPayload(payloads);
  if (errorMessage) {
    if (isAuthErrorText(errorMessage)) {
      return { kind: "unauthenticated", reason: errorMessage };
    }
    if (isRegionOrWaitlistText(errorMessage)) {
      return { kind: "unavailable", reason: errorMessage };
    }
    return { kind: "invalid", reason: errorMessage };
  }

  return { kind: "invalid", reason: "missing_subscription" };
}

export function buildMuseCard(
  usage: MuseSubscriptionUsage,
  options: { diagnostics?: DiagnosticField[]; now?: Date } = {},
): ProviderCard {
  const now = options.now ?? new Date();
  const metrics: UsageMetric[] = [];
  const resetsAt = usage.resetsAt && usage.resetsAt.getTime() > 0 ? usage.resetsAt : undefined;

  if (usage.percentUsed !== undefined) {
    const note = resetsAt ? `重置 ${formatShanghaiDateTime(resetsAt)}` : usage.statusSubtitle;
    metrics.push({
      id: "weekly-quota",
      label: "本周额度",
      kind: "progress",
      percent: usage.percentUsed,
      ...(note ? { note } : {}),
    });
  }

  if (usage.topupPercentUsed !== undefined) {
    metrics.push({
      id: "topup-quota",
      label: usage.topupRowLabel || "额外的使用额度",
      kind: "progress",
      percent: usage.topupPercentUsed,
      ...(usage.topupRowValueLabel
        ? { text: usage.topupRowValueLabel, note: usage.topupRowValueLabel }
        : {}),
    });
  } else if (usage.topupRowValueLabel) {
    metrics.push({
      id: "topup-quota",
      label: usage.topupRowLabel || "额外的使用额度",
      kind: "text",
      text: usage.topupRowValueLabel,
    });
  }

  // 对齐 NotebookLM：没有任何进度指标（例如只有文本类额外额度）时不标记为 ok。
  const hasProgress = metrics.some((metric) => metric.kind === "progress");
  if (!hasProgress) {
    const card = withUpdatedAt(
      unavailableCard("muse", `当前 Muse 账号暂无法读取用量。${MUSE_GUIDANCE}`, {
        unofficial: true,
      }),
      now,
    );
    return options.diagnostics ? { ...card, diagnostics: options.diagnostics } : card;
  }

  if (resetsAt) {
    metrics.push({
      id: "reset",
      label: "下次重置",
      kind: "datetime",
      text: formatShanghaiDateTime(resetsAt),
    });
  }

  const period =
    usage.percentUsed !== undefined && resetsAt
      ? {
          start: new Date(resetsAt.getTime() - WEEKLY_WINDOW_MS).toISOString(),
          end: resetsAt.toISOString(),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "weekly-quota" as const,
          label: `重置 ${formatShanghaiDateTime(resetsAt)}`,
        }
      : undefined;

  return makeCard("muse", {
    title: usage.tierName || "Muse",
    status: "ok",
    unofficial: true,
    period,
    metrics,
    updatedAt: now.toISOString(),
    diagnostics: options.diagnostics,
  });
}
