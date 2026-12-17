import { normalizeGeminiAccountIndex } from "@ai-usage-tracker/shared";
import { loadSettings, normalizeRefreshInterval, saveSettings } from "../storage.js";
import { fetchWidgetPairingToken } from "../sync.js";

const form = document.getElementById("form") as HTMLFormElement;
const statusEl = document.getElementById("status") as HTMLElement;
const deepseekApiKey = document.getElementById("deepseekApiKey") as HTMLInputElement;
const moonshotApiKey = document.getElementById("moonshotApiKey") as HTMLInputElement;
const geminiAccountIndex = document.getElementById(
  "geminiAccountIndex",
) as HTMLInputElement | null;
const demoMode = document.getElementById("demoMode") as HTMLInputElement;
const syncToken = document.getElementById("syncToken") as HTMLInputElement;
const refreshIntervalMinutes = document.getElementById(
  "refreshIntervalMinutes",
) as HTMLSelectElement;

async function hydrate(): Promise<void> {
  const settings = await loadSettings();
  deepseekApiKey.value = settings.deepseekApiKey;
  moonshotApiKey.value = settings.moonshotApiKey;
  if (geminiAccountIndex) {
    geminiAccountIndex.value = settings.geminiAccountIndex || "";
  }
  demoMode.checked = settings.demoMode;
  syncToken.value = settings.syncToken;
  refreshIntervalMinutes.value = String(settings.refreshIntervalMinutes);

  if (!settings.syncToken.trim()) {
    const pairing = await fetchWidgetPairingToken();
    if (pairing.ok && pairing.token) {
      syncToken.value = pairing.token;
      await saveSettings({ ...settings, syncToken: pairing.token });
      statusEl.textContent = "已自动从本机小组件获取同步 Token";
    }
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  statusEl.textContent = "正在保存…";
  const settings = {
    deepseekApiKey: deepseekApiKey.value.trim(),
    moonshotApiKey: moonshotApiKey.value.trim(),
    geminiAccountIndex: normalizeGeminiAccountIndex(geminiAccountIndex?.value),
    demoMode: demoMode.checked,
    syncToken: syncToken.value.trim(),
    refreshIntervalMinutes: normalizeRefreshInterval(refreshIntervalMinutes.value),
  };
  if (geminiAccountIndex) {
    geminiAccountIndex.value = settings.geminiAccountIndex;
  }
  void (async () => {
    await saveSettings(settings);
    await chrome.runtime.sendMessage({ type: "SETTINGS_UPDATED", settings });
    statusEl.textContent = "已保存，并开始刷新用量。";
  })().catch((error: unknown) => {
    statusEl.textContent = error instanceof Error ? error.message : "保存失败";
  });
});

type DiagnosticCard = {
  title: string;
  diagnostics?: Array<{ path: string; value: string | number | boolean | null }>;
};

function diagnosticLines(cards: DiagnosticCard[]): string[] {
  const lines: string[] = [];
  for (const card of cards) {
    if (!card.diagnostics || card.diagnostics.length === 0) {
      continue;
    }
    lines.push(card.title);
    for (const item of card.diagnostics) {
      lines.push(`  ${item.path}: ${String(item.value)}`);
    }
  }
  return lines;
}

function renderDiagnostics(section: HTMLElement, body: HTMLElement, lines: string[]): void {
  if (lines.length === 0) {
    section.hidden = true;
    body.textContent = "";
    return;
  }
  section.hidden = false;
  body.textContent = lines.join("\n");
}

async function loadDiagnostics(): Promise<void> {
  const section = document.getElementById("diagnostics") as HTMLElement | null;
  const body = document.getElementById("diagnosticsBody") as HTMLElement | null;
  if (!section || !body) {
    return;
  }
  try {
    const payload = (await chrome.runtime.sendMessage({ type: "GET_SNAPSHOT" })) as {
      snapshot?: { cards?: DiagnosticCard[] };
    };
    renderDiagnostics(section, body, diagnosticLines(payload.snapshot?.cards || []));
  } catch {
    section.hidden = true;
  }
}

void hydrate();
void loadDiagnostics();
