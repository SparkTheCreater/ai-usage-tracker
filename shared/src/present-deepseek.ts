import { makeCard, notConfiguredCard, withUpdatedAt } from "./cards.js";
import type {
  BillingPeriod,
  CardStatus,
  DiagnosticField,
  ProviderCard,
  SpendEstimate,
  UsageMetric,
} from "./types.js";
import type { DeepSeekBalanceInfo } from "./parsers/deepseek.js";

export const DEEPSEEK_NOT_CONFIGURED_MESSAGE =
  "填写 API Key，或在浏览器登录 platform.deepseek.com";
export const DEEPSEEK_BALANCE_HINT = "填写 API Key 可同步显示余额";
export const DEEPSEEK_CONSOLE_EXPIRED_MESSAGE =
  "控制台登录态可能已过期或无效，请打开并刷新 platform.deepseek.com 后再试；如仍失败，可先打开用量页一次";
export const DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE =
  "已检测到控制台登录，但未能读取余额或花费。请刷新 platform.deepseek.com，或先打开用量页一次后再试";

export type DeepSeekBalanceSource = "official-api" | "console-session";
export type DeepSeekSpendSource = "console-session" | "balance-estimate";

export interface DeepSeekPresentationInput {
  hasApiKey: boolean;
  hasUserToken: boolean;
  balance?: DeepSeekBalanceInfo;
  cost?: number;
  costFromConsole?: boolean;
  estimate?: SpendEstimate;
  period: BillingPeriod;
  now?: Date;
  consoleBalanceFailed?: boolean;
  consoleUnauthorized?: boolean;
  balanceSource?: DeepSeekBalanceSource;
  spendSource?: DeepSeekSpendSource;
  diagnostics?: DiagnosticField[];
}

function sourceLabel(source?: DeepSeekBalanceSource | DeepSeekSpendSource): string | undefined {
  if (source === "official-api") {
    return "官方 API";
  }
  if (source === "console-session") {
    return "控制台会话";
  }
  if (source === "balance-estimate") {
    return "余额快照估算";
  }
  return undefined;
}

export function presentDeepSeekUsage(input: DeepSeekPresentationInput): ProviderCard {
  const now = input.now ?? new Date();

  if (!input.hasApiKey && !input.hasUserToken) {
    return withUpdatedAt(notConfiguredCard("deepseek", DEEPSEEK_NOT_CONFIGURED_MESSAGE), now);
  }

  const hasBalance = input.balance !== undefined;
  let spendValue = input.costFromConsole ? input.cost : undefined;
  let estimated = false;
  let spendNote: string | undefined;
  let spendSource = input.spendSource ?? (input.costFromConsole ? "console-session" : undefined);
  let status: CardStatus = "ok";
  const messages: string[] = [];

  if (spendValue === undefined && input.estimate) {
    estimated = true;
    spendValue = input.estimate.amount ?? undefined;
    spendNote = input.estimate.warning;
    spendSource = "balance-estimate";
    status = input.estimate.amount === null ? "degraded" : "estimated";
    if (input.estimate.warning) {
      messages.push(input.estimate.warning);
    }
  } else if (spendValue === undefined && input.cost !== undefined) {
    spendValue = input.cost;
  }

  if (!hasBalance && spendValue === undefined) {
    const message = input.hasUserToken
      ? input.consoleUnauthorized
        ? DEEPSEEK_CONSOLE_EXPIRED_MESSAGE
        : DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE
      : input.hasApiKey
        ? "已配置 API Key，但未能读取余额或花费"
        : DEEPSEEK_NOT_CONFIGURED_MESSAGE;
    return withUpdatedAt(
      makeCard("deepseek", {
        status: input.hasApiKey || input.hasUserToken ? "unavailable" : "not-configured",
        period: input.period,
        message,
        metrics: [],
        diagnostics: input.diagnostics,
      }),
      now,
    );
  }

  if (!hasBalance && input.hasUserToken) {
    messages.push(
      input.consoleUnauthorized
        ? DEEPSEEK_CONSOLE_EXPIRED_MESSAGE
        : "未能读取余额，请刷新 platform.deepseek.com 后再试",
    );
    status = status === "ok" ? "degraded" : status;
  } else if (!hasBalance && !input.hasApiKey) {
    messages.push(DEEPSEEK_BALANCE_HINT);
  }
  if (input.hasUserToken && input.costFromConsole !== true && input.cost === undefined && !estimated) {
    messages.push("已登录控制台，但未能解析本月花费。请刷新控制台或先打开用量页一次");
    status = status === "ok" ? "degraded" : status;
  }

  const metrics: UsageMetric[] = [];
  if (input.balance) {
    const parts: string[] = [];
    if (input.balance.grantedBalance || input.balance.toppedUpBalance) {
      parts.push(`赠送 ${input.balance.grantedBalance} / 充值 ${input.balance.toppedUpBalance}`);
    }
    const source = sourceLabel(input.balanceSource);
    if (source) {
      parts.push(`来源：${source}`);
    }
    metrics.push({
      id: "balance",
      label: "余额",
      kind: "balance",
      value: input.balance.totalBalance,
      unit: input.balance.currency,
      note: parts.length > 0 ? parts.join(" · ") : undefined,
    });
  }

  const spendNotes: string[] = [];
  if (spendNote) {
    spendNotes.push(spendNote);
  }
  const spendSourceLabel = sourceLabel(spendSource);
  if (spendSourceLabel) {
    spendNotes.push(`来源：${spendSourceLabel}`);
  }
  metrics.push({
    id: "spend",
    label: "本月花费",
    kind: "spend",
    value: spendValue,
    unit: input.balance?.currency ?? "CNY",
    estimated: estimated || undefined,
    note: spendNotes.length > 0 ? spendNotes.join(" · ") : undefined,
    text: spendValue === undefined ? "暂无数据" : undefined,
  });

  if (!hasBalance && spendValue !== undefined) {
    status = status === "ok" ? "degraded" : status;
  }

  return withUpdatedAt(
    makeCard("deepseek", {
      status,
      period: input.period,
      message: messages.length > 0 ? messages.join("。") : undefined,
      metrics,
      diagnostics: input.diagnostics,
    }),
    now,
  );
}
