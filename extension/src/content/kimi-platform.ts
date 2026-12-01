function readLocal(key: string): string | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) {
      return undefined;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return undefined;
    }
    if (trimmed.startsWith("\"") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (typeof parsed === "string" && parsed.trim()) {
          return parsed.trim();
        }
        if (typeof parsed === "number" && Number.isFinite(parsed)) {
          return String(parsed);
        }
      } catch {
        // 不是 JSON，按原值处理
      }
    }
    return trimmed;
  } catch {
    return undefined;
  }
}

function report(): void {
  const token = readLocal("token") ?? "";
  const refreshToken = readLocal("rtoken");
  const organizationId = readLocal("currentOrganizationId");
  void chrome.runtime.sendMessage({
    type: "KIMI_CONSOLE_SESSION",
    origin: location.origin,
    token,
    refreshToken,
    organizationId,
  });
}

report();
window.addEventListener("storage", report);
setInterval(report, 30_000);
