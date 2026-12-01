import { asArray, asNumber, firstNumber, isRecord, unwrapData } from "../parse-utils.js";

export interface DeepSeekBalanceInfo {
  currency: string;
  totalBalance: number;
  grantedBalance: number;
  toppedUpBalance: number;
}

export function parseDeepSeekBalance(payload: unknown): DeepSeekBalanceInfo[] {
  const root = unwrapData(payload);
  const listSource = isRecord(root) && Array.isArray(root.balance_infos)
    ? root.balance_infos
    : isRecord(payload) && Array.isArray(payload.balance_infos)
      ? payload.balance_infos
      : [];

  const results: DeepSeekBalanceInfo[] = [];
  const items = asArray(listSource);
  const fallback = items.length === 0 && isRecord(root) ? [root] : items;
  for (const item of fallback) {
    if (!isRecord(item)) {
      continue;
    }
    const totalBalance = firstNumber(item, [
      "total_balance",
      "totalBalance",
      "balance",
      "available_balance",
      "availableBalance",
    ]);
    if (typeof totalBalance !== "number") {
      continue;
    }
    const currency = String(item.currency ?? item.Currency ?? "CNY");
    results.push({
      currency,
      totalBalance,
      grantedBalance: firstNumber(item, ["granted_balance", "grantedBalance"]) ?? 0,
      toppedUpBalance: firstNumber(item, ["topped_up_balance", "toppedUpBalance"]) ?? 0,
    });
  }
  return results;
}

export function pickPreferredBalance(
  infos: DeepSeekBalanceInfo[],
): DeepSeekBalanceInfo | undefined {
  return infos.find((item) => item.currency.toUpperCase() === "CNY") ?? infos[0];
}

/** 汇总 buckets[].cost，支持直接数组或包在 data 里。 */
export function parseDeepSeekCost(payload: unknown): number | undefined {
  const root = unwrapData(payload);
  const buckets = isRecord(root) && Array.isArray(root.buckets)
    ? root.buckets
    : Array.isArray(root)
      ? root
      : isRecord(payload) && Array.isArray(payload.buckets)
        ? payload.buckets
        : [];

  if (buckets.length === 0) {
    const total = firstNumber(payload, ["total_cost", "totalCost", "data.total_cost"]);
    return total;
  }

  let sum = 0;
  let found = false;
  for (const bucket of asArray(buckets)) {
    const cost = isRecord(bucket)
      ? asNumber(bucket.cost) ?? asNumber(bucket.amount) ?? asNumber(bucket.total)
      : asNumber(bucket);
    if (cost !== undefined) {
      sum += cost;
      found = true;
    }
  }
  return found ? sum : undefined;
}
