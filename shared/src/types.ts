/** 八家服务共用的归一化用量快照类型。 */

export const SHANGHAI_TIMEZONE = "Asia/Shanghai" as const;
export const SHANGHAI_OFFSET_SECONDS = 8 * 60 * 60;
export const SYNC_HOST = "127.0.0.1";
export const SYNC_PORT = 47891;
export const SYNC_PATH = "/api/usage";
export const SYNC_HEALTH_PATH = "/api/health";
export const SYNC_PAIRING_PATH = "/api/pairing";
export const SYNC_ANTIGRAVITY_PATH = "/api/antigravity";
export const SYNC_TOKEN_HEADER = "X-Sync-Token";
export const SNAPSHOT_VERSION = 1 as const;

export type ShanghaiTimeZone = typeof SHANGHAI_TIMEZONE;

export type ProviderId =
  | "deepseek"
  | "moonshot"
  | "cursor"
  | "grok-bot"
  | "antigravity"
  | "gemini-web"
  | "notebooklm"
  | "muse";

export const PROVIDER_TITLES: Record<ProviderId, string> = {
  deepseek: "DeepSeek",
  moonshot: "Kimi / Moonshot 开放平台",
  cursor: "Cursor 订阅",
  "grok-bot": "Grok Bot",
  antigravity: "Antigravity",
  "gemini-web": "Gemini Web",
  notebooklm: "NotebookLM",
  muse: "Muse",
};

export const PROVIDER_ORDER: ProviderId[] = [
  "deepseek",
  "moonshot",
  "cursor",
  "grok-bot",
  "antigravity",
  "gemini-web",
  "notebooklm",
  "muse",
];

export type PeriodKind =
  | "calendar-month"
  | "subscription-cycle"
  | "weekly-quota"
  | "quota-window"
  | "rolling-quota";

export type CardStatus =
  | "ok"
  | "estimated"
  | "degraded"
  | "error"
  | "unavailable"
  | "not-configured";

export interface BillingPeriod {
  /** ISO 8601，周期起始（含）。 */
  start: string;
  /** ISO 8601，周期结束（不含）。 */
  end: string;
  timeZone: ShanghaiTimeZone;
  kind: PeriodKind;
  /** 面向用户的简体中文周期文案。 */
  label: string;
}

export type MetricKind =
  | "balance"
  | "spend"
  | "progress"
  | "currency"
  | "datetime"
  | "text";

export interface DiagnosticField {
  path: string;
  value: string | number | boolean | null;
}

export interface UsageMetric {
  id: string;
  label: string;
  kind: MetricKind;
  value?: number;
  unit?: string;
  percent?: number;
  text?: string;
  estimated?: boolean;
  note?: string;
}

export interface ProviderCard {
  id: ProviderId;
  title: string;
  status: CardStatus;
  period?: BillingPeriod;
  metrics: UsageMetric[];
  unofficial?: boolean;
  message?: string;
  updatedAt?: string;
  diagnostics?: DiagnosticField[];
}

export interface UsageSnapshot {
  version: typeof SNAPSHOT_VERSION;
  generatedAt: string;
  demo?: boolean;
  enabledProviders?: ProviderId[];
  cards: ProviderCard[];
}

export interface BalanceSnapshot {
  /** Asia/Shanghai 日历日，格式 YYYY-MM-DD。 */
  date: string;
  balance: number;
}

export interface SpendEstimate {
  amount: number | null;
  estimated: true;
  sampleCount: number;
  topUpDetected: boolean;
  warning?: string;
}

export const TOP_UP_WARNING = "周期内检测到余额回升（可能发生充值），估算可能存在偏差";

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_ORDER as string[]).includes(value);
}

/**
 * 解析可选的展示工具覆写列表：仅在显式提供了至少一个合法工具 ID 时返回规范化数组，否则返回 undefined。
 */
export function parseOptionalEnabledProviders(value: unknown): ProviderId[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const selected = new Set(
    value.filter((item): item is ProviderId => typeof item === "string" && isProviderId(item)),
  );
  const ordered = PROVIDER_ORDER.filter((id) => selected.has(id));
  return ordered.length > 0 ? ordered : undefined;
}

/**
 * 规范化要展示的 AI 工具类型列表：去重、过滤非法项并按 PROVIDER_ORDER 排序。
 * 未配置（非数组）或过滤后为空时回退为全部工具，保证旧配置兼容且不会渲染出空白列表。
 */
export function normalizeEnabledProviders(value: unknown): ProviderId[] {
  return parseOptionalEnabledProviders(value) ?? [...PROVIDER_ORDER];
}

/**
 * 合并快照侧与本地覆写的展示工具列表：
 * - 未单独覆写本地列表时，跟随快照里的 enabledProviders（旧快照缺省则展示全部）。
 * - 若本地设置了覆写列表，则优先与快照已启用的工具求交集；交集为空时回退到快照侧列表。
 */
export function resolveDisplayedProviders(
  snapshotProviders?: ProviderId[],
  localProviders?: ProviderId[],
): ProviderId[] {
  const base = parseOptionalEnabledProviders(snapshotProviders) ?? [...PROVIDER_ORDER];
  const local = parseOptionalEnabledProviders(localProviders);
  if (!local) {
    return base;
  }
  const allowed = new Set(base);
  const intersection = local.filter((id) => allowed.has(id));
  return intersection.length > 0 ? intersection : base;
}
