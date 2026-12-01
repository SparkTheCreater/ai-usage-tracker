import {
  errorCard,
  formatShanghaiShortDate,
  hasCursorUsageNumbers,
  makeCard,
  parseCursorUsage,
  periodFromStartEnd,
  unavailableCard,
  withUpdatedAt,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { fetchJson, statusMessage } from "../http.js";

const CURSOR_ORIGIN = "https://cursor.com";

async function getCursorSessionCookie(): Promise<string | undefined> {
  const cookie = await chrome.cookies.get({
    url: CURSOR_ORIGIN,
    name: "WorkosCursorSessionToken",
  });
  return cookie?.value ? cookie.value : undefined;
}

async function cursorRequest(path: string, method: "GET" | "POST"): Promise<ReturnType<typeof fetchJson>> {
  const cookie = await getCursorSessionCookie();
  const headers = new Headers({
    Accept: "application/json",
    Origin: CURSOR_ORIGIN,
  });
  if (method === "POST") {
    headers.set("Content-Type", "application/json");
  }
  if (cookie) {
    headers.set("Cookie", `WorkosCursorSessionToken=${cookie}`);
  }
  return fetchJson(`${CURSOR_ORIGIN}${path}`, {
    method,
    headers,
    credentials: "include",
    body: method === "POST" ? "{}" : undefined,
  });
}

export async function collectCursor(now: Date = new Date()): Promise<ProviderCard> {
  try {
    const cookie = await getCursorSessionCookie();
    if (!cookie) {
      return withUpdatedAt(
        unavailableCard("cursor", "未检测到 cursor.com 登录态，请先在浏览器中登录 Cursor"),
        now,
      );
    }

    const [summaryRes, periodRes] = await Promise.all([
      cursorRequest("/api/usage-summary", "GET"),
      cursorRequest("/api/dashboard/get-current-period-usage", "POST"),
    ]);

    if (!summaryRes.ok && !periodRes.ok) {
      const status = summaryRes.ok ? periodRes.status : summaryRes.status;
      return withUpdatedAt(
        errorCard("cursor", statusMessage(status, "读取 Cursor 订阅用量失败")),
        now,
      );
    }

    const usage = parseCursorUsage(
      summaryRes.ok ? summaryRes.data : undefined,
      periodRes.ok ? periodRes.data : undefined,
    );

    if (!hasCursorUsageNumbers(usage)) {
      return withUpdatedAt(
        unavailableCard("cursor", "已连接到 Cursor，但响应中没有可用的用量字段"),
        now,
      );
    }

    const period =
      usage.billingCycleStart && usage.billingCycleEnd
        ? periodFromStartEnd(
            usage.billingCycleStart,
            usage.billingCycleEnd,
            "subscription-cycle",
            `${formatShanghaiShortDate(usage.billingCycleStart)} – ${formatShanghaiShortDate(usage.billingCycleEnd)}`,
          )
        : undefined;

    const metrics = [];
    if (usage.autoPercentUsed !== undefined) {
      metrics.push({
        id: "auto-pool",
        label: "第一方模型",
        kind: "progress" as const,
        percent: usage.autoPercentUsed,
      });
    }
    if (usage.apiPercentUsed !== undefined) {
      metrics.push({
        id: "api-pool",
        label: "第三方模型",
        kind: "progress" as const,
        percent: usage.apiPercentUsed,
      });
    }
    if (usage.onDemandUsed !== undefined) {
      metrics.push({
        id: "on-demand",
        label: "按需计费",
        kind: "currency" as const,
        value: usage.onDemandUsed,
        unit: usage.onDemandCurrency ?? "USD",
      });
    }

    return withUpdatedAt(
      makeCard("cursor", {
        status: "ok",
        title: usage.membershipType ? `Cursor ${usage.membershipType}` : "Cursor 订阅",
        period,
        metrics,
      }),
      now,
    );
  } catch (error) {
    return withUpdatedAt(
      errorCard("cursor", error instanceof Error ? error.message : "读取 Cursor 订阅用量失败"),
      now,
    );
  }
}
