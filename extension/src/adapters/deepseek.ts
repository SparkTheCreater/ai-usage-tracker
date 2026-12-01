import {
  createCalendarMonthPeriod,
  errorCard,
  estimatePeriodSpend,
  makeCard,
  notConfiguredCard,
  parseDeepSeekBalance,
  parseDeepSeekCost,
  pickPreferredBalance,
  toShanghaiDateString,
  upsertDailySnapshot,
  withUpdatedAt,
  type BalanceSnapshot,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { bearerHeaders, fetchJson, statusMessage } from "../http.js";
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

export async function collectDeepSeek(
  input: DeepSeekCollectInput,
): Promise<DeepSeekCollectResult> {
  const now = input.now ?? new Date();
  const period = createCalendarMonthPeriod(now);

  if (!input.apiKey.trim()) {
    return {
      card: withUpdatedAt(
        notConfiguredCard("deepseek", "请在设置中填写 DeepSeek API Key"),
        now,
      ),
      history: input.history,
    };
  }

  try {
    const balanceRes = await fetchJson("https://api.deepseek.com/user/balance", {
      headers: bearerHeaders(input.apiKey),
    });
    if (!balanceRes.ok) {
      return {
        card: withUpdatedAt(
          errorCard(
            "deepseek",
            statusMessage(balanceRes.status, "读取 DeepSeek 余额失败"),
            { period },
          ),
          now,
        ),
        history: input.history,
      };
    }

    const infos = parseDeepSeekBalance(balanceRes.data);
    const preferred = pickPreferredBalance(infos);
    if (!preferred) {
      return {
        card: withUpdatedAt(
          errorCard("deepseek", "余额响应中没有可用的 balance_infos", { period }),
          now,
        ),
        history: input.history,
      };
    }

    const history = upsertDailySnapshot(
      input.history,
      toShanghaiDateString(now),
      preferred.totalBalance,
    );

    let spendValue: number | undefined;
    let estimated = false;
    let spendNote: string | undefined;
    let status: ProviderCard["status"] = "ok";
    let message: string | undefined;

    const userToken = await loadDeepseekUserToken();
    const start = Math.floor(new Date(period.start).getTime() / 1000);
    const end = Math.floor(new Date(period.end).getTime() / 1000);

    if (userToken) {
      const costUrl = `https://platform.deepseek.com/api/v0/usage/by_api_key/cost?start=${start}&end=${end}&tz=28800`;
      const costRes = await fetchJson(costUrl, {
        headers: bearerHeaders(userToken),
      });
      if (costRes.ok) {
        spendValue = parseDeepSeekCost(costRes.data);
        if (spendValue === undefined) {
          status = "degraded";
          message = "已取得控制台响应，但未能解析本月花费";
        }
      } else {
        message = "控制台花费接口读取失败，已改用余额快照估算";
      }
    } else {
      message = "未登录控制台（platform.deepseek.com），已改用余额快照估算";
    }

    if (spendValue === undefined) {
      const estimate = estimatePeriodSpend(
        history,
        toShanghaiDateString(new Date(period.start)),
        toShanghaiDateString(new Date(period.end)),
      );
      estimated = true;
      status = estimate.amount === null ? "degraded" : "estimated";
      spendValue = estimate.amount ?? undefined;
      spendNote = estimate.warning;
      if (!message) {
        message = estimate.warning;
      } else if (estimate.warning) {
        message = `${message}。${estimate.warning}`;
      }
    }

    return {
      card: withUpdatedAt(
        makeCard("deepseek", {
          status,
          period,
          message,
          metrics: [
            {
              id: "balance",
              label: "余额",
              kind: "balance",
              value: preferred.totalBalance,
              unit: preferred.currency,
              note:
                preferred.grantedBalance || preferred.toppedUpBalance
                  ? `赠送 ${preferred.grantedBalance} / 充值 ${preferred.toppedUpBalance}`
                  : undefined,
            },
            {
              id: "spend",
              label: "本月花费",
              kind: "spend",
              value: spendValue,
              unit: preferred.currency,
              estimated,
              note: spendNote,
              text: spendValue === undefined ? "暂无数据" : undefined,
            },
          ],
        }),
        now,
      ),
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
      history: input.history,
    };
  }
}
