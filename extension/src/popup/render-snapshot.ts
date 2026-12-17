import {
  formatCompactDateTime,
  renderCompactSheetHtml,
  type ProviderId,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";

export interface SnapshotPayload {
  snapshot?: UsageSnapshot;
  lastSyncAt?: string;
  lastSyncOk?: boolean;
  lastSyncError?: string;
  demoMode?: boolean;
  enabledProviders?: ProviderId[];
}

export interface PopupViewElements {
  cardsEl: { innerHTML: string };
  updatedEl: { textContent: string };
  syncEl: {
    title: string;
    classList: { toggle: (name: string, force?: boolean) => void };
    setAttribute: (name: string, value: string) => void;
  };
}

export function renderPopupSnapshot(elements: PopupViewElements, payload: SnapshotPayload): void {
  const snapshot = payload.snapshot;
  const enabledProviders = payload.enabledProviders ?? snapshot?.enabledProviders;
  elements.cardsEl.innerHTML = renderCompactSheetHtml(snapshot?.cards || [], enabledProviders);
  elements.updatedEl.textContent = snapshot?.generatedAt
    ? formatCompactDateTime(new Date(snapshot.generatedAt))
    : "";
  const synced = Boolean(payload.lastSyncOk);
  elements.syncEl.classList.toggle("ok", synced);
  elements.syncEl.title = synced ? "已同步" : "未同步";
  elements.syncEl.setAttribute("aria-label", synced ? "已同步" : "未同步");
}
