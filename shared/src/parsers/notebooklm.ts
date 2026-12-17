import { makeCard, unavailableCard, withUpdatedAt } from "../cards.js";
import { formatShanghaiDateTime, parseTimestamp } from "../periods.js";
import {
  SHANGHAI_TIMEZONE,
  type BillingPeriod,
  type DiagnosticField,
  type ProviderCard,
  type UsageMetric,
} from "../types.js";

export const NOTEBOOKLM_HOSTS = ["notebook.google.com", "notebooklm.google.com"] as const;
export const NOTEBOOKLM_ORIGINS = [
  "https://notebook.google.com",
  "https://notebooklm.google.com",
] as const;
export const NOTEBOOKLM_BATCH_EXECUTE_PATH = "/_/LabsTailwindUi/data/batchexecute";

export const NOTEBOOKLM_RPC_IDS = {
  GET_ACCOUNT: "SatQRc",
  LIST_QUOTA_SUMMARY: "EylDcb",
  GET_USER_SETTINGS: "ZwVcOc",
  LIST_NOTEBOOKS: "wXbhsf",
} as const;

export const NOTEBOOKLM_GET_USER_SETTINGS_PARAMS = [
  null,
  [1, null, null, null, null, null, null, null, null, null, [1]],
] as const;

export const NOTEBOOKLM_LIST_NOTEBOOKS_PARAMS = [null, 1, null, [2]] as const;
export const NOTEBOOKLM_LIST_QUOTA_SUMMARY_PARAMS = [null] as const;

export const NOTEBOOKLM_ROLLING_LABEL = "5小时额度";
export const NOTEBOOKLM_WEEKLY_LABEL = "本周额度";
export const NOTEBOOKLM_NOTEBOOKS_LABEL = "笔记本数";
export const NOTEBOOKLM_GUIDANCE =
  "暂时无法获取 NotebookLM 用量。请先在浏览器中登录 notebooklm.google.com（或 notebook.google.com）查看。";

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface NotebookLMPageTokens {
  csrfToken: string;
  buildLabel?: string;
  sessionId?: string;
}

export interface BatchExecuteParseResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

export type NotebookLMWindowKind = "five-hour" | "weekly" | "unknown";

export interface NotebookLMQuotaWindow {
  code: number;
  kind: NotebookLMWindowKind;
  usedPercent: number;
  remainingPercent: number;
  resetAt?: Date;
}

export interface NotebookLMAccountLimits {
  notebookLimit?: number;
  sourceLimit?: number;
  tierCode?: number;
  tierName?: string;
}

export interface NotebookLMUsage {
  status?: number;
  fiveHour?: NotebookLMQuotaWindow;
  weekly?: NotebookLMQuotaWindow;
  computeMeteringEnabled?: boolean;
  notebookCount?: number;
  notebookLimit?: number;
  sourceLimit?: number;
  tierName?: string;
}

export function isNotebookLMHost(urlOrHost: string): boolean {
  const trimmed = urlOrHost.trim().toLowerCase();
  if (!trimmed) {
    return false;
  }
  if ((NOTEBOOKLM_HOSTS as readonly string[]).includes(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return (NOTEBOOKLM_HOSTS as readonly string[]).includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function extractWizToken(html: string, key: string): string | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`"${escapedKey}"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`);
  const match = html.match(pattern);
  if (!match?.[1]) {
    return undefined;
  }
  try {
    const value = JSON.parse(match[1]) as unknown;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** 从 NotebookLM 首页 HTML 的 WIZ_global_data 中提取 batchexecute 所需的会话参数。 */
export function parseNotebookLMPageTokens(html: string): NotebookLMPageTokens | undefined {
  if (!html) {
    return undefined;
  }
  const csrfToken = extractWizToken(html, "SNlM0e");
  if (!csrfToken) {
    return undefined;
  }
  return {
    csrfToken,
    buildLabel: extractWizToken(html, "cfb2h"),
    sessionId: extractWizToken(html, "FdrFJe"),
  };
}

export function buildNotebookLMBatchExecuteUrl(
  origin: string,
  rpcId: string,
  tokens: NotebookLMPageTokens,
  reqId = 100001,
): string {
  const base = origin.replace(/\/+$/, "");
  const url = new URL(`${base}${NOTEBOOKLM_BATCH_EXECUTE_PATH}`);
  url.searchParams.set("rpcids", rpcId);
  url.searchParams.set("source-path", "/");
  if (tokens.buildLabel) {
    url.searchParams.set("bl", tokens.buildLabel);
  }
  if (tokens.sessionId) {
    url.searchParams.set("f.sid", tokens.sessionId);
  }
  url.searchParams.set("rt", "c");
  url.searchParams.set("_reqid", String(reqId));
  return url.toString();
}

export function buildNotebookLMBatchExecuteBody(
  rpcId: string,
  params: unknown,
  csrfToken: string,
): URLSearchParams {
  const envelope = [[[rpcId, JSON.stringify(params), null, "generic"]]];
  return new URLSearchParams({
    "f.req": JSON.stringify(envelope),
    at: csrfToken,
  });
}

function stripXssiPrefix(rawText: string): string {
  return rawText.replace(/^\)\]\}'\s*/, "").trim();
}

function collectJsonChunks(cleaned: string): unknown[] {
  if (!cleaned) {
    return [];
  }
  const chunks: unknown[] = [];
  const lines = cleaned.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^\d+$/.test(line)) {
      continue;
    }
    try {
      chunks.push(JSON.parse(line));
    } catch {
      // 忽略无法独立解析的非 JSON 行
    }
  }
  if (chunks.length === 0) {
    try {
      chunks.push(JSON.parse(cleaned));
    } catch {
      return [];
    }
  }
  return chunks;
}

function extractFrameStatusError(frame: unknown[]): string | undefined {
  const status = frame[5];
  if (Array.isArray(status) && typeof status[0] === "number" && status[0] !== 0) {
    return `RPC error ${status[0]}`;
  }
  return undefined;
}

function parseMatchedFrame(
  frame: unknown[],
  rpcId: string,
  state: { matched: boolean; data?: unknown; error?: string },
): void {
  const kind = frame[0];
  const frameRpcId = frame[1];
  if (frameRpcId !== rpcId) {
    return;
  }
  if (kind === "er") {
    state.error = typeof frame[2] === "string" ? frame[2] : "RPC error";
    return;
  }
  if (kind !== "wrb.fr") {
    return;
  }
  const payload = frame[2];
  if (typeof payload === "string") {
    try {
      state.data = JSON.parse(payload);
      state.matched = true;
      state.error = undefined;
    } catch {
      state.error = "无法解析 RPC 载荷";
    }
    return;
  }
  if (payload !== null && payload !== undefined) {
    state.data = payload;
    state.matched = true;
    state.error = undefined;
    return;
  }
  const statusError = extractFrameStatusError(frame);
  if (statusError) {
    state.error = statusError;
  }
}

/** 解析 Google batchexecute 响应（兼容 rt=c 分块格式与单块 JSON 格式）。 */
export function parseBatchExecutePayload(rawText: string, rpcId: string): BatchExecuteParseResult {
  const chunks = collectJsonChunks(stripXssiPrefix(rawText));
  if (chunks.length === 0) {
    return { ok: false, error: "响应不是合法的 batchexecute 数据" };
  }

  const state: { matched: boolean; data?: unknown; error?: string } = { matched: false };
  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) {
      continue;
    }
    const frames = Array.isArray(chunk[0]) ? chunk : [chunk];
    for (const frame of frames) {
      if (Array.isArray(frame)) {
        parseMatchedFrame(frame, rpcId, state);
      }
    }
  }

  if (state.matched) {
    return { ok: true, data: state.data };
  }
  return { ok: false, error: state.error || `未找到 ${rpcId} 响应帧` };
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

function positiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  return undefined;
}

function clampPercent(value: number): number {
  const clamped = Math.max(0, Math.min(value, 100));
  return Math.round(clamped * 100) / 100;
}

function parseProtoTimestamp(value: unknown): Date | undefined {
  if (Array.isArray(value)) {
    const seconds = finiteNumber(value[0]);
    if (seconds === undefined || seconds <= 0) {
      return undefined;
    }
    const nanos = finiteNumber(value[1]) ?? 0;
    const ms = seconds * 1000 + Math.floor(nanos / 1_000_000);
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  return parseTimestamp(value) || undefined;
}

function windowKindFromCode(code: number): NotebookLMWindowKind {
  if (code === 1) {
    return "five-hour";
  }
  if (code === 2) {
    return "weekly";
  }
  return "unknown";
}

function resolveWindowPercents(
  usedRaw: unknown,
  remainingRaw: unknown,
): { usedPercent: number; remainingPercent: number } | undefined {
  const used = finiteNumber(usedRaw);
  const remaining = finiteNumber(remainingRaw);
  if (used !== undefined && remaining !== undefined) {
    return {
      usedPercent: clampPercent(used),
      remainingPercent: clampPercent(remaining),
    };
  }
  if (remaining !== undefined) {
    const remainingPercent = clampPercent(remaining);
    return {
      usedPercent: clampPercent(100 - remainingPercent),
      remainingPercent,
    };
  }
  if (used !== undefined) {
    const usedPercent = clampPercent(used);
    return {
      usedPercent,
      remainingPercent: clampPercent(100 - usedPercent),
    };
  }
  return undefined;
}

function parseQuotaWindowRow(row: unknown): NotebookLMQuotaWindow | undefined {
  if (!Array.isArray(row)) {
    return undefined;
  }
  const code = finiteNumber(row[4]);
  if (code === undefined) {
    return undefined;
  }
  const percents = resolveWindowPercents(row[6], row[7]);
  if (!percents) {
    return undefined;
  }
  return {
    code,
    kind: windowKindFromCode(code),
    usedPercent: percents.usedPercent,
    remainingPercent: percents.remainingPercent,
    resetAt: parseProtoTimestamp(row[5]),
  };
}

/** 解析 SatQRc (GetAccount) 中的 computeMeteringEnabled 标记（路径 [0][4][6]）。 */
export function parseNotebookLMComputeMeteringEnabled(payload: unknown): boolean | undefined {
  if (!Array.isArray(payload)) {
    return undefined;
  }
  const account = payload[0];
  if (!Array.isArray(account)) {
    return undefined;
  }
  const premiumInfo = account[4];
  if (!Array.isArray(premiumInfo)) {
    return undefined;
  }
  return typeof premiumInfo[6] === "boolean" ? premiumInfo[6] : undefined;
}

/**
 * 解析 EylDcb (ListQuotaSummary) 响应：[status, windows, outOfQuotaActions, actions]。
 * 窗口数组顺序可能不稳定，必须按 window code（1=5小时滚动窗口，2=本周窗口）识别。
 */
export function parseNotebookLMQuotaSummary(
  payload: unknown,
): Pick<NotebookLMUsage, "status" | "fiveHour" | "weekly"> {
  if (!Array.isArray(payload)) {
    return {};
  }
  const status = finiteNumber(payload[0]);
  if (status === 2 || status === 3) {
    return { status };
  }
  const rows = Array.isArray(payload[1]) ? payload[1] : [];
  let fiveHour: NotebookLMQuotaWindow | undefined;
  let weekly: NotebookLMQuotaWindow | undefined;
  for (const row of rows) {
    const parsed = parseQuotaWindowRow(row);
    if (!parsed) {
      continue;
    }
    if (parsed.kind === "five-hour" && !fiveHour) {
      fiveHour = parsed;
    } else if (parsed.kind === "weekly" && !weekly) {
      weekly = parsed;
    }
  }
  return { status, fiveHour, weekly };
}

const TIER_NAME_MAP: Record<number, string> = {
  1: "Standard",
  2: "Pro",
  3: "Ultra",
  4: "Plus",
  5: "Enterprise",
  6: "Ultra",
};

/** 解析 ZwVcOc (GetUserSettings / GetOrCreateAccount) 返回的账号容量上限与订阅层级。 */
export function parseNotebookLMAccountLimits(payload: unknown): NotebookLMAccountLimits {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
    return {};
  }
  const limits = payload[0][1];
  if (!Array.isArray(limits)) {
    return {};
  }
  const tierCode = positiveInt(limits[4]);
  return {
    notebookLimit: positiveInt(limits[1]),
    sourceLimit: positiveInt(limits[2]),
    tierCode,
    tierName: tierCode !== undefined ? TIER_NAME_MAP[tierCode] : undefined,
  };
}

/** 解析 wXbhsf (ListNotebooks) 返回的笔记本数量。 */
export function parseNotebookLMNotebookCount(payload: unknown): number | undefined {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
    return undefined;
  }
  return payload[0].length;
}

export function hasNotebookLMUsage(usage: NotebookLMUsage): boolean {
  return (
    usage.fiveHour !== undefined ||
    usage.weekly !== undefined ||
    (usage.notebookCount !== undefined &&
      usage.notebookLimit !== undefined &&
      usage.notebookLimit > 0)
  );
}

export function formatNotebookLMTitle(tierName?: string): string {
  const normalized = tierName?.trim();
  if (!normalized || normalized.toLowerCase() === "standard") {
    return "NotebookLM";
  }
  return normalized.toLowerCase().startsWith("notebooklm")
    ? normalized
    : `NotebookLM ${normalized}`;
}

function selectActiveQuotaWindow(usage: NotebookLMUsage): NotebookLMQuotaWindow | undefined {
  if (usage.weekly && usage.weekly.usedPercent >= 100 && usage.weekly.resetAt) {
    return usage.weekly;
  }
  if (usage.fiveHour?.resetAt) {
    return usage.fiveHour;
  }
  if (usage.weekly?.resetAt) {
    return usage.weekly;
  }
  return undefined;
}

function buildQuotaPeriod(window?: NotebookLMQuotaWindow): BillingPeriod | undefined {
  if (!window?.resetAt) {
    return undefined;
  }
  const isWeekly = window.kind === "weekly";
  const durationMs = isWeekly ? SEVEN_DAYS_MS : FIVE_HOURS_MS;
  return {
    start: new Date(window.resetAt.getTime() - durationMs).toISOString(),
    end: window.resetAt.toISOString(),
    timeZone: SHANGHAI_TIMEZONE,
    kind: isWeekly ? "weekly-quota" : "rolling-quota",
    label: `重置 ${formatShanghaiDateTime(window.resetAt)}`,
  };
}

export function buildNotebookLMMetrics(usage: NotebookLMUsage): UsageMetric[] {
  const metrics: UsageMetric[] = [];
  if (usage.fiveHour) {
    metrics.push({
      id: "rolling-quota",
      label: NOTEBOOKLM_ROLLING_LABEL,
      kind: "progress",
      percent: usage.fiveHour.usedPercent,
    });
  }
  if (usage.weekly) {
    metrics.push({
      id: "weekly-quota",
      label: NOTEBOOKLM_WEEKLY_LABEL,
      kind: "progress",
      percent: usage.weekly.usedPercent,
    });
  }
  if (
    metrics.length === 0 &&
    usage.notebookCount !== undefined &&
    usage.notebookLimit !== undefined &&
    usage.notebookLimit > 0
  ) {
    metrics.push({
      id: "notebooks",
      label: NOTEBOOKLM_NOTEBOOKS_LABEL,
      kind: "progress",
      percent: clampPercent((usage.notebookCount / usage.notebookLimit) * 100),
      note: `${usage.notebookCount} / ${usage.notebookLimit}`,
    });
  }
  const activeWindow = selectActiveQuotaWindow(usage);
  if (activeWindow?.resetAt) {
    metrics.push({
      id: "reset",
      label: "下次重置",
      kind: "datetime",
      text: formatShanghaiDateTime(activeWindow.resetAt),
    });
  }
  return metrics;
}

export function buildNotebookLMCard(
  usage: NotebookLMUsage,
  extras: { diagnostics?: DiagnosticField[]; now?: Date; message?: string } = {},
): ProviderCard {
  const metrics = buildNotebookLMMetrics(usage);
  const hasProgress = metrics.some((metric) => metric.kind === "progress");
  if (!hasProgress) {
    return withUpdatedAt(
      unavailableCard("notebooklm", extras.message ?? NOTEBOOKLM_GUIDANCE, {
        unofficial: true,
      }),
      extras.now,
    );
  }
  const period = buildQuotaPeriod(selectActiveQuotaWindow(usage));
  return withUpdatedAt(
    makeCard("notebooklm", {
      status: "ok",
      title: formatNotebookLMTitle(usage.tierName),
      unofficial: true,
      period,
      metrics,
      message: extras.message,
      diagnostics: extras.diagnostics,
    }),
    extras.now,
  );
}
