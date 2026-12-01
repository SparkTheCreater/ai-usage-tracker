import {
  createCalendarMonthPeriod,
  errorCard,
  estimatePeriodSpend,
  isMoonshotAdminKey,
  makeCard,
  MOONSHOT_NOT_CONFIGURED_MESSAGE,
  notConfiguredCard,
  parseMoonshotBalance,
  parseMoonshotDailyBills,
  toShanghaiDateString,
  upsertDailySnapshot,
  withUpdatedAt,
  type BalanceSnapshot,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { bearerHeaders, fetchJson, statusMessage } from "../http.js";

export interface MoonshotCollectInput {
  apiKey: string;
  history: BalanceSnapshot[];
  now?: Date;
}

export interface MoonshotCollectResult {
  card: ProviderCard;
  history: BalanceSnapshot[];
}

export async function collectMoonshot(
  input: MoonshotCollectInput,
): Promise<MoonshotCollectResult> {
  const now = input.now ?? new Date();
  const period = createCalendarMonthPeriod(now);

  if (!input.apiKey.trim()) {
    return {
      card: withUpdatedAt(
        notConfiguredCard("moonshot", MOONSHOT_NOT_CONFIGURED_MESSAGE),
        now,
      ),
      history: input.history,
    };
  }

  try {
    const balanceRes = await fetchJson("https://api.moonshot.cn/v1/users/me/balance", {
      headers: bearerHeaders(input.apiKey),
    });
    if (!balanceRes.ok) {
      return {
        card: withUpdatedAt(
          errorCard(
            "moonshot",
            statusMessage(balanceRes.status, "读取 Kimi 开放平台余额失败"),
            { period },
          ),
          now,
        ),
        history: input.history,
      };
    }

    const balance = parseMoonshotBalance(balanceRes.data);
    const history = upsertDailySnapshot(
      input.history,
      toShanghaiDateString(now),
      balance.availableBalance,
    );

    let spendValue: number | undefined;
    let estimated = false;
    let spendNote: string | undefined;
    let status: ProviderCard["status"] = "ok";
    let message: string | undefined;

    if (isMoonshotAdminKey(input.apiKey)) {
      const startMs = new Date(period.start).getTime();
      const endMs = new Date(period.end).getTime();
      const billsRes = await fetchJson(
        `https://api.moonshot.cn/v1/admin/organizations/billings/daily_bills?start=${startMs}&end=${endMs}`,
        { headers: bearerHeaders(input.apiKey) },
      );
      const bills = parseMoonshotDailyBills(billsRes.data, billsRes.status);
      if (bills.dataNotReady) {
        status = "degraded";
        message = bills.message;
        spendNote = bills.message;
      } else if (billsRes.ok) {
        spendValue = bills.totalYuan ?? undefined;
      } else {
        message = "日账单接口读取失败，已改用余额快照估算";
      }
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
      spendNote = estimate.warning ?? spendNote;
      if (!isMoonshotAdminKey(input.apiKey)) {
        message = "个人 API Key 无法读取官方日账单，已用余额快照估算本月花费";
        if (estimate.warning) {
          message = `${message}。${estimate.warning}`;
        }
      } else if (estimate.warning && !message) {
        message = estimate.warning;
      }
    }

    return {
      card: withUpdatedAt(
        makeCard("moonshot", {
          status,
          period,
          message,
          metrics: [
            {
              id: "balance",
              label: "可用余额",
              kind: "balance",
              value: balance.availableBalance,
              unit: "CNY",
              note:
                balance.voucherBalance || balance.cashBalance
                  ? `代金券 ${balance.voucherBalance} / 现金 ${balance.cashBalance}`
                  : undefined,
            },
            {
              id: "spend",
              label: "本月花费",
              kind: "spend",
              value: spendValue,
              unit: "CNY",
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
        errorCard("moonshot", error instanceof Error ? error.message : "读取 Kimi 开放平台用量失败", {
          period,
        }),
        now,
      ),
      history: input.history,
    };
  }
}
