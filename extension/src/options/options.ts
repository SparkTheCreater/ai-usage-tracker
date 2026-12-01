import { loadSettings, normalizeRefreshInterval, saveSettings } from "../storage.js";

const form = document.getElementById("form") as HTMLFormElement;
const statusEl = document.getElementById("status") as HTMLElement;
const deepseekApiKey = document.getElementById("deepseekApiKey") as HTMLInputElement;
const moonshotApiKey = document.getElementById("moonshotApiKey") as HTMLInputElement;
const kimiMembershipEnabled = document.getElementById("kimiMembershipEnabled") as HTMLInputElement;
const demoMode = document.getElementById("demoMode") as HTMLInputElement;
const syncToken = document.getElementById("syncToken") as HTMLInputElement;
const refreshIntervalMinutes = document.getElementById(
  "refreshIntervalMinutes",
) as HTMLSelectElement;

async function hydrate(): Promise<void> {
  const settings = await loadSettings();
  deepseekApiKey.value = settings.deepseekApiKey;
  moonshotApiKey.value = settings.moonshotApiKey;
  kimiMembershipEnabled.checked = settings.kimiMembershipEnabled;
  demoMode.checked = settings.demoMode;
  syncToken.value = settings.syncToken;
  refreshIntervalMinutes.value = String(settings.refreshIntervalMinutes);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  statusEl.textContent = "正在保存…";
  const settings = {
    deepseekApiKey: deepseekApiKey.value.trim(),
    moonshotApiKey: moonshotApiKey.value.trim(),
    kimiMembershipEnabled: kimiMembershipEnabled.checked,
    demoMode: demoMode.checked,
    syncToken: syncToken.value.trim(),
    refreshIntervalMinutes: normalizeRefreshInterval(refreshIntervalMinutes.value),
  };
  void (async () => {
    await saveSettings(settings);
    await chrome.runtime.sendMessage({ type: "SETTINGS_UPDATED", settings });
    statusEl.textContent = "已保存，并开始刷新用量。";
  })().catch((error: unknown) => {
    statusEl.textContent = error instanceof Error ? error.message : "保存失败";
  });
});

void hydrate();
