import {
  consoleOriginsForSite,
  createCalendarMonthPeriod,
  detectKimiPlatformSite,
  errorCard,
  estimatePeriodSpend,
  isMoonshotAdminKey,
  kimiConsoleApiUrl,
  kimiConsoleSpendCutoff,
  officialApiBaseForSite,
  parseKimiConsoleRefresh,
  parseKimiConsoleUserInfo,
  parseKimiOrganizationAccountInfo,
  parseKimiOrganizationDailyBills,
  parseKimiOrganizationMonthlyBills,
  parseMoonshotBalance,
  parseMoonshotDailyBills,
  presentMoonshotUsage,
  resolveKimiConsoleMonthSpend,
  toShanghaiDateString,
  upsertDailySnapshot,
  withUpdatedAt,
  type BalanceSnapshot,
  type KimiConsoleAccount,
  type KimiConsoleSession,
  type KimiPlatformSite,
  type MoonshotBalance,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { bearerHeaders, fetchJson, statusMessage, type JsonResponse } from "../http.js";
import { loadKimiConsoleSession, saveKimiConsoleSession } from "../storage.js";

export interface MoonshotCollectInput {
  apiKey: string;
  history: BalanceSnapshot[];
  now?: Date;
  session?: KimiConsoleSession | null;
}

export interface MoonshotCollectResult {
  card: ProviderCard;
  history: BalanceSnapshot[];
}

interface OfficialBalanceResult {
  balance?: MoonshotBalance;
  site?: KimiPlatformSite;
  error?: string;
}

interface ConsoleCollectResult {
  account?: KimiConsoleAccount;
  spendYuan?: number;
  spendNote?: string;
  origin?: string;
  error?: string;
}

function hasSessionToken(session?: KimiConsoleSession | null): session is KimiConsoleSession {
  return Boolean(session && session.token);
}

function officialBalanceSiteOrder(preferredSite?: KimiPlatformSite): KimiPlatformSite[] {
  const order: KimiPlatformSite[] =
    preferredSite === "intl" ? ["intl", "cn"] : preferredSite === "cn" ? ["cn"] : ["cn", "intl"];
  // 有控制台登录站点时，只打对应官方 API，避免国内/国际 Key 混用导致 401。
  if (preferredSite) {
    order.splice(0, order.length, preferredSite);
  }
  return order;
}

function officialBalanceFailure(
  lastAuthError: boolean,
  preferredSite: KimiPlatformSite | undefined,
  lastError?: string,
): OfficialBalanceResult {
  if (lastAuthError && preferredSite) {
    return {
      error:
        "API Key 与当前登录的开放平台站点不匹配（国内站 api.moonshot.cn，国际站 api.moonshot.ai）",
    };
  }
  return { error: lastError };
}

async function fetchOfficialBalance(
  apiKey: string,
  preferredSite?: KimiPlatformSite,
): Promise<OfficialBalanceResult> {
  const order = officialBalanceSiteOrder(preferredSite);
  let lastAuthError = false;
  let lastError: string | undefined;
  for (const site of order) {
    const base = officialApiBaseForSite(site);
    const response = await fetchJson(`${base}/v1/users/me/balance`, {
      headers: bearerHeaders(apiKey),
    });
    if (response.ok) {
      return { balance: parseMoonshotBalance(response.data), site };
    }
    lastError = statusMessage(response.status, "读取 Kimi 开放平台余额失败");
    if (response.status === 401 || response.status === 403) {
      lastAuthError = true;
      continue;
    }
    break;
  }
  return officialBalanceFailure(lastAuthError, preferredSite, lastError);
}

async function fetchOfficialDailyBills(
  apiKey: string,
  site: KimiPlatformSite,
  startMs: number,
  endMs: number,
): Promise<{ totalYuan?: number; message?: string }> {
  const base = officialApiBaseForSite(site);
  const response = await fetchJson(
    `${base}/v1/admin/organizations/billings/daily_bills?start=${startMs}&end=${endMs}`,
    { headers: bearerHeaders(apiKey) },
  );
  const bills = parseMoonshotDailyBills(response.data, response.status);
  if (bills.dataNotReady) {
    return { message: bills.message };
  }
  if (response.ok) {
    return { totalYuan: bills.totalYuan ?? undefined };
  }
  return { message: "官方日账单接口读取失败" };
}

function isConsoleUnauthorized(response: JsonResponse): boolean {
  return (
    response.status === 401 ||
    response.status === 403 ||
    (typeof response.data === "object" &&
      response.data !== null &&
      "code" in response.data &&
      Number((response.data as { code?: unknown }).code) === 401)
  );
}

async function refreshConsoleSession(
  session: KimiConsoleSession,
  origin: string,
): Promise<boolean> {
  const refresh = await fetchJson(kimiConsoleApiUrl(origin, "refreshToken"), {
    headers: {
      "Msh-Authorization": session.refreshToken ?? "",
      Accept: "application/json",
    },
  });
  const tokens = parseKimiConsoleRefresh(refresh.data);
  if (!tokens.token) {
    return false;
  }
  session.token = tokens.token;
  session.refreshToken = tokens.refreshToken ?? session.refreshToken;
  session.origin = origin;
  await saveKimiConsoleSession(session);
  return true;
}

async function requestConsole(
  session: KimiConsoleSession,
  origin: string,
  endpoint: string,
  params: Record<string, string | number> = {},
  retried = false,
): Promise<JsonResponse & { unauthorized: boolean }> {
  const response = await fetchJson(kimiConsoleApiUrl(origin, endpoint, params), {
    headers: bearerHeaders(session.token),
  });
  const unauthorized = isConsoleUnauthorized(response);
  if (unauthorized && session.refreshToken && !retried) {
    if (await refreshConsoleSession(session, origin)) {
      return requestConsole(session, origin, endpoint, params, true);
    }
  }
  return { ...response, unauthorized };
}

function consoleUserInfoError(userRes: JsonResponse & { unauthorized: boolean }): string | undefined {
  if (userRes.unauthorized) {
    return "控制台登录已失效，请重新打开并登录 platform.kimi.com 或 platform.moonshot.cn";
  }
  if (!userRes.ok && userRes.status >= 500) {
    return "开放平台控制台暂时不可用，请稍后重试";
  }
  return undefined;
}

async function fetchConsoleBills(
  session: KimiConsoleSession,
  origin: string,
  oid: string,
  startMs: number,
  endMs: number,
  now: Date,
): Promise<{
  daily?: ReturnType<typeof parseKimiOrganizationDailyBills>;
  monthly?: ReturnType<typeof parseKimiOrganizationMonthlyBills>;
}> {
  let daily: ReturnType<typeof parseKimiOrganizationDailyBills> | undefined;
  let monthly: ReturnType<typeof parseKimiOrganizationMonthlyBills> | undefined;
  try {
    const dailyRes = await requestConsole(session, origin, "organizationDailyBills", {
      oid,
      start: startMs,
      end: endMs,
    });
    if (dailyRes.ok && !dailyRes.unauthorized) {
      daily = parseKimiOrganizationDailyBills(dailyRes.data);
    }
  } catch {
    // 日账单失败时再试月账单
  }
  try {
    const monthlyRes = await requestConsole(session, origin, "organizationMonthlyBills", { oid });
    if (monthlyRes.ok && !monthlyRes.unauthorized) {
      monthly = parseKimiOrganizationMonthlyBills(monthlyRes.data, now);
    }
  } catch {
    // 月账单可选
  }
  return { daily, monthly };
}

type ConsoleOriginAttempt =
  | { ok: true; result: ConsoleCollectResult }
  | { ok: false; lastError: string };

async function tryCollectFromOrigin(
  session: KimiConsoleSession,
  origin: string,
  startMs: number,
  endMs: number,
  now: Date,
): Promise<ConsoleOriginAttempt> {
  const userRes = await requestConsole(session, origin, "userInfo");
  const userError = consoleUserInfoError(userRes);
  if (userError) {
    return { ok: false, lastError: userError };
  }

  const info = parseKimiConsoleUserInfo(userRes.data);
  const oid = session.organizationId || info.organizationIds[0];
  if (!oid) {
    return { ok: false, lastError: "未能识别开放平台组织，请在控制台确认已登录后再刷新" };
  }

  const accountRes = await requestConsole(session, origin, "organizationAccountInfo", { oid });
  const account = accountRes.unauthorized ? undefined : parseKimiOrganizationAccountInfo(accountRes.data);
  const bills = await fetchConsoleBills(session, origin, oid, startMs, endMs, now);
  const resolved = resolveKimiConsoleMonthSpend({
    daily: bills.daily,
    monthly: bills.monthly,
    todayConsumeYuan: account?.todayConsumeYuan,
    now,
  });

  if (account || resolved.amount !== undefined) {
    session.origin = origin;
    session.organizationId = oid;
    await saveKimiConsoleSession(session);
    return {
      ok: true,
      result: {
        account,
        spendYuan: resolved.amount,
        spendNote: resolved.note,
        origin,
      },
    };
  }
  return { ok: false, lastError: "已登录开放平台，但未能解析余额或本月花费" };
}

async function collectFromConsole(
  session: KimiConsoleSession,
  startMs: number,
  endMs: number,
  now: Date,
): Promise<ConsoleCollectResult> {
  const origins = consoleOriginsForSite(detectKimiPlatformSite(session.origin), session.origin);
  let lastError: string | undefined;

  for (const origin of origins) {
    try {
      const attempt = await tryCollectFromOrigin(session, origin, startMs, endMs, now);
      if (attempt.ok) {
        return attempt.result;
      }
      lastError = attempt.lastError;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "读取开放平台控制台失败";
    }
  }

  return {
    error:
      lastError ??
      "请先打开并登录 platform.kimi.com 或 platform.moonshot.cn（国际站为 platform.kimi.ai）",
  };
}

function resolveMoonshotSite(
  official: OfficialBalanceResult,
  consoleResult: ConsoleCollectResult,
  sessionSite?: KimiPlatformSite,
): KimiPlatformSite | undefined {
  return official.site ?? (consoleResult.origin ? detectKimiPlatformSite(consoleResult.origin) : sessionSite);
}

function resolveMoonshotBalanceSource(
  official: OfficialBalanceResult,
  consoleResult: ConsoleCollectResult,
): "official-api" | "console-session" | undefined {
  return official.balance ? "official-api" : consoleResult.account ? "console-session" : undefined;
}

type MoonshotSpendState = {
  spendYuan?: number;
  spendSource?: "console-session" | "admin-daily-bills" | "balance-estimate";
  spendEstimated: boolean;
  spendNote?: string;
  cutoffNote?: string;
  messages: string[];
};

async function spendFromAdminBills(
  apiKey: string,
  site: KimiPlatformSite | undefined,
  startMs: number,
  endMs: number,
  now: Date,
  messages: string[],
): Promise<Pick<MoonshotSpendState, "spendYuan" | "spendSource" | "cutoffNote">> {
  const bills = await fetchOfficialDailyBills(apiKey, site ?? "cn", startMs, endMs);
  if (bills.totalYuan !== undefined) {
    return {
      spendYuan: bills.totalYuan,
      spendSource: "admin-daily-bills",
      cutoffNote: kimiConsoleSpendCutoff(now).note,
    };
  }
  if (bills.message) {
    messages.push(bills.message);
  }
  return {};
}

function spendFromBalanceEstimate(
  history: MoonshotCollectInput["history"],
  period: ReturnType<typeof createCalendarMonthPeriod>,
  session: KimiConsoleSession | null | undefined,
  consoleResult: ConsoleCollectResult,
  spendNote: string | undefined,
  messages: string[],
): Pick<MoonshotSpendState, "spendYuan" | "spendSource" | "spendEstimated" | "spendNote"> {
  const estimate = estimatePeriodSpend(
    history,
    toShanghaiDateString(new Date(period.start)),
    toShanghaiDateString(new Date(period.end)),
  );
  if (!hasSessionToken(session)) {
    messages.push(
      "个人 API Key 无法读取官方月消费，请登录开放平台控制台以获取本月花费；目前已用余额快照估算",
    );
  } else if (consoleResult.error) {
    messages.push(consoleResult.error);
  }
  if (estimate.warning) {
    messages.push(estimate.warning);
  }
  return {
    spendYuan: estimate.amount ?? undefined,
    spendSource: "balance-estimate",
    spendEstimated: true,
    spendNote: estimate.warning ?? spendNote,
  };
}

function appendMoonshotSourceErrors(
  messages: string[],
  official: OfficialBalanceResult,
  consoleResult: ConsoleCollectResult,
  spendYuan: number | undefined,
): void {
  if (spendYuan === undefined && official.error) {
    messages.push(official.error);
  } else if (spendYuan === undefined && consoleResult.error) {
    messages.push(consoleResult.error);
  }
  if (official.error && official.balance === undefined && consoleResult.account) {
    messages.push(official.error);
  }
}

async function resolveMoonshotSpend(input: {
  apiKey: string;
  official: OfficialBalanceResult;
  consoleResult: ConsoleCollectResult;
  session: KimiConsoleSession | null | undefined;
  balance: OfficialBalanceResult["balance"] | ConsoleCollectResult["account"];
  site?: KimiPlatformSite;
  period: ReturnType<typeof createCalendarMonthPeriod>;
  history: MoonshotCollectInput["history"];
  now: Date;
  startMs: number;
  endMs: number;
}): Promise<MoonshotSpendState> {
  const messages: string[] = [];
  let spendYuan = input.consoleResult.spendYuan;
  let spendSource: MoonshotSpendState["spendSource"];
  let spendEstimated = false;
  let spendNote = input.consoleResult.spendNote;
  let cutoffNote: string | undefined;

  if (spendYuan !== undefined) {
    spendSource = "console-session";
    cutoffNote = kimiConsoleSpendCutoff(input.now).note;
  } else if (input.apiKey && isMoonshotAdminKey(input.apiKey)) {
    const admin = await spendFromAdminBills(
      input.apiKey,
      input.site,
      input.startMs,
      input.endMs,
      input.now,
      messages,
    );
    spendYuan = admin.spendYuan;
    spendSource = admin.spendSource;
    cutoffNote = admin.cutoffNote;
  }

  if (spendYuan === undefined && input.balance) {
    const estimated = spendFromBalanceEstimate(
      input.history,
      input.period,
      input.session,
      input.consoleResult,
      spendNote,
      messages,
    );
    spendYuan = estimated.spendYuan;
    spendSource = estimated.spendSource;
    spendEstimated = estimated.spendEstimated ?? false;
    spendNote = estimated.spendNote;
  } else {
    appendMoonshotSourceErrors(messages, input.official, input.consoleResult, spendYuan);
  }
  return { spendYuan, spendSource, spendEstimated, spendNote, cutoffNote, messages };
}

async function loadMoonshotSession(
  input: MoonshotCollectInput,
): Promise<KimiConsoleSession | null | undefined> {
  return input.session === undefined ? await loadKimiConsoleSession() : input.session;
}

async function collectMoonshotSources(
  apiKey: string,
  session: KimiConsoleSession | null | undefined,
  sessionSite: KimiPlatformSite | undefined,
  startMs: number,
  endMs: number,
  now: Date,
): Promise<{ official: OfficialBalanceResult; consoleResult: ConsoleCollectResult; balance?: MoonshotBalance | KimiConsoleAccount }> {
  const official = apiKey ? await fetchOfficialBalance(apiKey, sessionSite) : {};
  const consoleResult = hasSessionToken(session)
    ? await collectFromConsole(session, startMs, endMs, now)
    : {};
  return { official, consoleResult, balance: official.balance ?? consoleResult.account };
}

function joinedMoonshotMessages(messages: string[]): string | undefined {
  return messages.length > 0 ? messages.join("。") : undefined;
}

function moonshotFailureCard(error: unknown, period: ReturnType<typeof createCalendarMonthPeriod>, now: Date): ProviderCard {
  return withUpdatedAt(
    errorCard("moonshot", error instanceof Error ? error.message : "读取 Kimi 开放平台用量失败", { period }),
    now,
  );
}

export async function collectMoonshot(input: MoonshotCollectInput): Promise<MoonshotCollectResult> {
  const now = input.now ?? new Date();
  const period = createCalendarMonthPeriod(now);
  const startMs = new Date(period.start).getTime();
  const endMs = new Date(period.end).getTime();
  const apiKey = input.apiKey.trim();
  const session = await loadMoonshotSession(input);
  let history = input.history;

  if (!apiKey && !hasSessionToken(session)) {
    return {
      card: presentMoonshotUsage({
        hasApiKey: false,
        hasConsoleSession: false,
        period,
        now,
      }),
      history,
    };
  }

  try {
    const sessionSite = hasSessionToken(session) ? detectKimiPlatformSite(session.origin) : undefined;
    const { official, consoleResult, balance } = await collectMoonshotSources(
      apiKey,
      session,
      sessionSite,
      startMs,
      endMs,
      now,
    );
    const site = resolveMoonshotSite(official, consoleResult, sessionSite);
    const balanceSource = resolveMoonshotBalanceSource(official, consoleResult);
    if (balance) {
      history = upsertDailySnapshot(history, toShanghaiDateString(now), balance.availableBalance);
    }
    const spend = await resolveMoonshotSpend({
      apiKey,
      official,
      consoleResult,
      session,
      balance,
      site,
      period,
      history,
      now,
      startMs,
      endMs,
    });
    return {
      card: presentMoonshotUsage({
        hasApiKey: Boolean(apiKey),
        hasConsoleSession: hasSessionToken(session),
        period,
        now,
        site,
        balance,
        balanceSource,
        spendYuan: spend.spendYuan,
        spendSource: spend.spendSource,
        spendEstimated: spend.spendEstimated,
        spendNote: spend.spendNote,
        cutoffNote: spend.cutoffNote,
        message: joinedMoonshotMessages(spend.messages),
      }),
      history,
    };
  } catch (error) {
    return { card: moonshotFailureCard(error, period, now), history };
  }
}
