import {
  formatCurrency,
  formatPercent,
  formatShanghaiDateTime,
  type ProviderCard,
  type UsageMetric,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import type { WidgetApi, WidgetState } from "../preload.js";

declare global {
  interface Window {
    widget: WidgetApi;
  }
}

const cardsEl = document.getElementById("cards") as HTMLElement;
const metaEl = document.getElementById("meta") as HTMLElement;
const opacityEl = document.getElementById("opacity") as HTMLInputElement;
const pinTopBtn = document.getElementById("pin-top") as HTMLButtonElement;
const pinDesktopBtn = document.getElementById("pin-desktop") as HTMLButtonElement;
const hideBtn = document.getElementById("hide") as HTMLButtonElement;

const STATUS_LABEL: Record<string, string> = {
  ok: "正常",
  estimated: "估算",
  degraded: "部分可用",
  error: "出错",
  unavailable: "暂不可用",
  "not-configured": "未配置",
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function metricValue(metric: UsageMetric): string {
  if (metric.kind === "progress" && metric.percent !== undefined) {
    return formatPercent(metric.percent);
  }
  if (
    (metric.kind === "balance" || metric.kind === "spend" || metric.kind === "currency") &&
    metric.value !== undefined
  ) {
    return formatCurrency(metric.value, metric.unit);
  }
  return metric.text ?? "暂无数据";
}

function renderMetric(metric: UsageMetric): string {
  const estimated = metric.estimated ? '<span class="badge estimated">估算</span>' : "";
  const bar =
    metric.kind === "progress" && metric.percent !== undefined
      ? `<div class="bar"><div class="bar-fill" style="width:${Math.max(0, Math.min(metric.percent, 100))}%"></div></div>`
      : "";
  const note = metric.note ? `<p class="note">${escapeHtml(metric.note)}</p>` : "";
  return `<div class="metric">
    <div class="metric-row">
      <span>${escapeHtml(metric.label)} ${estimated}</span>
      <span class="value">${escapeHtml(metricValue(metric))}</span>
    </div>
    ${bar}${note}
  </div>`;
}

function renderCard(card: ProviderCard, demo: boolean): string {
  const badges = [
    `<span class="badge ${escapeHtml(card.status)}">${STATUS_LABEL[card.status] ?? card.status}</span>`,
    card.unofficial ? '<span class="badge unofficial">非官方接口</span>' : "",
    demo ? '<span class="badge demo">演示</span>' : "",
  ].join("");
  return `<article class="card">
    <div class="card-head">
      <div class="title">${escapeHtml(card.title)}</div>
      <div class="badges">${badges}</div>
    </div>
    ${card.period ? `<p class="period">${escapeHtml(card.period.label)}</p>` : ""}
    ${card.message ? `<p class="message">${escapeHtml(card.message)}</p>` : ""}
    <div class="metrics">${card.metrics.map(renderMetric).join("")}</div>
    ${renderDiagnostics(card)}
  </article>`;
}

function renderDiagnostics(card: ProviderCard): string {
  if (!card.diagnostics || card.diagnostics.length === 0) {
    return "";
  }
  const lines = card.diagnostics
    .map((item) => `${escapeHtml(item.path)}: ${escapeHtml(String(item.value))}`)
    .join("\n");
  return `<details class="diagnostics">
    <summary>诊断信息</summary>
    <pre>${lines}</pre>
  </details>`;
}

function renderSnapshot(snapshot: UsageSnapshot | null, demoHint = false): void {
  if (!snapshot || snapshot.cards.length === 0) {
    cardsEl.innerHTML =
      '<p class="empty">还没有同步到用量数据。请先启动浏览器插件并在设置中粘贴托盘菜单里的同步 Token。也可以在插件中打开演示模式预览效果。</p>';
    return;
  }
  const demo = Boolean(snapshot.demo || demoHint);
  cardsEl.innerHTML = snapshot.cards.map((card) => renderCard(card, demo)).join("");
}

function renderState(state: WidgetState): void {
  renderSnapshot(state.snapshot);
  opacityEl.value = String(Math.round(state.config.opacity * 100));
  pinTopBtn.classList.toggle("active", state.config.alwaysOnTop);
  pinDesktopBtn.classList.toggle("active", state.config.pinToDesktop);
  const updated = state.snapshot?.generatedAt
    ? `缓存于 ${formatShanghaiDateTime(new Date(state.snapshot.generatedAt))}`
    : "尚无本地缓存";
  metaEl.textContent = state.lastError ? state.lastError : `${updated} · 等待插件同步`;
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
void window.widget.getState().then(renderState);
