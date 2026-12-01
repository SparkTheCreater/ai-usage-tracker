import {
  formatCompactDateTime,
  renderCompactSheetHtml,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";

interface SnapshotPayload {
  snapshot?: UsageSnapshot;
  lastSyncAt?: string;
  lastSyncOk?: boolean;
  lastSyncError?: string;
  demoMode?: boolean;
}

const cardsEl = document.getElementById("cards") as HTMLElement;
const updatedEl = document.getElementById("updated") as HTMLElement;
const syncEl = document.getElementById("sync") as HTMLElement;
const refreshBtn = document.getElementById("refresh") as HTMLButtonElement;
const settingsBtn = document.getElementById("settings") as HTMLButtonElement;

function renderSnapshot(payload: SnapshotPayload): void {
  const snapshot = payload.snapshot;
  cardsEl.innerHTML = renderCompactSheetHtml(snapshot?.cards ?? []);
  updatedEl.textContent = snapshot?.generatedAt
    ? formatCompactDateTime(new Date(snapshot.generatedAt))
    : "";
  const synced = Boolean(payload.lastSyncOk);
  syncEl.classList.toggle("ok", synced);
  syncEl.title = synced ? "已同步" : "未同步";
  syncEl.setAttribute("aria-label", synced ? "已同步" : "未同步");
}

async function request(type: "GET_SNAPSHOT" | "REFRESH"): Promise<SnapshotPayload> {
  return (await chrome.runtime.sendMessage({ type })) as SnapshotPayload;
}

refreshBtn.addEventListener("click", () => {
  refreshBtn.disabled = true;
  void request("REFRESH")
    .then(renderSnapshot)
    .catch(() => {
      updatedEl.textContent = "";
      syncEl.classList.remove("ok");
    })
    .finally(() => {
      refreshBtn.disabled = false;
    });
});

settingsBtn.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

void request("GET_SNAPSHOT")
  .then(async (payload) => {
    if (!payload.snapshot) {
      renderSnapshot(await request("REFRESH"));
      return;
    }
    renderSnapshot(payload);
  })
  .catch(() => {
    cardsEl.innerHTML = renderCompactSheetHtml([]);
  });
