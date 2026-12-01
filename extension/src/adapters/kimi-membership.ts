import {
  errorCard,
  formatShanghaiDate,
  formatShanghaiDateTime,
  makeCard,
  parseKimiMembership,
  periodFromStartEnd,
  unavailableCard,
  withUpdatedAt,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { fetchJson, statusMessage } from "../http.js";

const ENDPOINT =
  "https://www.kimi.com/apiv2/kimi.gateway.membership.v2.MembershipService/GetSubscriptionStats";

const UNOFFICIAL_HINT = "非官方接口，失败时会自动隐藏具体数字";

export async function collectKimiMembership(now: Date = new Date()): Promise<ProviderCard> {
  try {
    const response = await fetchJson(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Connect-Protocol-Version": "1",
      },
      credentials: "include",
      body: "{}",
    });

    if (!response.ok) {
      const message =
        response.status === 401 || response.status === 403
          ? "未登录 Kimi 网页，请先在浏览器打开 kimi.com 并登录"
          : statusMessage(response.status, "读取 Kimi 网页会员信息失败");
      return withUpdatedAt(
        unavailableCard("kimi-membership", `${message}（${UNOFFICIAL_HINT}）`, {
          unofficial: true,
        }),
        now,
      );
    }

    const stats = parseKimiMembership(response.data);
    const expire = stats.expireTime;
    const reset = stats.resetTime;
    const periodAnchor = expire ?? reset;
    const period = periodAnchor
      ? periodFromStartEnd(
          now,
          periodAnchor,
          "subscription-cycle",
          expire
            ? `到期 ${formatShanghaiDate(expire)}`
            : `重置 ${formatShanghaiDateTime(periodAnchor)}`,
        )
      : undefined;

    const metrics = [];
    if (stats.amountUsedPercent !== undefined) {
      metrics.push({
        id: "membership",
        label: "会员额度",
        kind: "progress" as const,
        percent: stats.amountUsedPercent,
      });
    }
    if (stats.kimiCodeUsedPercent !== undefined) {
      metrics.push({
        id: "kimi-code",
        label: "Kimi Code",
        kind: "progress" as const,
        percent: stats.kimiCodeUsedPercent,
      });
    }
    if (stats.resetTime) {
      metrics.push({
        id: "reset",
        label: "重置时间",
        kind: "datetime" as const,
        text: formatShanghaiDateTime(stats.resetTime),
      });
    }
    if (expire) {
      metrics.push({
        id: "expire",
        label: "到期时间",
        kind: "datetime" as const,
        text: formatShanghaiDate(expire),
      });
    }

    if (metrics.length === 0) {
      return withUpdatedAt(
        unavailableCard("kimi-membership", `未能解析会员用量（${UNOFFICIAL_HINT}）`, {
          unofficial: true,
          period,
        }),
        now,
      );
    }

    return withUpdatedAt(
      makeCard("kimi-membership", {
        status: "ok",
        unofficial: true,
        period,
        metrics,
      }),
      now,
    );
  } catch (error) {
    return withUpdatedAt(
      errorCard(
        "kimi-membership",
        `${error instanceof Error ? error.message : "读取 Kimi 网页会员失败"}（${UNOFFICIAL_HINT}）`,
        { unofficial: true },
      ),
      now,
    );
  }
}
