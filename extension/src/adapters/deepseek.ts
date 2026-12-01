import {
  createCalendarMonthPeriod,
  errorCard,
  estimatePeriodSpend,
  parseDeepSeekBalance,
  parseDeepSeekCost,
  pickPreferredBalance,
  presentDeepSeekUsage,
  toShanghaiDateString,
  upsertDailySnapshot,
  withUpdatedAt,
  type BalanceSnapshot,
  type DeepSeekBalanceInfo,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { bearerHeaders, fetchJson } from "../http.js";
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

const CONSOLE_BALANCE_URLS = [
  "https://platform.deepseek.com/api/v0/users/balance",
  "https://platform.deepseek.com/api/v0/user/balance",
  "https://platform.deepseek.com/api/v0/billing/balance",
];

function parseAnyBalance(payload: unknown): DeepSeekBalanceInfo | undefined {
  return pickPreferredBalance(parseDeepSeekBalance(payload));
}

async function fetchConsoleBalance(userToken: string): Promise<DeepSeekBalanceInfo | undefined> {
  for (const url of CONSOLE_BALANCE_URLS) {
    try {
      const response = await fetchJson(url, { headers: bearerHeaders(userToken) });
      if (!response.ok) {
        continue;
      }
      const parsed = parseAnyBalance(response.data);
      if (parsed) {
        return parsed;
      }
    } catch {
      // 继续尝试下一个控制台余额接口
    }
  }
  return undefined;
}

export async function collectDeepSeek(
  input: DeepSeekCollectInput,
): Promise<DeepSeekCollectResult> {
  const now = input.now ?? new Date();
  const period = createCalendarMonthPeriod(now);
  const apiKey = input.apiKey.trim();
  const userToken = await loadDeepseekUserToken();
  let history = input.history;

  if (!apiKey && !userToken) {
    return {
      card: withUpdatedAt(
        presentDeepSeekUsage({
          hasApiKey: false,
          hasUserToken: false,
          period,
          now,
        }),
        now,
      ),
      history,
    };
  }

  try {
    let officialBalance: DeepSeekBalanceInfo | undefined;
    if (apiKey) {
      const balanceRes = await fetchJson("https://api.deepseek.com/user/balance", {
        headers: bearerHeaders(apiKey),
      });
      if (balanceRes.ok) {
        officialBalance = parseAnyBalance(balanceRes.data);
      }
    }

    let consoleBalance: DeepSeekBalanceInfo | undefined;
    let consoleCost: number | undefined;
    let costFromConsole = false;
    if (userToken) {
      const start = Math.floor(new Date(period.start).getTime() / 1000);
      const end = Math.floor(new Date(period.end).getTime() / 1000);
      const costUrl = `https://platform.deepseek.com/api/v0/usage/by_api_key/cost?start=${start}&end=${end}&tz=28800`;
      try {
        const costRes = await fetchJson(costUrl, { headers: bearerHeaders(userToken) });
        if (costRes.ok) {
          consoleCost = parseDeepSeekCost(costRes.data);
          costFromConsole = consoleCost !== undefined;
        }
      } catch {
        // 控制台花费失败时再走估算
      }
      consoleBalance = await fetchConsoleBalance(userToken);
    }

    const balance = officialBalance ?? consoleBalance;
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
        cost: consoleCost,
        costFromConsole,
        estimate,
        period,
        now,
      }),
      history,
    };
  } catch (error) {
    return {
      card: withUpdatedAt(
        errorCard("deepseek", error instanceof Error ? error.message : "读取 DeepSeek 用量失败", {
          period,
        }),
        now,
      ),
      history,
    };
  }
}

