import { makeCard, notConfiguredCard, withUpdatedAt } from "./cards.js";
import { usageSourceLabel } from "./present-source.js";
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

interface DeepSeekSpendState {
  spendValue: number | undefined;
  estimated: boolean;
  spendNote?: string;
  spendSource?: DeepSeekSpendSource;
  status: CardStatus;
  messages: string[];
}

function degradeIfOk(status: CardStatus): CardStatus {
  return status === "ok" ? "degraded" : status;
}

function joinedNote(parts: string[]): string | undefined {
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function joinedMessages(messages: string[]): string | undefined {
  return messages.length > 0 ? messages.join("。") : undefined;
}

function balanceCurrency(balance?: DeepSeekBalanceInfo): string {
  return balance?.currency ?? "CNY";
}

function resolveDeepSeekSpend(input: DeepSeekPresentationInput): DeepSeekSpendState {
  const spendValue = input.costFromConsole ? input.cost : undefined;
  const spendSource = input.spendSource ?? (input.costFromConsole ? "console-session" : undefined);
  if (spendValue === undefined && input.estimate) {
    return spendStateFromEstimate(input.estimate);
  }
  if (spendValue === undefined && input.cost !== undefined) {
    return {
      spendValue: input.cost,
      estimated: false,
      spendSource,
      status: "ok",
      messages: [],
    };
  }
  return { spendValue, estimated: false, spendSource, status: "ok", messages: [] };
}

function spendStateFromEstimate(estimate: SpendEstimate): DeepSeekSpendState {
  const messages: string[] = [];
  if (estimate.warning) {
    messages.push(estimate.warning);
  }
  return {
    spendValue: estimate.amount ?? undefined,
    estimated: true,
    spendNote: estimate.warning,
    spendSource: "balance-estimate",
    status: estimate.amount === null ? "degraded" : "estimated",
    messages,
  };
}

function deepSeekMissingDataMessage(input: DeepSeekPresentationInput): string {
  if (input.hasUserToken) {
    return input.consoleUnauthorized
      ? DEEPSEEK_CONSOLE_EXPIRED_MESSAGE
      : DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE;
  }
  return input.hasApiKey ? "已配置 API Key，但未能读取余额或花费" : DEEPSEEK_NOT_CONFIGURED_MESSAGE;
}

function presentDeepSeekMissingUsage(input: DeepSeekPresentationInput, now: Date): ProviderCard {
  return withUpdatedAt(
    makeCard("deepseek", {
      status: input.hasApiKey || input.hasUserToken ? "unavailable" : "not-configured",
      period: input.period,
      message: deepSeekMissingDataMessage(input),
      metrics: [],
      diagnostics: input.diagnostics,
    }),
    now,
  );
}

function appendDeepSeekBalanceWarnings(
  input: DeepSeekPresentationInput,
  hasBalance: boolean,
  status: CardStatus,
  messages: string[],
): { status: CardStatus; messages: string[] } {
  if (!hasBalance && input.hasUserToken) {
    messages = [
      ...messages,
      input.consoleUnauthorized
        ? DEEPSEEK_CONSOLE_EXPIRED_MESSAGE
        : "未能读取余额，请刷新 platform.deepseek.com 后再试",
    ];
    return { status: degradeIfOk(status), messages };
  }
  if (!hasBalance && !input.hasApiKey) {
    messages = [...messages, DEEPSEEK_BALANCE_HINT];
  }
  return { status, messages };
}

function appendDeepSeekSpendWarnings(
  input: DeepSeekPresentationInput,
  hasBalance: boolean,
  spend: DeepSeekSpendState,
  status: CardStatus,
  messages: string[],
): { status: CardStatus; messages: string[] } {
  if (input.hasUserToken && input.costFromConsole !== true && input.cost === undefined && !spend.estimated) {
    messages = [...messages, "已登录控制台，但未能解析本月花费。请刷新控制台或先打开用量页一次"];
    status = degradeIfOk(status);
  }
  if (!hasBalance && spend.spendValue !== undefined) {
    status = degradeIfOk(status);
  }
  return { status, messages };
}

function buildDeepSeekBalanceMetric(
  balance: DeepSeekBalanceInfo,
  source?: DeepSeekBalanceSource,
): UsageMetric {
  const parts: string[] = [];
  if (balance.grantedBalance || balance.toppedUpBalance) {
    parts.push(`赠送 ${balance.grantedBalance} / 充值 ${balance.toppedUpBalance}`);
  }
  const label = usageSourceLabel(source);
  if (label) {
    parts.push(`来源：${label}`);
  }
  return {
    id: "balance",
    label: "余额",
    kind: "balance",
    value: balance.totalBalance,
    unit: balance.currency,
    note: joinedNote(parts),
  };
}

function buildDeepSeekSpendMetric(
  spend: DeepSeekSpendState,
  currency: string,
): UsageMetric {
  const spendNotes: string[] = [];
  if (spend.spendNote) {
    spendNotes.push(spend.spendNote);
  }
  const spendSourceLabel = usageSourceLabel(spend.spendSource);
  if (spendSourceLabel) {
    spendNotes.push(`来源：${spendSourceLabel}`);
  }
  return {
    id: "spend",
    label: "本月花费",
    kind: "spend",
    value: spend.spendValue,
    unit: currency,
    estimated: spend.estimated || undefined,
    note: joinedNote(spendNotes),
    text: spend.spendValue === undefined ? "暂无数据" : undefined,
  };
}

export function presentDeepSeekUsage(input: DeepSeekPresentationInput): ProviderCard {
  const now = input.now ?? new Date();

  if (!input.hasApiKey && !input.hasUserToken) {
    return withUpdatedAt(notConfiguredCard("deepseek", DEEPSEEK_NOT_CONFIGURED_MESSAGE), now);
  }

  const spend = resolveDeepSeekSpend(input);
  const hasBalance = input.balance !== undefined;
  if (!hasBalance && spend.spendValue === undefined) {
    return presentDeepSeekMissingUsage(input, now);
  }

  let { status, messages } = appendDeepSeekBalanceWarnings(input, hasBalance, spend.status, spend.messages);
  ({ status, messages } = appendDeepSeekSpendWarnings(input, hasBalance, spend, status, messages));

  const metrics: UsageMetric[] = [];
  if (input.balance) {
    metrics.push(buildDeepSeekBalanceMetric(input.balance, input.balanceSource));
  }
  metrics.push(buildDeepSeekSpendMetric(spend, balanceCurrency(input.balance)));

  return withUpdatedAt(
    makeCard("deepseek", {
      status,
      period: input.period,
      message: joinedMessages(messages),
      metrics,
      diagnostics: input.diagnostics,
    }),
    now,
  );
}
