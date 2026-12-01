import {
  formatCurrency,
  formatPercent,
  formatShanghaiDateTime,
  type ProviderCard,
  type UsageMetric,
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
const metaEl = document.getElementById("meta") as HTMLElement;
const refreshBtn = document.getElementById("refresh") as HTMLButtonElement;
const settingsBtn = document.getElementById("settings") as HTMLButtonElement;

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
  if (metric.text) {
    return metric.text;
  }
  return "暂无数据";
}

function renderMetric(metric: UsageMetric): string {
  const estimated = metric.estimated ? '<span class="badge estimated">估算</span>' : "";
  const bar =
    metric.kind === "progress" && metric.percent !== undefined
      ? `<div class="bar" aria-hidden="true"><div class="bar-fill" style="width:${Math.max(0, Math.min(metric.percent, 100))}%"></div></div>`
      : "";
  const note = metric.note ? `<p class="note">${escapeHtml(metric.note)}</p>` : "";
  return `<div class="metric">
    <div class="metric-row">
      <span>${escapeHtml(metric.label)} ${estimated}</span>
      <span class="value">${escapeHtml(metricValue(metric))}</span>
    </div>
    ${bar}
    ${note}
  </div>`;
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

function renderSnapshot(payload: SnapshotPayload): void {
  const snapshot = payload.snapshot;
  if (!snapshot || snapshot.cards.length === 0) {
    cardsEl.innerHTML = '<p class="empty">还没有用量数据。可先在浏览器登录 platform.deepseek.com、platform.kimi.com 或 cursor.com，也可填写 API Key，或开启演示模式预览效果。</p>';
  } else {
    const demo = Boolean(snapshot.demo || payload.demoMode);
    cardsEl.innerHTML = snapshot.cards.map((card) => renderCard(card, demo)).join("");
  }

  const updated = snapshot?.generatedAt
    ? `更新于 ${formatShanghaiDateTime(new Date(snapshot.generatedAt))}`
    : "尚未更新";
  const sync = payload.lastSyncOk
    ? "已同步到桌面小组件"
    : payload.lastSyncError || "尚未同步到桌面小组件";
  metaEl.textContent = `${updated} · ${sync}`;
}

async function request(type: "GET_SNAPSHOT" | "REFRESH"): Promise<SnapshotPayload> {
  return (await chrome.runtime.sendMessage({ type })) as SnapshotPayload;
}

refreshBtn.addEventListener("click", () => {
  refreshBtn.disabled = true;
  metaEl.textContent = "正在刷新…";
  void request("REFRESH")
    .then(renderSnapshot)
    .catch((error: unknown) => {
      metaEl.textContent = error instanceof Error ? error.message : "刷新失败";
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
      const refreshed = await request("REFRESH");
      renderSnapshot(refreshed);
      return;
    }
    renderSnapshot(payload);
  })
  .catch((error: unknown) => {
    metaEl.textContent = error instanceof Error ? error.message : "读取失败";
  });
