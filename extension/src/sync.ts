import {
  sanitizeUsageSnapshot,
  SYNC_HOST,
  SYNC_PATH,
  SYNC_PORT,
  SYNC_TOKEN_HEADER,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";

export interface SyncResult {
  ok: boolean;
  skipped?: boolean;
  message: string;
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(`http://${SYNC_HOST}:${SYNC_PORT}${SYNC_PATH}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [SYNC_TOKEN_HEADER]: token.trim(),
      },
      body: JSON.stringify(sanitized),
      signal: controller.signal,
    });
    if (response.ok) {
      return { ok: true, message: "已同步到桌面小组件" };
    }
    if (response.status === 401) {
      return { ok: false, message: "同步 Token 不匹配，请在设置中粘贴小组件托盘菜单里复制的 Token" };
    }
    return { ok: false, message: `桌面小组件返回 ${response.status}` };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { ok: false, message: "同步超时，请确认桌面小组件正在运行" };
    }
    return { ok: false, message: "无法连接桌面小组件（请确认已启动并监听本机 47891 端口）" };
  } finally {
    clearTimeout(timer);
  }
}
