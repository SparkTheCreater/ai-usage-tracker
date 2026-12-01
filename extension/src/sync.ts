import {
  sanitizeUsageSnapshot,
  SYNC_HOST,
  SYNC_PAIRING_PATH,
  SYNC_PATH,
  SYNC_PORT,
  SYNC_TOKEN_HEADER,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";

export interface SyncResult {
  ok: boolean;
  skipped?: boolean;
  unauthorized?: boolean;
  autoPaired?: boolean;
  message: string;
}

export type PairingResult =
  | { ok: true; token: string; unreachable?: false; message: string }
  | { ok: false; token?: undefined; unreachable?: boolean; message: string };

const SYNC_TIMEOUT_MS = 2500;

async function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function connectionFailure(error: unknown): PairingResult {
  if (error instanceof DOMException && error.name === "AbortError") {
    return { ok: false, unreachable: true, message: "同步超时，请确认桌面小组件正在运行" };
  }
  return {
    ok: false,
    unreachable: true,
    message: "无法连接桌面小组件（请确认已启动并监听本机 47891 端口）",
  };
}

function pairingUrl(): string {
  return `http://${SYNC_HOST}:${SYNC_PORT}${SYNC_PAIRING_PATH}`;
}

function usageUrl(): string {
  return `http://${SYNC_HOST}:${SYNC_PORT}${SYNC_PATH}`;
}

export async function fetchWidgetPairingToken(): Promise<PairingResult> {
  try {
    const response = await fetchWithTimeout(pairingUrl(), { method: "GET" });
    if (!response.ok) {
      return { ok: false, message: `桌面小组件返回 ${response.status}` };
    }
    const body = (await response.json()) as { ok?: unknown; token?: unknown };
    if (body.ok === true && typeof body.token === "string" && body.token.trim()) {
      return { ok: true, token: body.token.trim(), message: "已自动从本机小组件获取同步 Token" };
    }
    return { ok: false, message: "桌面小组件未返回有效同步 Token" };
  } catch (error) {
    return connectionFailure(error);
  }
}

export async function pushSnapshotToWidget(
  snapshot: UsageSnapshot,
  token: string,
): Promise<SyncResult> {
  if (!token.trim()) {
    return { ok: false, skipped: true, message: "未配置同步 Token，已跳过桌面小组件同步" };
  }

  const sanitized = sanitizeUsageSnapshot(snapshot);
  if (!sanitized) {
    return { ok: false, message: "快照校验失败，已取消推送" };
  }

  try {
    const response = await fetchWithTimeout(usageUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [SYNC_TOKEN_HEADER]: token.trim(),
      },
      body: JSON.stringify(sanitized),
    });
    if (response.ok) {
      return { ok: true, message: "已同步到桌面小组件" };
    }
    if (response.status === 401) {
      return {
        ok: false,
        unauthorized: true,
        message: "同步 Token 不匹配，请在设置中粘贴小组件托盘菜单里复制的 Token",
      };
    }
    return { ok: false, message: `桌面小组件返回 ${response.status}` };
  } catch (error) {
    const failure = connectionFailure(error);
    return { ok: false, message: failure.message };
  }
}

function withAutoPaired(result: SyncResult, autoPaired: boolean): SyncResult {
  return autoPaired ? { ...result, autoPaired: true } : result;
}

async function acquireInitialSyncToken(
  token: string,
  persistToken: (token: string) => Promise<void>,
): Promise<{ current: string; autoPaired: boolean } | SyncResult> {
  const current = token.trim();
  if (current) {
    return { current, autoPaired: false };
  }
  const pairing = await fetchWidgetPairingToken();
  if (!pairing.ok) {
    return { ok: false, message: pairing.message };
  }
  await persistToken(pairing.token);
  return { current: pairing.token, autoPaired: true };
}

async function retryUnauthorizedPush(
  snapshot: UsageSnapshot,
  current: string,
  persistToken: (token: string) => Promise<void>,
  autoPaired: boolean,
  previous: SyncResult,
): Promise<SyncResult> {
  const pairing = await fetchWidgetPairingToken();
  if (!pairing.ok) {
    return previous;
  }
  if (pairing.token !== current) {
    await persistToken(pairing.token);
    current = pairing.token;
    autoPaired = true;
  }
  return withAutoPaired(await pushSnapshotToWidget(snapshot, current), autoPaired);
}

/**
 * 推送前若本地尚未配置 Token，则向本机小组件请求配对并持久化。
 * 已配置的 Token 若返回 401，会再配对一次并重试推送；配对失败时不会清空已有 Token。
 */
export async function pushSnapshotWithAutoPair(
  snapshot: UsageSnapshot,
  token: string,
  persistToken: (token: string) => Promise<void>,
): Promise<SyncResult> {
  const acquired = await acquireInitialSyncToken(token, persistToken);
  if ("ok" in acquired) {
    return acquired;
  }

  const result = await pushSnapshotToWidget(snapshot, acquired.current);
  if (result.ok || !result.unauthorized) {
    return withAutoPaired(result, acquired.autoPaired);
  }
  return retryUnauthorizedPush(
    snapshot,
    acquired.current,
    persistToken,
    acquired.autoPaired,
    result,
  );
}
