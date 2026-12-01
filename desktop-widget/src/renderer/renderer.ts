import { renderCompactSheetHtml } from "@ai-usage-tracker/shared";
import type { WidgetApi, WidgetState } from "../preload.js";
import { renderWidgetState } from "./render-state.js";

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
  renderWidgetState(
    { cardsEl, updatedEl, syncEl, opacityEl, pinTopBtn, pinDesktopBtn },
    state,
  );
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
