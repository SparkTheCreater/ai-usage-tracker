import { makeCard, notConfiguredCard, withUpdatedAt } from "./cards.js";
import type {
  BillingPeriod,
  CardStatus,
  ProviderCard,
  UsageMetric,
} from "./types.js";
import type { KimiPlatformSite, MoonshotBalance } from "./parsers/moonshot.js";
import { currencyForKimiSite } from "./parsers/moonshot.js";

export const MOONSHOT_NOT_CONFIGURED_MESSAGE =
  "请先打开并登录 platform.kimi.com 或 platform.moonshot.cn（国际站为 platform.kimi.ai），也可选填写开放平台 API Key";

export type MoonshotBalanceSource = "official-api" | "console-session";
export type MoonshotSpendSource = "console-session" | "admin-daily-bills" | "balance-estimate";

export interface MoonshotPresentationInput {
  hasApiKey: boolean;
  hasConsoleSession: boolean;
  period: BillingPeriod;
  now?: Date;
  site?: KimiPlatformSite;
  currency?: "CNY" | "USD";
  balance?: MoonshotBalance;
  balanceSource?: MoonshotBalanceSource;
  spendYuan?: number;
  spendSource?: MoonshotSpendSource;
  spendEstimated?: boolean;
  spendNote?: string;
  cutoffNote?: string;
  message?: string;
}

function sourceLabel(source?: MoonshotBalanceSource | MoonshotSpendSource): string | undefined {
  if (source === "official-api") {
    return "官方 API";
  }
  if (source === "console-session") {
    return "控制台会话";
  }
  if (source === "admin-daily-bills") {
    return "官方日账单";
  }
  if (source === "balance-estimate") {
    return "余额快照估算";
  }
  return undefined;
}

export function presentMoonshotUsage(input: MoonshotPresentationInput): ProviderCard {
  const now = input.now ?? new Date();
  const currency = input.currency ?? (input.site ? currencyForKimiSite(input.site) : "CNY");

  if (!input.hasApiKey && !input.hasConsoleSession) {
    return withUpdatedAt(notConfiguredCard("moonshot", MOONSHOT_NOT_CONFIGURED_MESSAGE), now);
  }

  const hasBalance = input.balance !== undefined;
  const hasSpend = input.spendYuan !== undefined;
  const messages: string[] = [];
  if (input.message) {
    messages.push(input.message);
  }

  if (!hasBalance && !hasSpend) {
    const message = input.hasConsoleSession
      ? "已检测到开放平台登录，但未能读取余额或本月花费。请重新打开并登录 platform.kimi.com 或 platform.moonshot.cn（国际站为 platform.kimi.ai）后再刷新。"
      : "已配置 API Key，但未能读取余额。本月花费需登录开放平台控制台后才能拉取。";
    return withUpdatedAt(
      makeCard("moonshot", {
        status: "unavailable",
        period: input.period,
        message,
        metrics: [],
      }),
      now,
    );
  }

  let status: CardStatus = "ok";
  if (input.spendEstimated) {
    status = input.spendYuan === undefined ? "degraded" : "estimated";
  }
  if (!hasBalance || !hasSpend) {
    status = status === "ok" ? "degraded" : status;
  }

  const metrics: UsageMetric[] = [];
  if (input.balance) {
    const parts: string[] = [];
    if (input.balance.cashBalance || input.balance.voucherBalance) {
      parts.push(`现金 ${input.balance.cashBalance} / 代金券 ${input.balance.voucherBalance}`);
    }
    const source = sourceLabel(input.balanceSource);
    if (source) {
      parts.push(`来源：${source}`);
    }
    metrics.push({
      id: "balance",
      label: "可用余额",
      kind: "balance",
      value: input.balance.availableBalance,
      unit: currency,
      note: parts.length > 0 ? parts.join(" · ") : undefined,
    });
  }

  const spendNotes: string[] = [];
  if (input.spendNote) {
    spendNotes.push(input.spendNote);
  }
  const spendSource = sourceLabel(input.spendSource);
  if (spendSource) {
    spendNotes.push(`来源：${spendSource}`);
  }
  if (input.cutoffNote) {
    spendNotes.push(input.cutoffNote);
  }
  metrics.push({
    id: "spend",
    label: "本月花费",
    kind: "spend",
    value: input.spendYuan,
    unit: currency,
    estimated: input.spendEstimated || undefined,
    note: spendNotes.length > 0 ? spendNotes.join(" · ") : undefined,
    text: input.spendYuan === undefined ? "暂无数据" : undefined,
  });

  return withUpdatedAt(
    makeCard("moonshot", {
      status,
      period: input.period,
      message: messages.length > 0 ? messages.join("。") : undefined,
      metrics,
    }),
    now,
  );
}
