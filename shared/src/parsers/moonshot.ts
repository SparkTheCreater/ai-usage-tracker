import {
  asArray,
  asNumber,
  asString,
  containsToken,
  firstNumber,
  isRecord,
  readErrorMessage,
  unwrapData,
} from "../parse-utils.js";

export const MOONSHOT_BILLING_UNITS_PER_YUAN = 100_000;

export interface MoonshotBalance {
  availableBalance: number;
  voucherBalance: number;
  cashBalance: number;
}

export interface MoonshotDailyBills {
  totalYuan: number | null;
  dataNotReady: boolean;
  dayCount: number;
  message?: string;
}

export function parseMoonshotBalance(payload: unknown): MoonshotBalance {
  const root = unwrapData(payload);
  const availableBalance = firstNumber(root, [
    "available_balance",
    "availableBalance",
    "balance",
  ]);
  if (availableBalance === undefined) {
    throw new Error("Kimi 开放平台余额响应缺少 available_balance");
  }
  return {
    availableBalance,
    voucherBalance: firstNumber(root, ["voucher_balance", "voucherBalance"]) ?? 0,
    cashBalance: firstNumber(root, ["cash_balance", "cashBalance"]) ?? 0,
  };
}

export function isDataNotReady(payload: unknown, status?: number): boolean {
  if (status === 425 || status === 409) {
    return true;
  }
  const message = readErrorMessage(payload, "");
  const type = asString(
    isRecord(payload)
      ? (payload.error && isRecord(payload.error) ? payload.error.type : payload.type) ??
          payload.code ??
          payload.error_code
      : undefined,
  );
  const haystack = `${message} ${type ?? ""}`;
  return containsToken(haystack, "data_not_ready") || containsToken(haystack, "data not ready");
}

function toYuanFromBillingUnit(value: number): number {
  return value / MOONSHOT_BILLING_UNITS_PER_YUAN;
}

/** 企业认证 Admin Key 的日账单。金额单位为 1 元 = 100,000。 */
export function parseMoonshotDailyBills(payload: unknown, status?: number): MoonshotDailyBills {
  if (isDataNotReady(payload, status)) {
    return {
      totalYuan: null,
      dataNotReady: true,
      dayCount: 0,
      message: "今日账单尚未出账（通常在次日 07:00 前）",
    };
  }

  const root = unwrapData(payload);
  const items = Array.isArray(root)
    ? root
    : isRecord(root)
      ? asArray(root.items ?? root.bills ?? root.daily_bills ?? root.list)
      : [];

  if (items.length === 0) {
    const total = firstNumber(root, ["total", "total_amount", "amount", "total_cost"]);
    if (total !== undefined) {
      return { totalYuan: toYuanFromBillingUnit(total), dataNotReady: false, dayCount: 0 };
    }
  }

  let sum = 0;
  let count = 0;
  for (const item of items) {
    if (!isRecord(item)) {
      continue;
    }
    const amount = firstNumber(item, [
      "amount",
      "total",
      "total_amount",
      "cost",
      "consumption",
      "consumed",
    ]);
    if (amount !== undefined) {
      sum += amount;
      count += 1;
    }
  }

  return {
    totalYuan: count > 0 || items.length === 0 ? toYuanFromBillingUnit(sum) : 0,
    dataNotReady: false,
    dayCount: count,
  };
}

export function isMoonshotAdminKey(apiKey: string): boolean {
  return apiKey.trim().startsWith("sk-admin-");
}
