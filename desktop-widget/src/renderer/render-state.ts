import {
  formatCompactDateTime,
  renderCompactSheetHtml,
  resolveDisplayedProviders,
} from "@ai-usage-tracker/shared";
import type { WidgetState } from "../preload.js";

export interface WidgetViewElements {
  cardsEl: { innerHTML: string };
  updatedEl: { textContent: string };
  syncEl: {
    title: string;
    classList: { toggle: (name: string, force?: boolean) => void };
    setAttribute: (name: string, value: string) => void;
  };
  opacityEl: { value: string };
  pinTopBtn: { classList: { toggle: (name: string, force?: boolean) => void } };
  pinDesktopBtn: { classList: { toggle: (name: string, force?: boolean) => void } };
}

export function renderWidgetState(elements: WidgetViewElements, state: WidgetState): void {
  const providers = resolveDisplayedProviders(
    state.snapshot?.enabledProviders,
    state.config.enabledProviders,
  );
  elements.cardsEl.innerHTML = renderCompactSheetHtml(state.snapshot?.cards || [], providers);
  elements.updatedEl.textContent = state.snapshot?.generatedAt
    ? formatCompactDateTime(new Date(state.snapshot.generatedAt))
    : "";
  const synced = Boolean(state.snapshot);
  elements.syncEl.classList.toggle("ok", synced);
  elements.syncEl.title = synced ? "已同步" : "未同步";
  elements.syncEl.setAttribute("aria-label", synced ? "已同步" : "未同步");
  elements.opacityEl.value = String(Math.round(state.config.opacity * 100));
  elements.pinTopBtn.classList.toggle("active", state.config.alwaysOnTop);
  elements.pinDesktopBtn.classList.toggle("active", state.config.pinToDesktop);
}
