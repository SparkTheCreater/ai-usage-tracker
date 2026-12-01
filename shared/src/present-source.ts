export type UsageSourceId =
  | "official-api"
  | "console-session"
  | "admin-daily-bills"
  | "balance-estimate";

const USAGE_SOURCE_LABELS: Record<UsageSourceId, string> = {
  "official-api": "官方 API",
  "console-session": "控制台会话",
  "admin-daily-bills": "官方日账单",
  "balance-estimate": "余额快照估算",
};

export function usageSourceLabel(source?: string): string | undefined {
  if (!source) {
    return undefined;
  }
  return USAGE_SOURCE_LABELS[source as UsageSourceId];
}
