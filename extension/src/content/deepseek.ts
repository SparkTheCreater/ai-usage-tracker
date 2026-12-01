function readToken(): string | null {
  try {
    return localStorage.getItem("userToken");
  } catch {
    return null;
  }
}

function report(): void {
  const token = readToken();
  if (!token) {
    return;
  }
  void chrome.runtime.sendMessage({ type: "DEEPSEEK_USER_TOKEN", token });
}

report();
window.addEventListener("storage", report);
setInterval(report, 30_000);
