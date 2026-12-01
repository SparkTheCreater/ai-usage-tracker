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
    let officialBalanceInfo: DeepSeekBalanceInfo | undefined;
    if (apiKey) {
      const balanceRes = await fetchJson("https://api.deepseek.com/user/balance", {
        headers: bearerHeaders(apiKey),
      });
      recordDiagnostic(diagnostics, "https://api.deepseek.com/user/balance", balanceRes);
      if (balanceRes.ok) {
        officialBalanceInfo = officialBalance(balanceRes.data);
      }
    }

    let consoleBalance: DeepSeekBalanceInfo | undefined;
    let consoleCost: number | undefined;
    let costFromConsole = false;
    let consoleUnauthorized = false;

    if (userToken) {
      try {
        const summaryRes = await fetchConsoleJson(DEEPSEEK_CONSOLE_SUMMARY_URL, userToken, diagnostics);
        const summaryStatus = readDeepSeekConsoleStatus(summaryRes.data, summaryRes.status);
        if (summaryStatus.unauthorized) {
          consoleUnauthorized = true;
        } else if (summaryStatus.ok) {
          consoleBalance = parseDeepSeekUserSummary(summaryRes.data);
        }
      } catch {
        diagnostics.push({ path: "console.get_user_summary.error", value: "request_failed" });
      }

      const costUrls = [deepSeekConsoleCostUrl(now), deepSeekConsoleLegacyCostUrl(now)];
      for (const costUrl of costUrls) {
        if (costFromConsole) {
          break;
        }
        try {
          const costRes = await fetchConsoleJson(costUrl, userToken, diagnostics);
          const costStatus = readDeepSeekConsoleStatus(costRes.data, costRes.status);
          if (costStatus.unauthorized) {
            consoleUnauthorized = true;
            continue;
          }
          if (!costStatus.ok) {
            continue;
          }
          const parsed = parseDeepSeekCost(costRes.data);
          if (parsed !== undefined) {
            consoleCost = parsed;
            costFromConsole = true;
          }
        } catch {
          diagnostics.push({ path: `${diagnosticName(costUrl)}.error`, value: "request_failed" });
        }
      }
    }

    const balance = officialBalanceInfo ?? consoleBalance;
    const balanceSource = officialBalanceInfo
      ? "official-api"
      : consoleBalance
        ? "console-session"
        : undefined;
    if (balance) {
      history = upsertDailySnapshot(history, toShanghaiDateString(now), balance.totalBalance);
    }

    const estimate =
      !costFromConsole && balance
        ? estimatePeriodSpend(
            history,
            toShanghaiDateString(new Date(period.start)),
            toShanghaiDateString(new Date(period.end)),
          )
        : undefined;

    return {
      card: presentDeepSeekUsage({
        hasApiKey: Boolean(apiKey),
        hasUserToken: Boolean(userToken),
        balance,
        balanceSource,
        cost: consoleCost,
        costFromConsole,
        spendSource: costFromConsole ? "console-session" : undefined,
        estimate,
        period,
        now,
        consoleUnauthorized,
        diagnostics: diagnostics.length > 0 ? diagnostics : undefined,
      }),
      history,
    };
  } catch (error) {
    return {
      card: withUpdatedAt(
        errorCard("deepseek", error instanceof Error ? error.message : "读取 DeepSeek 用量失败", {
          period,
          diagnostics,
        }),
        now,
      ),
      history,
    };
  }
}
