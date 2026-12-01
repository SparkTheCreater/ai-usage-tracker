import { parseDeepSeekUserToken } from "@ai-usage-tracker/shared";

function readToken(): string | undefined {
  try {
    return parseDeepSeekUserToken(localStorage.getItem("userToken"));
  } catch {
    return undefined;
  }
}

function report(): void {
  const token = readToken() || "";
  void chrome.runtime.sendMessage({ type: "DEEPSEEK_USER_TOKEN", token });
}

report();
window.addEventListener("storage", report);
setInterval(report, 30_000);
