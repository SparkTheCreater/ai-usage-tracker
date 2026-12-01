import {
  formatCompactDateTime,
  renderCompactSheetHtml,
} from "@ai-usage-tracker/shared";
import type { WidgetApi, WidgetState } from "../preload.js";

declare global {
  interface Window {
    widget: WidgetApi;
  }
}

const cardsEl = document.getElementById("cards") as HTMLElement;
const updatedEl = document.getElementById("updated") as HTMLElement;
const syncEl = document.getElementById("sync") as HTMLElement;
const opacityEl = document.getElementById("opacity") as HTMLInputElement;
const pinTopBtn = document.getElementById("pin-top") as HTMLButtonElement;
const pinDesktopBtn = document.getElementById("pin-desktop") as HTMLButtonElement;
const hideBtn = document.getElementById("hide") as HTMLButtonElement;

function renderState(state: WidgetState): void {
  cardsEl.innerHTML = renderCompactSheetHtml(state.snapshot?.cards ?? []);
  updatedEl.textContent = state.snapshot?.generatedAt
    ? formatCompactDateTime(new Date(state.snapshot.generatedAt))
    : "";
  const synced = Boolean(state.snapshot);
  syncEl.classList.toggle("ok", synced);
  syncEl.title = synced ? "已同步" : "未同步";
  syncEl.setAttribute("aria-label", synced ? "已同步" : "未同步");
  opacityEl.value = String(Math.round(state.config.opacity * 100));
  pinTopBtn.classList.toggle("active", state.config.alwaysOnTop);
  pinDesktopBtn.classList.toggle("active", state.config.pinToDesktop);
}

opacityEl.addEventListener("input", () => {
  void window.widget.setOpacity(Number(opacityEl.value) / 100);
});
pinTopBtn.addEventListener("click", () => {
  void window.widget.toggleAlwaysOnTop();
});
pinDesktopBtn.addEventListener("click", () => {
  void window.widget.togglePinToDesktop();
});
hideBtn.addEventListener("click", () => {
  void window.widget.hide();
});

window.widget.onSnapshot(renderState);
void window.widget.getState().then(renderState).catch(() => {
  cardsEl.innerHTML = renderCompactSheetHtml([]);
  updatedEl.textContent = "";
  syncEl.classList.remove("ok");
  syncEl.title = "未同步";
  syncEl.setAttribute("aria-label", "未同步");
});
