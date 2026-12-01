import {
  formatShanghaiDateTime,
  hasGrokBotUsage,
  makeCard,
  parseGrokBotUsage,
  SHANGHAI_TIMEZONE,
  unavailableCard,
  withUpdatedAt,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { fetchJson, statusMessage } from "../http.js";

const CURSOR_ORIGIN = "https://cursor.com";
export const GROK_BOT_GUIDANCE =
  "暂时无法获取 Grok Bot 用量。请到 Grok Bot 设置 → Usage & billing（或打开 cursor.com/dashboard）查看。";

async function getCursorSessionCookie(): Promise<string | undefined> {
  const cookie = await chrome.cookies.get({
    url: CURSOR_ORIGIN,
    name: "WorkosCursorSessionToken",
  });
  return cookie?.value ? cookie.value : undefined;
}

export async function collectGrokBot(now: Date = new Date()): Promise<ProviderCard> {
  try {
    const cookie = await getCursorSessionCookie();
    if (!cookie) {
      return withUpdatedAt(
        unavailableCard("grok-bot", GROK_BOT_GUIDANCE, { unofficial: true }),
        now,
      );
    }

    const headers = new Headers({
      Accept: "application/json",
      "Content-Type": "application/json",
      Origin: CURSOR_ORIGIN,
      Cookie: `WorkosCursorSessionToken=${cookie}`,
    });

    const response = await fetchJson(`${CURSOR_ORIGIN}/api/dashboard/get-sand-usage-status`, {
      method: "POST",
      headers,
      credentials: "include",
      body: "{}",
    });

    if (!response.ok) {
      return withUpdatedAt(
        unavailableCard(
          "grok-bot",
          `${statusMessage(response.status, "非官方接口读取失败")}。${GROK_BOT_GUIDANCE}`,
          { unofficial: true },
        ),
        now,
      );
    }

    const usage = parseGrokBotUsage(response.data);
    if (!hasGrokBotUsage(usage)) {
      return withUpdatedAt(
        unavailableCard("grok-bot", GROK_BOT_GUIDANCE, { unofficial: true }),
        now,
      );
    }

    const period = usage.nextReset
      ? {
          start: new Date(usage.nextReset.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
          end: usage.nextReset.toISOString(),
          timeZone: SHANGHAI_TIMEZONE,
          kind: "weekly-quota" as const,
          label: `重置 ${formatShanghaiDateTime(usage.nextReset)}`,
        }
      : undefined;

    const metrics = [];
    if (usage.usagePercent !== undefined) {
      metrics.push({
        id: "weekly-quota",
        label: "本周额度",
        kind: "progress" as const,
        percent: usage.usagePercent,
      });
    }
    if (usage.nextReset) {
      metrics.push({
        id: "reset",
        label: "下次重置",
        kind: "datetime" as const,
        text: formatShanghaiDateTime(usage.nextReset),
      });
    }

    return withUpdatedAt(
      makeCard("grok-bot", {
        status: "ok",
        unofficial: true,
        period,
        metrics,
      }),
      now,
    );
  } catch (error) {
    return withUpdatedAt(
      unavailableCard(
        "grok-bot",
        `${error instanceof Error ? error.message : "读取失败"}。${GROK_BOT_GUIDANCE}`,
        { unofficial: true },
      ),
      now,
    );
  }
}
