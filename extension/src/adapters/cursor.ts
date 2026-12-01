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
    const diagnostics = [
      ...(summaryRes.ok
        ? summarizeDiagnosticFields(summaryRes.data, { prefix: "usage-summary" })
        : []),
      ...(periodRes.ok
        ? summarizeDiagnosticFields(periodRes.data, { prefix: "period-usage" })
        : []),
    ];

    if (!hasCursorUsageNumbers(usage) && diagnostics.length === 0) {
      return withUpdatedAt(
        unavailableCard("cursor", "已连接到 Cursor，但响应中没有可用的用量字段"),
        now,
      );
    }

    return buildCursorCard(usage, { diagnostics, now });
  } catch (error) {
    return withUpdatedAt(
      errorCard("cursor", error instanceof Error ? error.message : "读取 Cursor 订阅用量失败"),
      now,
    );
  }
}
