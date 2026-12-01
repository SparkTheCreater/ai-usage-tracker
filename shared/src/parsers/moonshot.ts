import {
  asArray,
  asNumber,
  asString,
  containsToken,
  firstNumber,
  firstString,
  isRecord,
  readErrorMessage,
  unwrapData,
} from "../parse-utils.js";
import {
  formatShanghaiShortDate,
  getShanghaiDateTime,
  parseTimestamp,
  shanghaiLocalToDate,
  toShanghaiDateString,
} from "../periods.js";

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

function moonshotErrorType(payload: unknown): string | undefined {
  return asString(
    isRecord(payload)
      ? (payload.error && isRecord(payload.error) ? payload.error.type : payload.type) ??
          payload.code ??
          payload.error_code
      : undefined,
  );
}

export function isDataNotReady(payload: unknown, status?: number): boolean {
  if (status === 425 || status === 409) {
    return true;
  }
  const haystack = `${readErrorMessage(payload, "")} ${moonshotErrorType(payload) ?? ""}`;
  return containsToken(haystack, "data_not_ready") || containsToken(haystack, "data not ready");
}

function toYuanFromBillingUnit(value: number): number {
  return value / MOONSHOT_BILLING_UNITS_PER_YUAN;
}

function dailyBillItems(root: unknown): unknown[] {
  return Array.isArray(root)
    ? root
    : isRecord(root)
      ? asArray(root.items ?? root.bills ?? root.daily_bills ?? root.list)
      : [];
}

function sumDailyBillAmounts(items: unknown[]): { sum: number; count: number } {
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
  return { sum, count };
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
  const items = dailyBillItems(root);
  if (items.length === 0) {
    const total = firstNumber(root, ["total", "total_amount", "amount", "total_cost"]);
    if (total !== undefined) {
      return { totalYuan: toYuanFromBillingUnit(total), dataNotReady: false, dayCount: 0 };
    }
  }

  const { sum, count } = sumDailyBillAmounts(items);
  return {
    totalYuan: count > 0 || items.length === 0 ? toYuanFromBillingUnit(sum) : 0,
    dataNotReady: false,
    dayCount: count,
  };
}

export function isMoonshotAdminKey(apiKey: string): boolean {
  return apiKey.trim().startsWith("sk-admin-");
}


export const KIMI_CONSOLE_ORIGINS = [
  "https://platform.kimi.com",
  "https://platform.moonshot.cn",
  "https://platform.kimi.ai",
] as const;

export const KIMI_OFFICIAL_API_CN = "https://api.moonshot.cn";
export const KIMI_OFFICIAL_API_INTL = "https://api.moonshot.ai";

export type KimiPlatformSite = "cn" | "intl";

export interface KimiConsoleSession {
  origin: string;
  token: string;
  refreshToken?: string;
  organizationId?: string;
}

export class KimiConsoleAuthError extends Error {
  constructor(message = "控制台登录已失效，请重新打开并登录开放平台") {
    super(message);
    this.name = "KimiConsoleAuthError";
  }
}

export function detectKimiPlatformSite(originOrHost: string): KimiPlatformSite {
  const lower = originOrHost.toLowerCase();
  if (lower.includes("kimi.ai") || lower.includes("moonshot.ai")) {
    return "intl";
  }
  return "cn";
}

export function officialApiBaseForSite(site: KimiPlatformSite): string {
  return site === "intl" ? KIMI_OFFICIAL_API_INTL : KIMI_OFFICIAL_API_CN;
}

export function currencyForKimiSite(site: KimiPlatformSite): "CNY" | "USD" {
  return site === "intl" ? "USD" : "CNY";
}

export function consoleOriginsForSite(site: KimiPlatformSite, reportedOrigin?: string): string[] {
  if (site === "intl") {
    return ["https://platform.kimi.ai"];
  }
  const origins: string[] = [];
  const normalized = reportedOrigin?.replace(/\/$/, "");
  if (normalized && detectKimiPlatformSite(normalized) === "cn") {
    origins.push(normalized);
  }
  for (const origin of ["https://platform.kimi.com", "https://platform.moonshot.cn"] as const) {
    if (!origins.includes(origin)) {
      origins.push(origin);
    }
  }
  return origins;
}

export function kimiConsoleApiUrl(
  origin: string,
  endpoint: string,
  params: Record<string, string | number> = {},
): string {
  const url = new URL("/api", origin);
  url.searchParams.set("endpoint", endpoint);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** 控制台 localStorage 值可能被 JSON.stringify 包一层引号。 */
function parsedKimiStorageText(trimmed: string): string | false {
  if (!trimmed.startsWith("\"") && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return false;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed === "string" && parsed.trim()) {
      return parsed.trim();
    }
    if (typeof parsed === "number" && Number.isFinite(parsed)) {
      return String(parsed);
    }
    return false;
  } catch {
    return false;
  }
}

export function normalizeKimiLocalStorageValue(raw: string | null | undefined): string | undefined {
  if (raw == null) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = parsedKimiStorageText(trimmed);
  return parsed === false ? trimmed : parsed;
}

export function milliFenToYuan(value: number): number {
  return value / MOONSHOT_BILLING_UNITS_PER_YUAN;
}

export function isKimiConsoleUnauthorized(payload: unknown, status?: number): boolean {
  if (status === 401 || status === 403) {
    return true;
  }
  if (!isRecord(payload)) {
    return false;
  }
  return asNumber(payload.code) === 401;
}

/** 控制台 /api?endpoint=... 成功时为 { code: 0, data }；401 表示会话失效。 */
export function unwrapKimiConsoleData(payload: unknown, status?: number): unknown {
  if (isKimiConsoleUnauthorized(payload, status)) {
    throw new KimiConsoleAuthError();
  }
  if (isRecord(payload)) {
    const code = asNumber(payload.code);
    if (code !== undefined && code !== 0) {
      throw new Error(readErrorMessage(payload, "开放平台控制台接口返回错误"));
    }
    if (payload.data !== undefined) {
      return payload.data;
    }
  }
  return payload;
}

export function parseKimiConsoleRefresh(payload: unknown): { token?: string; refreshToken?: string } {
  const root = isRecord(payload) && payload.data !== undefined ? unwrapData(payload) : payload;
  return {
    token: firstString(root, ["token", "access_token", "accessToken"]),
    refreshToken: firstString(root, ["rtoken", "refresh_token", "refreshToken"]),
  };
}

function organizationList(root: unknown): unknown[] {
  return asArray(
    isRecord(root)
      ? (root.organizations ?? root.organization_list ?? root.orgs ?? root.organization)
      : undefined,
  );
}

function organizationIdFromEntry(org: unknown): string | undefined {
  if (typeof org === "string" && org.trim()) {
    return org.trim();
  }
  if (!isRecord(org)) {
    return undefined;
  }
  return firstString(org, ["organization.id", "organization_id", "org_id", "oid", "id"]);
}

function currentOrganizationId(root: unknown): string | undefined {
  return isRecord(root)
    ? firstString(root, ["currentOrganizationId", "current_organization_id", "oid"])
    : undefined;
}

export function parseKimiConsoleUserInfo(payload: unknown): { organizationIds: string[] } {
  const root = unwrapKimiConsoleData(payload);
  const organizationIds: string[] = [];
  for (const org of organizationList(root)) {
    const id = organizationIdFromEntry(org);
    if (id) {
      organizationIds.push(id);
    }
  }
  const current = currentOrganizationId(root);
  if (current && !organizationIds.includes(current)) {
    organizationIds.unshift(current);
  }
  return { organizationIds };
}

export interface KimiConsoleAccount extends MoonshotBalance {
  todayConsumeYuan?: number;
  holdAmountYuan?: number;
}

export function parseKimiOrganizationAccountInfo(payload: unknown): KimiConsoleAccount | undefined {
  const root = unwrapKimiConsoleData(payload);
  if (!isRecord(root)) {
    return undefined;
  }
  const cashUnits = firstNumber(root, ["cur", "cash", "cash_balance", "cashBalance"]);
  const voucherUnits = firstNumber(root, ["voucher_cur", "voucherCur", "voucher_balance", "voucherBalance"]);
  if (cashUnits === undefined && voucherUnits === undefined) {
    return undefined;
  }
  const cashBalance = milliFenToYuan(cashUnits ?? 0);
  const voucherBalance = milliFenToYuan(voucherUnits ?? 0);
  const todayUnits = firstNumber(root, ["today_consume", "todayConsume"]);
  const holdUnits = firstNumber(root, ["hold_amount", "holdAmount"]);
  return {
    cashBalance,
    voucherBalance,
    availableBalance: cashBalance + voucherBalance,
    todayConsumeYuan: todayUnits === undefined ? undefined : milliFenToYuan(todayUnits),
    holdAmountYuan: holdUnits === undefined ? undefined : milliFenToYuan(holdUnits),
  };
}

function billRowUnits(item: Record<string, unknown>): number | undefined {
  const recharge = firstNumber(item, ["recharge_fee", "rechargeFee"]);
  const voucher = firstNumber(item, ["voucher_fee", "voucherFee"]);
  if (recharge !== undefined || voucher !== undefined) {
    return (recharge ?? 0) + (voucher ?? 0);
  }
  return firstNumber(item, ["amount", "total", "total_amount", "consumption", "consumed"]);
}

function billItems(payload: unknown): Record<string, unknown>[] {
  const root = unwrapKimiConsoleData(payload);
  const raw = Array.isArray(root)
    ? root
    : isRecord(root)
      ? asArray(root.items ?? root.bills ?? root.list ?? root.data)
      : [];
  return raw.filter(isRecord);
}

export interface KimiConsoleBillSum {
  totalYuan: number;
  dayCount: number;
  dates: string[];
  fetched: true;
}

export function parseKimiOrganizationDailyBills(payload: unknown): KimiConsoleBillSum {
  const items = billItems(payload);
  let sum = 0;
  let count = 0;
  const dates: string[] = [];
  for (const item of items) {
    const units = billRowUnits(item);
    if (units === undefined) {
      continue;
    }
    sum += units;
    count += 1;
    const date = parseTimestamp(item.date ?? item.day ?? item.bill_date);
    if (date) {
      dates.push(toShanghaiDateString(date));
    }
  }
  return {
    totalYuan: milliFenToYuan(sum),
    dayCount: count,
    dates,
    fetched: true,
  };
}

export function parseKimiOrganizationMonthlyBills(
  payload: unknown,
  now: Date,
): { totalYuan: number; matched: boolean; fetched: true } {
  const items = billItems(payload);
  const nowParts = getShanghaiDateTime(now);
  for (const item of items) {
    const date = parseTimestamp(item.date ?? item.month ?? item.bill_date);
    if (!date) {
      continue;
    }
    const parts = getShanghaiDateTime(date);
    if (parts.year !== nowParts.year || parts.month !== nowParts.month) {
      continue;
    }
    const units = billRowUnits(item);
    if (units === undefined) {
      continue;
    }
    return { totalYuan: milliFenToYuan(units), matched: true, fetched: true };
  }
  return { totalYuan: 0, matched: false, fetched: true };
}

type KimiMonthSpendInput = {
  daily?: KimiConsoleBillSum;
  monthly?: { totalYuan: number; matched: boolean; fetched: boolean };
  todayConsumeYuan?: number;
  now: Date;
};

function monthSpendFromBills(input: KimiMonthSpendInput): number | undefined {
  if (input.daily?.fetched) {
    return input.daily.totalYuan;
  }
  if (input.monthly?.fetched && input.monthly.matched) {
    return input.monthly.totalYuan;
  }
  if (input.monthly?.fetched) {
    return 0;
  }
  return undefined;
}

function withTodayConsume(
  amount: number | undefined,
  input: KimiMonthSpendInput,
): { amount?: number; note?: string } {
  if (typeof input.todayConsumeYuan !== "number") {
    return { amount };
  }
  const today = toShanghaiDateString(input.now);
  if (input.daily?.dates.includes(today)) {
    return { amount };
  }
  return { amount: (amount ?? 0) + input.todayConsumeYuan, note: "含控制台今日实时消耗" };
}

export function resolveKimiConsoleMonthSpend(input: KimiMonthSpendInput): { amount?: number; note?: string } {
  return withTodayConsume(monthSpendFromBills(input), input);
}

/** 官方日账单：T 日数据通常在 T+1 日 07:00（北京时间）前出账。 */
export function kimiConsoleSpendCutoff(now: Date = new Date()): { lastCompleteDate: string; note: string } {
  const sh = getShanghaiDateTime(now);
  const todayStart = shanghaiLocalToDate(sh.year, sh.month, sh.day);
  const daysBack = sh.hour >= 7 ? 1 : 2;
  const lastComplete = new Date(todayStart.getTime() - daysBack * 24 * 60 * 60 * 1000);
  return {
    lastCompleteDate: toShanghaiDateString(lastComplete),
    note: `日账单数据截止 ${formatShanghaiShortDate(lastComplete)}；当日账单通常在次日 07:00（北京时间）前出账`,
  };
}
