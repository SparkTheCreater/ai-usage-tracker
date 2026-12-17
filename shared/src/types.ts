/** 七家服务共用的归一化用量快照类型。 */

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
  | "notebooklm";

export const PROVIDER_TITLES: Record<ProviderId, string> = {
  deepseek: "DeepSeek",
  moonshot: "Kimi / Moonshot 开放平台",
  cursor: "Cursor 订阅",
  "grok-bot": "Grok Bot",
  antigravity: "Antigravity",
  "gemini-web": "Gemini Web",
  notebooklm: "NotebookLM",
};

export const PROVIDER_ORDER: ProviderId[] = [
  "deepseek",
  "moonshot",
  "cursor",
  "grok-bot",
  "antigravity",
  "gemini-web",
  "notebooklm",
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
