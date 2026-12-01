import {
  asArray,
  asNumber,
  asString,
  firstNumber,
  isRecord,
  unwrapData,
} from "../parse-utils.js";
import { getShanghaiCalendarMonth } from "../periods.js";
import { SHANGHAI_OFFSET_SECONDS } from "../types.js";

export interface DeepSeekBalanceInfo {
  currency: string;
  totalBalance: number;
  grantedBalance: number;
  toppedUpBalance: number;
}

export interface DeepSeekConsoleStatus {
  ok: boolean;
  unauthorized: boolean;
  httpStatus?: number;
  code?: number;
  bizCode?: number;
  message?: string;
}

export const DEEPSEEK_CONSOLE_ORIGIN = "https://platform.deepseek.com";
export const DEEPSEEK_CONSOLE_SUMMARY_PATH = "/api/v0/users/get_user_summary";
export const DEEPSEEK_CONSOLE_COST_PATH = "/api/v0/usage/by_api_key/cost";
export const DEEPSEEK_CONSOLE_LEGACY_COST_PATH = "/api/v0/usage/cost";
export const DEEPSEEK_CONSOLE_SUMMARY_URL = `${DEEPSEEK_CONSOLE_ORIGIN}${DEEPSEEK_CONSOLE_SUMMARY_PATH}`;
export const DEEPSEEK_CONSOLE_TZ_SECONDS = SHANGHAI_OFFSET_SECONDS;

export interface DeepSeekConsoleUsageRange {
  start: number;
  end: number;
  tz: number;
  year: number;
  month: number;
}

/** Asia/Shanghai 自然月：start/end 为 Unix 秒，左闭右开，tz=28800。 */
export function createDeepSeekConsoleUsageRange(now: Date = new Date()): DeepSeekConsoleUsageRange {
  const month = getShanghaiCalendarMonth(now);
  return {
    start: month.startUnixSec,
    end: month.endUnixSec,
    tz: DEEPSEEK_CONSOLE_TZ_SECONDS,
    year: month.year,
    month: month.month,
  };
}

function deepSeekConsoleUrl(
  path: string,
  query: (range: DeepSeekConsoleUsageRange) => string,
  now: Date = new Date(),
): string {
  const range = createDeepSeekConsoleUsageRange(now);
  return `${DEEPSEEK_CONSOLE_ORIGIN}${path}?${query(range)}`;
}

export function deepSeekConsoleCostUrl(now: Date = new Date()): string {
  return deepSeekConsoleUrl(DEEPSEEK_CONSOLE_COST_PATH, (range) => `start=${range.start}&end=${range.end}&tz=${range.tz}`, now);
}

export function deepSeekConsoleLegacyCostUrl(now: Date = new Date()): string {
  return deepSeekConsoleUrl(DEEPSEEK_CONSOLE_LEGACY_COST_PATH, (range) => `month=${range.month}&year=${range.year}`, now);
}

/**
 * 控制台把登录态存在 localStorage.userToken，格式为 {"value":"<jwt>","__version":"0"}；
 * 登出后 value 为 null。不能把整段 JSON 当作 Bearer。
 */
function isUsableTokenString(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.trim() !== "null";
}

function tokenFromParsedJson(parsed: unknown): string | undefined | false {
  if (isUsableTokenString(parsed)) {
    return parsed.trim();
  }
  if (isRecord(parsed)) {
    const value = parsed.value ?? parsed.token ?? parsed.access_token;
    return isUsableTokenString(value) ? value.trim() : undefined;
  }
  return false;
}

function tokenFromJsonText(trimmed: string): string | undefined | false {
  if (!trimmed.startsWith("{") && !trimmed.startsWith("\"")) {
    return false;
  }
  try {
    return tokenFromParsedJson(JSON.parse(trimmed));
  } catch {
    return false;
  }
}

export function parseDeepSeekUserToken(raw: string | null | undefined): string | undefined {
  if (raw == null) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "null") {
    return undefined;
  }
  const fromJson = tokenFromJsonText(trimmed);
  return fromJson === false ? trimmed : fromJson;
}

function deepSeekPayloadCode(payload: unknown): number | undefined {
  return isRecord(payload) ? asNumber(payload.code) : undefined;
}

function deepSeekBizCode(payload: unknown): number | undefined {
  return isRecord(payload) && isRecord(payload.data) ? asNumber(payload.data.biz_code) : undefined;
}

function deepSeekPayloadMessage(payload: unknown): string | undefined {
  const top = isRecord(payload) ? asString(payload.msg) || asString(payload.message) : undefined;
  const nested = isRecord(payload) && isRecord(payload.data) ? asString(payload.data.biz_msg) : undefined;
  return top || nested;
}

function isDeepSeekUnauthorizedCode(code?: number): boolean {
  return code === 40002 || code === 40003;
}

function isHttpSuccess(httpStatus?: number): boolean {
  return httpStatus === undefined || (httpStatus >= 200 && httpStatus < 300);
}

function isZeroOrMissingCode(code?: number): boolean {
  return code === undefined || code === 0;
}

export function readDeepSeekConsoleStatus(
  payload: unknown,
  httpStatus?: number,
): DeepSeekConsoleStatus {
  const code = deepSeekPayloadCode(payload);
  const bizCode = deepSeekBizCode(payload);
  const message = deepSeekPayloadMessage(payload);
  const unauthorized =
    httpStatus === 401 || isDeepSeekUnauthorizedCode(code) || isDeepSeekUnauthorizedCode(bizCode);
  const ok =
    isHttpSuccess(httpStatus) &&
    !unauthorized &&
    isZeroOrMissingCode(code) &&
    isZeroOrMissingCode(bizCode);
  return { ok, unauthorized, httpStatus, code, bizCode, message };
}

export function unwrapDeepSeekBizData(payload: unknown): unknown {
  let current = unwrapData(payload);
  if (isRecord(current) && current.biz_data !== undefined) {
    current = current.biz_data;
  }
  return current;
}

function deepSeekBalanceItems(payload: unknown): unknown[] {
  const root = unwrapData(payload);
  const listSource = isRecord(root) && Array.isArray(root.balance_infos)
    ? root.balance_infos
    : isRecord(payload) && Array.isArray(payload.balance_infos)
      ? payload.balance_infos
      : [];
  const items = asArray(listSource);
  return items.length === 0 && isRecord(root) ? [root] : items;
}

function parseDeepSeekBalanceItem(item: unknown): DeepSeekBalanceInfo | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  const totalBalance = firstNumber(item, [
    "total_balance",
    "totalBalance",
    "balance",
    "available_balance",
    "availableBalance",
  ]);
  if (typeof totalBalance !== "number") {
    return undefined;
  }
  return {
    currency: String(item.currency ?? item.Currency ?? "CNY"),
    totalBalance,
    grantedBalance: firstNumber(item, ["granted_balance", "grantedBalance"]) || 0,
    toppedUpBalance: firstNumber(item, ["topped_up_balance", "toppedUpBalance"]) || 0,
  };
}

export function parseDeepSeekBalance(payload: unknown): DeepSeekBalanceInfo[] {
  const results: DeepSeekBalanceInfo[] = [];
  for (const item of deepSeekBalanceItems(payload)) {
    const parsed = parseDeepSeekBalanceItem(item);
    if (parsed) {
      results.push(parsed);
    }
  }
  return results;
}

export function pickPreferredBalance(
  infos: DeepSeekBalanceInfo[],
): DeepSeekBalanceInfo | undefined {
  return infos.find((item) => item.currency.toUpperCase() === "CNY") || infos[0];
}

function walletAmount(item: unknown): { currency: string; amount: number } | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  const amount = firstNumber(item, ["balance", "total_balance", "totalBalance", "amount"]);
  if (amount === undefined) {
    return undefined;
  }
  return { currency: String(item.currency ?? item.Currency ?? "CNY"), amount };
}

type WalletTotals = { granted: number; toppedUp: number };

function addWalletAmounts(
  byCurrency: Map<string, WalletTotals>,
  items: unknown[],
  field: keyof WalletTotals,
): void {
  for (const item of items) {
    const parsed = walletAmount(item);
    if (!parsed) {
      continue;
    }
    const current = byCurrency.get(parsed.currency) || { granted: 0, toppedUp: 0 };
    current[field] += parsed.amount;
    byCurrency.set(parsed.currency, current);
  }
}

function preferredWalletTotals(byCurrency: Map<string, WalletTotals>): [string, WalletTotals] | undefined {
  const cny = byCurrency.get("CNY");
  if (cny !== undefined) {
    return ["CNY", cny];
  }
  const first = [...byCurrency.entries()][0];
  return first;
}

/** 控制台 GET /api/v0/users/get_user_summary：normal_wallets 为充值，bonus_wallets 为赠送。 */
export function parseDeepSeekUserSummary(payload: unknown): DeepSeekBalanceInfo | undefined {
  const status = readDeepSeekConsoleStatus(payload);
  if (!status.ok) {
    return undefined;
  }
  const root = unwrapDeepSeekBizData(payload);
  if (!isRecord(root)) {
    return pickPreferredBalance(parseDeepSeekBalance(payload));
  }

  const byCurrency = new Map<string, WalletTotals>();
  addWalletAmounts(byCurrency, asArray(root.normal_wallets == null ? root.normalWallets : root.normal_wallets), "toppedUp");
  addWalletAmounts(byCurrency, asArray(root.bonus_wallets == null ? root.bonusWallets : root.bonus_wallets), "granted");

  if (byCurrency.size === 0) {
    return pickPreferredBalance(parseDeepSeekBalance(payload));
  }

  const preferred = preferredWalletTotals(byCurrency);
  if (!preferred) {
    return pickPreferredBalance(parseDeepSeekBalance(payload));
  }
  const [currency, amounts] = preferred;
  return {
    currency,
    totalBalance: amounts.granted + amounts.toppedUp,
    grantedBalance: amounts.granted,
    toppedUpBalance: amounts.toppedUp,
  };
}

function sumSeriesCosts(series: unknown[]): number {
  let sum = 0;
  for (const item of series) {
    if (!isRecord(item)) {
      continue;
    }
    const buckets = asArray(item.buckets);
    for (const bucket of buckets) {
      const cost = isRecord(bucket)
        ? asNumber(bucket.cost) ?? asNumber(bucket.amount) ?? asNumber(bucket.total)
        : asNumber(bucket);
      if (cost !== undefined) {
        sum += cost;
      }
    }
  }
  return sum;
}

function isRejectedDeepSeekCost(payload: unknown, status: DeepSeekConsoleStatus): boolean {
  return status.unauthorized || (isRecord(payload) && status.code !== undefined && !status.ok);
}

function preferredDeepSeekCostGroup(groups: Record<string, unknown>[]): Record<string, unknown> {
  const cny = groups.find((item) => String(item.currency || "").toUpperCase() === "CNY");
  if (cny) {
    return cny;
  }
  return groups[0] as Record<string, unknown>;
}

function costFromBizDataGroups(root: unknown): number | undefined {
  if (!(isRecord(root) && Array.isArray(root.data))) {
    return undefined;
  }
  const groups = root.data.filter(isRecord);
  if (groups.length === 0) {
    return 0;
  }
  const preferred = preferredDeepSeekCostGroup(groups);
  return sumSeriesCosts(asArray(preferred.series));
}

function costFromRootSeries(root: unknown): number | undefined {
  if (isRecord(root) && Array.isArray(root.series)) {
    return sumSeriesCosts(root.series);
  }
  return undefined;
}

function costBuckets(root: unknown, payload: unknown): unknown[] {
  if (isRecord(root) && Array.isArray(root.buckets)) {
    return root.buckets;
  }
  if (Array.isArray(root)) {
    return root;
  }
  if (isRecord(payload) && Array.isArray(payload.buckets)) {
    return payload.buckets;
  }
  return [];
}

function sumBucketCosts(buckets: unknown[]): number | undefined {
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

/**
 * 汇总本月花费。优先解析控制台 by_api_key/cost 的
 * biz_data.data[].series[].buckets[].cost，并兼容旧的 buckets[] / total_cost。
 */
export function parseDeepSeekCost(payload: unknown): number | undefined {
  const status = readDeepSeekConsoleStatus(payload);
  if (isRejectedDeepSeekCost(payload, status)) {
    return undefined;
  }

  const root = unwrapDeepSeekBizData(payload);
  const fromGroups = costFromBizDataGroups(root);
  if (fromGroups !== undefined) {
    return fromGroups;
  }
  const fromSeries = costFromRootSeries(root);
  if (fromSeries !== undefined) {
    return fromSeries;
  }

  const buckets = costBuckets(root, payload);
  if (buckets.length === 0) {
    return firstNumber(payload, ["total_cost", "totalCost", "data.total_cost"]);
  }
  return sumBucketCosts(buckets);
}
