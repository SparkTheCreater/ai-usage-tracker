import { normalizeKimiLocalStorageValue } from "@ai-usage-tracker/shared";

function readLocal(key: string): string | undefined {
  try {
    return normalizeKimiLocalStorageValue(localStorage.getItem(key));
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
