import { makeCard, notConfiguredCard, withUpdatedAt } from "./cards.js";
import { usageSourceLabel } from "./present-source.js";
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

function joinedNote(parts: string[]): string | undefined {
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function joinedMessages(messages: string[]): string | undefined {
  return messages.length > 0 ? messages.join("。") : undefined;
}

function resolveMoonshotCurrency(input: MoonshotPresentationInput): "CNY" | "USD" {
  return input.currency ?? (input.site ? currencyForKimiSite(input.site) : "CNY");
}

function presentMoonshotMissingUsage(input: MoonshotPresentationInput, now: Date): ProviderCard {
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

function moonshotCardStatus(
  input: MoonshotPresentationInput,
  hasBalance: boolean,
  hasSpend: boolean,
): CardStatus {
  let status: CardStatus = "ok";
  if (input.spendEstimated) {
    status = input.spendYuan === undefined ? "degraded" : "estimated";
  }
  if (!hasBalance || !hasSpend) {
    status = status === "ok" ? "degraded" : status;
  }
  return status;
}

function buildMoonshotBalanceMetric(
  balance: MoonshotBalance,
  currency: "CNY" | "USD",
  source?: MoonshotBalanceSource,
): UsageMetric {
  const parts: string[] = [];
  if (balance.cashBalance || balance.voucherBalance) {
    parts.push(`现金 ${balance.cashBalance} / 代金券 ${balance.voucherBalance}`);
  }
  const label = usageSourceLabel(source);
  if (label) {
    parts.push(`来源：${label}`);
  }
  return {
    id: "balance",
    label: "可用余额",
    kind: "balance",
    value: balance.availableBalance,
    unit: currency,
    note: joinedNote(parts),
  };
}

function buildMoonshotSpendMetric(
  input: MoonshotPresentationInput,
  currency: "CNY" | "USD",
): UsageMetric {
  const spendNotes: string[] = [];
  if (input.spendNote) {
    spendNotes.push(input.spendNote);
  }
  const spendSource = usageSourceLabel(input.spendSource);
  if (spendSource) {
    spendNotes.push(`来源：${spendSource}`);
  }
  if (input.cutoffNote) {
    spendNotes.push(input.cutoffNote);
  }
  return {
    id: "spend",
    label: "本月花费",
    kind: "spend",
    value: input.spendYuan,
    unit: currency,
    estimated: input.spendEstimated || undefined,
    note: joinedNote(spendNotes),
    text: input.spendYuan === undefined ? "暂无数据" : undefined,
  };
}

export function presentMoonshotUsage(input: MoonshotPresentationInput): ProviderCard {
  const now = input.now ?? new Date();
  const currency = resolveMoonshotCurrency(input);

  if (!input.hasApiKey && !input.hasConsoleSession) {
    return withUpdatedAt(notConfiguredCard("moonshot", MOONSHOT_NOT_CONFIGURED_MESSAGE), now);
  }

  const hasBalance = input.balance !== undefined;
  const hasSpend = input.spendYuan !== undefined;
  if (!hasBalance && !hasSpend) {
    return presentMoonshotMissingUsage(input, now);
  }

  const messages = input.message ? [input.message] : [];
  const metrics: UsageMetric[] = [];
  if (input.balance) {
    metrics.push(buildMoonshotBalanceMetric(input.balance, currency, input.balanceSource));
  }
  metrics.push(buildMoonshotSpendMetric(input, currency));

  return withUpdatedAt(
    makeCard("moonshot", {
      status: moonshotCardStatus(input, hasBalance, hasSpend),
      period: input.period,
      message: joinedMessages(messages),
      metrics,
    }),
    now,
  );
}
