import { makeCard, notConfiguredCard, withUpdatedAt } from "./cards.js";
import type {
  BillingPeriod,
  CardStatus,
  ProviderCard,
  SpendEstimate,
  UsageMetric,
} from "./types.js";
import type { DeepSeekBalanceInfo } from "./parsers/deepseek.js";

export const DEEPSEEK_NOT_CONFIGURED_MESSAGE =
  "填写 API Key，或在浏览器登录 platform.deepseek.com";
export const DEEPSEEK_BALANCE_HINT = "填写 API Key 可同步显示余额";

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
  let status: CardStatus = "ok";
  const messages: string[] = [];

  if (spendValue === undefined && input.estimate) {
    estimated = true;
    spendValue = input.estimate.amount ?? undefined;
    spendNote = input.estimate.warning;
    status = input.estimate.amount === null ? "degraded" : "estimated";
    if (input.estimate.warning) {
      messages.push(input.estimate.warning);
    }
  } else if (spendValue === undefined && input.cost !== undefined) {
    spendValue = input.cost;
  }

  if (!hasBalance && !input.hasApiKey) {
    messages.push(DEEPSEEK_BALANCE_HINT);
  }
  if (input.hasUserToken && input.costFromConsole !== true && input.cost === undefined && !estimated) {
    messages.push("已登录控制台，但未能解析本月花费");
    status = status === "ok" ? "degraded" : status;
  }

  if (!hasBalance && spendValue === undefined) {
    const message = input.hasUserToken
      ? `已检测到控制台登录，但未能读取余额或花费。${DEEPSEEK_BALANCE_HINT}`
      : input.hasApiKey
        ? "已配置 API Key，但未能读取余额或花费"
        : DEEPSEEK_NOT_CONFIGURED_MESSAGE;
    return withUpdatedAt(
      makeCard("deepseek", {
        status: input.hasApiKey || input.hasUserToken ? "unavailable" : "not-configured",
        period: input.period,
        message,
        metrics: [],
      }),
      now,
    );
  }

  const metrics: UsageMetric[] = [];
  if (input.balance) {
    metrics.push({
      id: "balance",
      label: "余额",
      kind: "balance",
      value: input.balance.totalBalance,
      unit: input.balance.currency,
      note:
        input.balance.grantedBalance || input.balance.toppedUpBalance
          ? `赠送 ${input.balance.grantedBalance} / 充值 ${input.balance.toppedUpBalance}`
          : undefined,
    });
  }
  metrics.push({
    id: "spend",
    label: "本月花费",
    kind: "spend",
    value: spendValue,
    unit: input.balance?.currency ?? "CNY",
    estimated: estimated || undefined,
    note: spendNote,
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
    }),
    now,
  );
}
