import {
  createCalendarMonthPeriod,
  deepSeekConsoleCostUrl,
  deepSeekConsoleLegacyCostUrl,
  DEEPSEEK_CONSOLE_SUMMARY_URL,
  errorCard,
  estimatePeriodSpend,
  parseDeepSeekBalance,
  parseDeepSeekCost,
  parseDeepSeekUserSummary,
  pickPreferredBalance,
  presentDeepSeekUsage,
  readDeepSeekConsoleStatus,
  toShanghaiDateString,
  upsertDailySnapshot,
  withUpdatedAt,
  type BalanceSnapshot,
  type DeepSeekBalanceInfo,
  type DiagnosticField,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { bearerHeaders, fetchJson, type JsonResponse } from "../http.js";
import { loadDeepseekUserToken } from "../storage.js";

export interface DeepSeekCollectInput {
  apiKey: string;
  history: BalanceSnapshot[];
  now?: Date;
}

export interface DeepSeekCollectResult {
  card: ProviderCard;
  history: BalanceSnapshot[];
}

function officialBalance(payload: unknown): DeepSeekBalanceInfo | undefined {
  return pickPreferredBalance(parseDeepSeekBalance(payload));
}

function consoleHeaders(token: string): Headers {
  const headers = bearerHeaders(token);
  headers.set("x-client-platform", "web");
  headers.set("x-app-version", "1.0.0");
  return headers;
}

function diagnosticName(url: string): string {
  if (url.includes("get_user_summary")) {
    return "console.get_user_summary";
  }
  if (url.includes("by_api_key/cost")) {
    return "console.by_api_key_cost";
  }
  if (url.includes("/usage/cost")) {
    return "console.usage_cost";
  }
  if (url.includes("api.deepseek.com")) {
    return "official.user_balance";
  }
  return "console.request";
}

function recordDiagnostic(diagnostics: DiagnosticField[], url: string, response: JsonResponse): void {
  const name = diagnosticName(url);
  diagnostics.push({ path: `${name}.status`, value: response.status });
  const status = readDeepSeekConsoleStatus(response.data, response.status);
  if (status.code !== undefined) {
    diagnostics.push({ path: `${name}.code`, value: status.code });
  }
  if (status.bizCode !== undefined) {
    diagnostics.push({ path: `${name}.biz_code`, value: status.bizCode });
  }
  if (status.message && status.message.length <= 80) {
    diagnostics.push({ path: `${name}.msg`, value: status.message });
  }
}

async function fetchConsoleJson(
  url: string,
  token: string,
  diagnostics: DiagnosticField[],
): Promise<JsonResponse> {
  const response = await fetchJson(url, { headers: consoleHeaders(token) });
  recordDiagnostic(diagnostics, url, response);
  return response;
}

async function fetchOfficialDeepSeekBalance(
  apiKey: string,
  diagnostics: DiagnosticField[],
): Promise<DeepSeekBalanceInfo | undefined> {
  const url = "https://api.deepseek.com/user/balance";
  const balanceRes = await fetchJson(url, { headers: bearerHeaders(apiKey) });
  recordDiagnostic(diagnostics, url, balanceRes);
  return balanceRes.ok ? officialBalance(balanceRes.data) : undefined;
}

async function fetchConsoleDeepSeekBalance(
  userToken: string,
  diagnostics: DiagnosticField[],
): Promise<{ balance?: DeepSeekBalanceInfo; unauthorized: boolean }> {
  try {
    const summaryRes = await fetchConsoleJson(DEEPSEEK_CONSOLE_SUMMARY_URL, userToken, diagnostics);
    const summaryStatus = readDeepSeekConsoleStatus(summaryRes.data, summaryRes.status);
    if (summaryStatus.unauthorized) {
      return { unauthorized: true };
    }
    if (summaryStatus.ok) {
      return { balance: parseDeepSeekUserSummary(summaryRes.data), unauthorized: false };
    }
    return { unauthorized: false };
  } catch {
    diagnostics.push({ path: "console.get_user_summary.error", value: "request_failed" });
    return { unauthorized: false };
  }
}

async function fetchConsoleDeepSeekCost(
  userToken: string,
  now: Date,
  diagnostics: DiagnosticField[],
): Promise<{ cost?: number; fromConsole: boolean; unauthorized: boolean }> {
  let unauthorized = false;
  for (const costUrl of [deepSeekConsoleCostUrl(now), deepSeekConsoleLegacyCostUrl(now)]) {
    try {
      const costRes = await fetchConsoleJson(costUrl, userToken, diagnostics);
      const costStatus = readDeepSeekConsoleStatus(costRes.data, costRes.status);
      if (costStatus.unauthorized) {
        unauthorized = true;
        continue;
      }
      if (!costStatus.ok) {
        continue;
      }
      const parsed = parseDeepSeekCost(costRes.data);
      if (parsed !== undefined) {
        return { cost: parsed, fromConsole: true, unauthorized };
      }
    } catch {
      diagnostics.push({ path: `${diagnosticName(costUrl)}.error`, value: "request_failed" });
    }
  }
  return { fromConsole: false, unauthorized };
}

async function collectDeepSeekConsole(
  userToken: string,
  now: Date,
  diagnostics: DiagnosticField[],
): Promise<{
  balance?: DeepSeekBalanceInfo;
  cost?: number;
  costFromConsole: boolean;
  unauthorized: boolean;
}> {
  const summary = await fetchConsoleDeepSeekBalance(userToken, diagnostics);
  const cost = await fetchConsoleDeepSeekCost(userToken, now, diagnostics);
  return {
    balance: summary.balance,
    cost: cost.cost,
    costFromConsole: cost.fromConsole,
    unauthorized: summary.unauthorized || cost.unauthorized,
  };
}

function deepSeekBalanceSource(
  official?: DeepSeekBalanceInfo,
  consoleBalance?: DeepSeekBalanceInfo,
): "official-api" | "console-session" | undefined {
  return official ? "official-api" : consoleBalance ? "console-session" : undefined;
}

function deepSeekFailureCard(
  error: unknown,
  period: ReturnType<typeof createCalendarMonthPeriod>,
  diagnostics: DiagnosticField[],
  now: Date,
): ProviderCard {
  return withUpdatedAt(
    errorCard("deepseek", error instanceof Error ? error.message : "读取 DeepSeek 用量失败", {
      period,
      diagnostics,
    }),
    now,
  );
}

type DeepSeekConsoleUsage = {
  balance?: DeepSeekBalanceInfo;
  cost?: number;
  costFromConsole: boolean;
  unauthorized: boolean;
};

async function loadDeepSeekSources(
  apiKey: string,
  userToken: string | undefined,
  now: Date,
  diagnostics: DiagnosticField[],
): Promise<{ official?: DeepSeekBalanceInfo; consoleUsage: DeepSeekConsoleUsage; balance?: DeepSeekBalanceInfo }> {
  const official = apiKey ? await fetchOfficialDeepSeekBalance(apiKey, diagnostics) : undefined;
  const consoleUsage = userToken
    ? await collectDeepSeekConsole(userToken, now, diagnostics)
    : { costFromConsole: false, unauthorized: false };
  return { official, consoleUsage, balance: official ?? consoleUsage.balance };
}

function deepSeekSpendEstimate(
  costFromConsole: boolean,
  balance: DeepSeekBalanceInfo | undefined,
  history: BalanceSnapshot[],
  period: ReturnType<typeof createCalendarMonthPeriod>,
) {
  if (costFromConsole || !balance) {
    return undefined;
  }
  return estimatePeriodSpend(
    history,
    toShanghaiDateString(new Date(period.start)),
    toShanghaiDateString(new Date(period.end)),
  );
}

export async function collectDeepSeek(
  input: DeepSeekCollectInput,
): Promise<DeepSeekCollectResult> {
  const now = input.now ?? new Date();
  const period = createCalendarMonthPeriod(now);
  const apiKey = input.apiKey.trim();
  const userToken = await loadDeepseekUserToken();
  let history = input.history;
  const diagnostics: DiagnosticField[] = [];

  if (!apiKey && !userToken) {
    return {
      card: presentDeepSeekUsage({
        hasApiKey: false,
        hasUserToken: false,
        period,
        now,
      }),
      history,
    };
  }

  try {
    const sources = await loadDeepSeekSources(apiKey, userToken, now, diagnostics);
    if (sources.balance) {
      history = upsertDailySnapshot(history, toShanghaiDateString(now), sources.balance.totalBalance);
    }
    return {
      card: presentDeepSeekUsage({
        hasApiKey: Boolean(apiKey),
        hasUserToken: Boolean(userToken),
        balance: sources.balance,
        balanceSource: deepSeekBalanceSource(sources.official, sources.consoleUsage.balance),
        cost: sources.consoleUsage.cost,
        costFromConsole: sources.consoleUsage.costFromConsole,
        spendSource: sources.consoleUsage.costFromConsole ? "console-session" : undefined,
        estimate: deepSeekSpendEstimate(
          sources.consoleUsage.costFromConsole,
          sources.balance,
          history,
          period,
        ),
        period,
        now,
        consoleUnauthorized: sources.consoleUsage.unauthorized,
        diagnostics: diagnostics.length > 0 ? diagnostics : undefined,
      }),
      history,
    };
  } catch (error) {
    return { card: deepSeekFailureCard(error, period, diagnostics, now), history };
  }
}
