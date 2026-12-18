import { makeCard } from "./cards.js";
import { formatCurrency, formatPercent } from "./format.js";
import { formatShanghaiMonthDay, getShanghaiDateTime } from "./periods.js";
import {
  normalizeEnabledProviders,
  type BillingPeriod,
  type ProviderCard,
  type ProviderId,
  type UsageMetric,
} from "./types.js";

/** 插件弹窗固定尺寸：刚好容纳顶部工具栏与八家紧凑模块，无纵向滚动。 */
export const POPUP_WIDTH_PX = 340;
export const POPUP_HEIGHT_PX = 712;

/** 桌面小组件窗口尺寸（含 8px 透明边距），内部不可滚动。 */
export const WIDGET_WINDOW_WIDTH_PX = 356;
export const WIDGET_WINDOW_HEIGHT_PX = 728;

const WIDGET_CHROME_HEIGHT_PX = 61;
const PROVIDER_ROW_HEIGHT_PX: Record<ProviderId, number> = {
  deepseek: 64,
  moonshot: 64,
  cursor: 114,
  "grok-bot": 54,
  antigravity: 128,
  "gemini-web": 79,
  notebooklm: 82,
  muse: 82,
};

/** 根据展示的工具列表计算桌面小组件窗口高度；全部展示时与默认 728px 一致。 */
export function computeWidgetWindowHeight(enabledProviders?: ProviderId[]): number {
  const providers = normalizeEnabledProviders(enabledProviders);
  return providers.reduce(
    (total, id) => total + PROVIDER_ROW_HEIGHT_PX[id],
    WIDGET_CHROME_HEIGHT_PX,
  );
}

export function formatCompactDate(date: Date): string {
  return formatShanghaiMonthDay(date, "/");
}

export function formatCompactDateTime(date: Date): string {
  const { month, day, hour, minute } = getShanghaiDateTime(date);
  return `${month}/${day} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** 周期显示为短日期范围；周额度只显示重置时间。结束时刻按不含处理。 */
export function formatCompactPeriod(period?: BillingPeriod): string {
  if (!period) {
    return "";
  }
  const start = new Date(period.start);
  const end = new Date(period.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return "";
  }
  if (
    period.kind === "weekly-quota" ||
    period.kind === "quota-window" ||
    period.kind === "rolling-quota"
  ) {
    return formatCompactDateTime(end);
  }
  // 自然月的 end 为下月 1 日 00:00（不含）；订阅周期沿用起止日当天。
  const endShown = period.kind === "calendar-month" ? new Date(end.getTime() - 1) : end;
  return `${formatCompactDate(start)} – ${formatCompactDate(endShown)}`;
}

export function compactProviderTitle(card: ProviderCard): string {
  if (card.id === "deepseek") {
    return "DeepSeek";
  }
  if (card.id === "moonshot") {
    return "Kimi";
  }
  if (card.id === "grok-bot") {
    return "Grok Bot";
  }
  if (card.id === "antigravity") {
    return "Antigravity";
  }
  if (card.id === "cursor") {
    return card.title.trim() || "Cursor";
  }
  if (card.id === "gemini-web") {
    return card.title.trim() || "Gemini Web";
  }
  if (card.id === "notebooklm") {
    return card.title.trim() || "NotebookLM";
  }
  if (card.id === "muse") {
    return card.title.trim() || "Muse";
  }
  return card.title;
}

export function compactMetricLabel(metric: UsageMetric): string {
  const byId: Record<string, string> = {
    "auto-pool": "Included",
    "api-pool": "Others",
    "on-demand": "On-Demand",
    "total-pool": "用量",
    balance: "余额",
    spend: "本月",
    "five-hour-quota": "5小时",
    "rolling-quota": "5小时",
    "weekly-quota": "本周",
    "topup-quota": "额外额度",
    notebooks: "笔记本",
    "gemini-weekly": "Gemini 周",
    "gemini-5h": "Gemini 5h",
    "3p-weekly": "Claude/GPT 周",
    "3p-5h": "Claude/GPT 5h",
  };
  const mapped = byId[metric.id];
  if (mapped) {
    return mapped;
  }
  return metric.label
    .replaceAll(/（[^）]*）/g, "")
    .replaceAll(/\([^)]*\)/g, "")
    .replaceAll("按需计费", "")
    .trim();
}

export function compactStatusText(card: ProviderCard): string | undefined {
  const hasData = card.metrics.some(
    (metric) =>
      metric.value !== undefined ||
      metric.percent !== undefined ||
      (metric.kind !== "text" && metric.kind !== "datetime" && metric.text && metric.text !== "暂无数据"),
  );
  if (hasData) {
    return undefined;
  }
  if (card.status === "not-configured") {
    return "未登录";
  }
  return "—";
}

export function isCompactVisibleMetric(metric: UsageMetric): boolean {
  if (metric.kind === "datetime") {
    return false;
  }
  if (metric.kind === "progress") {
    return metric.percent !== undefined;
  }
  if (metric.kind === "balance" || metric.kind === "spend" || metric.kind === "currency") {
    return true;
  }
  return Boolean(metric.text && metric.text !== "暂无数据");
}

export function compactMetricValue(metric: UsageMetric): string {
  if (metric.kind === "progress" && metric.percent !== undefined) {
    if (metric.id === "topup-quota" && metric.text && metric.text !== "暂无数据") {
      return metric.text;
    }
    return formatPercent(metric.percent);
  }
  if (
    (metric.kind === "balance" || metric.kind === "spend" || metric.kind === "currency") &&
    metric.value !== undefined
  ) {
    return formatCurrency(metric.value, metric.unit);
  }
  if (metric.text && metric.text !== "暂无数据") {
    return metric.text;
  }
  return "—";
}

/**
 * Gemini Web 同时有 5 小时与本周两个窗口，卡片 period 取的是 5 小时窗口的重置，
 * 行首只显示一个时间会让人以为「本周」的重置解析错了（#13）。
 * 因此紧凑列表里把各自的重置时间附在对应窗口的用量后面，并隐藏行首时间。
 */
const GEMINI_WEB_WINDOW_METRIC_IDS: ReadonlySet<string> = new Set([
  "five-hour-quota",
  "weekly-quota",
]);

const RESET_NOTE_PATTERN = /重置\s*(\d{4})年(\d{1,2})月(\d{1,2})日\s+(\d{1,2}):(\d{2})/;

/** 从指标备注「重置 2026年12月23日 11:11」提取紧凑时间「12/23 11:11」。 */
export function compactMetricResetTime(metric: UsageMetric): string | undefined {
  if (!metric.note) {
    return undefined;
  }
  const match = RESET_NOTE_PATTERN.exec(metric.note);
  if (!match) {
    return undefined;
  }
  const [, , month, day, hour, minute] = match;
  return `${Number(month)}/${Number(day)} ${hour!.padStart(2, "0")}:${minute}`;
}

function isGeminiWebWindowMetric(card: ProviderCard, metric: UsageMetric): boolean {
  return card.id === "gemini-web" && GEMINI_WEB_WINDOW_METRIC_IDS.has(metric.id);
}

function compactMetricResetSuffix(card: ProviderCard, metric: UsageMetric): string {
  if (!isGeminiWebWindowMetric(card, metric)) {
    return "";
  }
  const reset = compactMetricResetTime(metric);
  return reset ? ` · ${reset} 重置` : "";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderAmount(metric: UsageMetric): string {
  return `<div class="amount">
    <span class="label">${escapeHtml(compactMetricLabel(metric))}</span>
    <span class="value">${escapeHtml(compactMetricValue(metric))}</span>
  </div>`;
}

function renderBar(metric: UsageMetric, resetSuffix = ""): string {
  const percent = Math.max(0, Math.min(metric.percent || 0, 100));
  return `<div class="meter">
    <div class="meter-row">
      <span class="label">${escapeHtml(compactMetricLabel(metric))}</span>
      <span class="value">${escapeHtml(compactMetricValue(metric) + resetSuffix)}</span>
    </div>
    <div class="bar" aria-hidden="true"><div class="bar-fill" style="width:${percent}%"></div></div>
  </div>`;
}

/** 无快照或缺少某家服务时，补齐八行骨架，避免只留下一个「—」。 */
export function compactPlaceholderCard(id: ProviderId): ProviderCard {
  return makeCard(id, { status: "unavailable", metrics: [] });
}

export function ensureCompactSheetCards(
  cards: ProviderCard[] | undefined | null,
  enabledProviders?: ProviderId[],
): ProviderCard[] {
  const order = normalizeEnabledProviders(enabledProviders);
  const byId = new Map((cards || []).map((card) => [card.id, card]));
  return order.map((id) => byId.get(id) || compactPlaceholderCard(id));
}

/** 生成已启用服务的紧凑列表 HTML，供弹窗与桌面小组件使用。 */
export function renderCompactSheetHtml(
  cards: ProviderCard[] | undefined | null,
  enabledProviders?: ProviderId[],
): string {
  return ensureCompactSheetCards(cards, enabledProviders)
    .map((card) => {
      const visible = card.metrics.filter(isCompactVisibleMetric);
      const amounts = visible.filter(
        (metric) => metric.kind === "balance" || metric.kind === "spend",
      );
      const bars = visible.filter((metric) => metric.kind === "progress");
      const extras = visible.filter(
        (metric) =>
          metric.kind !== "balance" && metric.kind !== "spend" && metric.kind !== "progress",
      );
      const status = compactStatusText(card);
      const perWindowReset = visible.some(
        (metric) => isGeminiWebWindowMetric(card, metric) && compactMetricResetTime(metric),
      );
      const period = perWindowReset ? "" : formatCompactPeriod(card.period);
      const body = [
        amounts.length > 0 ? `<div class="amounts">${amounts.map(renderAmount).join("")}</div>` : "",
        bars.map((metric) => renderBar(metric, compactMetricResetSuffix(card, metric))).join(""),
        extras.map(renderAmount).join(""),
        status ? `<div class="fallback">${escapeHtml(status)}</div>` : "",
      ]
        .filter(Boolean)
        .join("");

      return `<section class="row">
    <div class="head">
      <div class="name">${escapeHtml(compactProviderTitle(card))}</div>
      ${period ? `<div class="period">${escapeHtml(period)}</div>` : ""}
    </div>
    ${body}
  </section>`;
    })
    .join("");
}
