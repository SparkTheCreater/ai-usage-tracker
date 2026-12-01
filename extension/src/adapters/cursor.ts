import {
  buildCursorCard,
  errorCard,
  hasCursorUsageNumbers,
  parseCursorUsage,
  summarizeDiagnosticFields,
  unavailableCard,
  withUpdatedAt,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { fetchJson, statusMessage } from "../http.js";
import { CURSOR_ORIGIN, getCursorSessionCookie } from "./cursor-session.js";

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

function cursorRequestError(
  summaryRes: Awaited<ReturnType<typeof cursorRequest>>,
  periodRes: Awaited<ReturnType<typeof cursorRequest>>,
  now: Date,
): ProviderCard {
  const status = summaryRes.ok ? periodRes.status : summaryRes.status;
  return withUpdatedAt(errorCard("cursor", statusMessage(status, "读取 Cursor 订阅用量失败")), now);
}

function cursorDiagnostics(
  summaryRes: Awaited<ReturnType<typeof cursorRequest>>,
  periodRes: Awaited<ReturnType<typeof cursorRequest>>,
) {
  return [
    ...(summaryRes.ok ? summarizeDiagnosticFields(summaryRes.data, { prefix: "usage-summary" }) : []),
    ...(periodRes.ok ? summarizeDiagnosticFields(periodRes.data, { prefix: "period-usage" }) : []),
  ];
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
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
      return cursorRequestError(summaryRes, periodRes, now);
    }

    const usage = parseCursorUsage(
      summaryRes.ok ? summaryRes.data : undefined,
      periodRes.ok ? periodRes.data : undefined,
    );
    const diagnostics = cursorDiagnostics(summaryRes, periodRes);
    if (!hasCursorUsageNumbers(usage) && diagnostics.length === 0) {
      return withUpdatedAt(
        unavailableCard("cursor", "已连接到 Cursor，但响应中没有可用的用量字段"),
        now,
      );
    }

    return buildCursorCard(usage, { diagnostics, now });
  } catch (error) {
    return withUpdatedAt(errorCard("cursor", errorMessage(error, "读取 Cursor 订阅用量失败")), now);
  }
}
