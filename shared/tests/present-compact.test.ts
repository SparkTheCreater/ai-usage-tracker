import { describe, expect, it } from "vitest";
import {
  compactMetricLabel,
  compactProviderTitle,
  compactStatusText,
  computeWidgetWindowHeight,
  createCalendarMonthPeriod,
  formatCompactDate,
  formatCompactDateTime,
  formatCompactPeriod,
  makeCard,
  normalizeEnabledProviders,
  parseOptionalEnabledProviders,
  resolveDisplayedProviders,
  WIDGET_WINDOW_HEIGHT_PX,
  compactMetricValue,
  isCompactVisibleMetric,
  ensureCompactSheetCards,
  renderCompactSheetHtml,
} from "../src/index.js";

describe("精简展示", () => {
  it("把周期格式化为短日期，周额度只显示重置时间", () => {
    const month = createCalendarMonthPeriod(new Date("2026-12-15T08:00:00+08:00"));
    expect(formatCompactPeriod(month)).toBe("12/1 – 12/31");
    expect(
      formatCompactPeriod({
        start: "2026-11-05T16:00:00.000Z",
        end: "2026-12-05T16:00:00.000Z",
        timeZone: "Asia/Shanghai",
        kind: "subscription-cycle",
        label: "11月6日 – 12月6日",
      }),
    ).toBe("11/6 – 12/6");
    expect(
      formatCompactPeriod({
        start: "2026-11-27T05:53:00.000Z",
        end: "2026-12-04T05:53:00.000Z",
        timeZone: "Asia/Shanghai",
        kind: "weekly-quota",
        label: "重置 2026年12月4日 13:53",
      }),
    ).toBe("12/4 13:53");
    expect(formatCompactDateTime(new Date("2026-12-01T07:38:00.000Z"))).toBe("12/1 15:38");
    expect(formatCompactDate(new Date("2026-12-01T07:38:00.000Z"))).toBe("12/1");
    expect(formatCompactDate(new Date("2026-11-30T16:00:00.000Z"))).toBe("12/1");
  });

  it("精简服务名与进度条标签，去掉解释性文字", () => {
    expect(compactProviderTitle(makeCard("deepseek"))).toBe("DeepSeek");
    expect(compactProviderTitle(makeCard("moonshot"))).toBe("Kimi");
    expect(compactProviderTitle(makeCard("cursor", { title: "Cursor Pro+" }))).toBe("Cursor Pro+");
    expect(compactProviderTitle(makeCard("grok-bot"))).toBe("Grok Bot");
    expect(compactMetricLabel({ id: "auto-pool", label: "Included（Cursor）", kind: "progress" })).toBe(
      "Included",
    );
    expect(compactMetricLabel({ id: "api-pool", label: "Others（第三方）", kind: "progress" })).toBe(
      "Others",
    );
    expect(
      compactMetricLabel({ id: "on-demand", label: "On-Demand 按需计费", kind: "currency" }),
    ).toBe("On-Demand");
  });

  it("无数据时只用极短状态词，有数据时不展示长说明", () => {
    expect(compactStatusText(makeCard("deepseek", { status: "not-configured" }))).toBe("未登录");
    expect(compactStatusText(makeCard("deepseek", { status: "unavailable", message: "很长的说明" }))).toBe(
      "—",
    );
    expect(
      compactStatusText(
        makeCard("deepseek", {
          status: "ok",
          metrics: [{ id: "balance", label: "余额", kind: "balance", value: 1, unit: "CNY" }],
        }),
      ),
    ).toBeUndefined();
  });

  it("渲染四家模块时只保留名称、金额、用量和日期，不含来源或诊断", () => {
    const html = renderCompactSheetHtml([
      makeCard("deepseek", {
        status: "ok",
        period: createCalendarMonthPeriod(new Date("2026-12-15T08:00:00+08:00")),
        message: "已检测到控制台登录，但未能读取余额或花费。填写 API Key 可同步显示余额",
        metrics: [
          {
            id: "balance",
            label: "余额",
            kind: "balance",
            value: 47.32,
            unit: "CNY",
            note: "来源：控制台会话",
          },
          {
            id: "spend",
            label: "本月花费",
            kind: "spend",
            value: 12.68,
            unit: "CNY",
            note: "日账单通常在次日 07:00 前出账",
          },
        ],
        diagnostics: [{ path: "console.get_user_summary.status", value: 200 }],
      }),
      makeCard("cursor", {
        title: "Cursor Pro+",
        status: "ok",
        period: {
          start: "2026-11-05T16:00:00.000Z",
          end: "2026-12-05T16:00:00.000Z",
          timeZone: "Asia/Shanghai",
          kind: "subscription-cycle",
          label: "11月6日 – 12月6日",
        },
        metrics: [
          { id: "auto-pool", label: "Included（Cursor）", kind: "progress", percent: 71 },
          { id: "api-pool", label: "Others（第三方）", kind: "progress", percent: 23 },
          { id: "on-demand", label: "On-Demand 按需计费", kind: "currency", value: 20.29, unit: "USD" },
        ],
      }),
    ]);
    expect(html).toContain("DeepSeek");
    expect(html).toContain("¥47.32");
    expect(html).toContain("¥12.68");
    expect(html).toContain("12/1 – 12/31");
    expect(html).toContain("Cursor Pro+");
    expect(html).toContain("11/6 – 12/6");
    expect(html).toContain("Included");
    expect(html).toContain("Others");
    expect(html).toContain("On-Demand");
    expect(html).toContain("$20.29");
    expect(html).not.toContain("来源");
    expect(html).not.toContain("控制台会话");
    expect(html).not.toContain("填写 API Key");
    expect(html).not.toContain("07:00");
    expect(html).not.toContain("诊断");
    expect(html).not.toContain("按需计费");
    expect(html).not.toContain("第三方");
  });

  it("无快照或缺少某家服务时仍渲染四行骨架，而不是单独一个破折号", () => {
    const empty = renderCompactSheetHtml([]);
    expect(empty).toContain("DeepSeek");
    expect(empty).toContain("Kimi");
    expect(empty).toContain("Cursor");
    expect(empty).toContain("Grok Bot");
    expect(empty.match(/class="row"/g)?.length).toBe(4);
    expect(empty).not.toBe('<div class="row"><div class="fallback">—</div></div>');
    expect(empty).toContain('class="name">DeepSeek<');
    expect(empty).toContain('class="fallback">—<');

    const fromNull = renderCompactSheetHtml(undefined);
    expect(fromNull.match(/class="row"/g)?.length).toBe(4);

    const partial = renderCompactSheetHtml([
      makeCard("deepseek", {
        status: "ok",
        metrics: [{ id: "balance", label: "余额", kind: "balance", value: 1, unit: "CNY" }],
      }),
    ]);
    expect(partial).toContain("¥1.00");
    expect(partial).toContain("Kimi");
    expect(partial).toContain("Cursor");
    expect(partial).toContain("Grok Bot");
    expect(partial.match(/class="row"/g)?.length).toBe(4);
    expect(ensureCompactSheetCards([]).map((card) => card.id)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
    ]);
  });
});

  it("无效周期只要求起止任一非法即空白，Cursor 空标题回退为 Cursor", () => {
    expect(formatCompactPeriod({ start: "bad", end: "2026-12-01T00:00:00.000Z", timeZone: "Asia/Shanghai", kind: "calendar-month" })).toBe("");
    expect(formatCompactPeriod({ start: "2026-12-01T00:00:00.000Z", end: "bad", timeZone: "Asia/Shanghai", kind: "calendar-month" })).toBe("");
    expect(compactProviderTitle({ ...makeCard("cursor"), title: "" })).toBe("Cursor");
  });

  it("进度、文本与暂无数据的可见性和取值，以及 0% 进度条", () => {
    expect(isCompactVisibleMetric({ id: "reset", label: "重置", kind: "datetime", text: "12/4 13:53" })).toBe(false);
    expect(isCompactVisibleMetric({ id: "auto-pool", label: "Included", kind: "progress", percent: 0 })).toBe(true);
    expect(isCompactVisibleMetric({ id: "auto-pool", label: "Included", kind: "progress" })).toBe(false);
    expect(isCompactVisibleMetric({ id: "note", label: "说明", kind: "text", text: "hello" })).toBe(true);
    expect(isCompactVisibleMetric({ id: "note", label: "说明", kind: "text", text: "暂无数据" })).toBe(false);
    expect(compactMetricValue({ id: "auto-pool", label: "Included", kind: "progress", percent: 71 })).toBe("71%");
    expect(compactMetricValue({ id: "note", label: "说明", kind: "text", text: "hello" })).toBe("hello");
    expect(compactMetricValue({ id: "note", label: "说明", kind: "text", text: "暂无数据" })).toBe("—");

    expect(
      compactStatusText(makeCard("cursor", { status: "ok", metrics: [{ id: "auto-pool", label: "Included", kind: "progress", percent: 71 }] })),
    ).toBeUndefined();
    expect(
      compactStatusText(makeCard("deepseek", { status: "unavailable", metrics: [{ id: "note", label: "说明", kind: "text", text: "hello" }] })),
    ).toBe("—");
    expect(
      compactStatusText(makeCard("deepseek", { status: "unavailable", metrics: [{ id: "reset", label: "重置", kind: "datetime", text: "12/4 13:53" }] })),
    ).toBe("—");
    expect(
      compactStatusText(makeCard("deepseek", { status: "unavailable", metrics: [{ id: "spend", label: "本月", kind: "spend", text: "暂无数据" }] })),
    ).toBe("—");
    expect(
      compactStatusText(makeCard("deepseek", { status: "ok", metrics: [{ id: "spend", label: "本月", kind: "spend", text: "已出账" }] })),
    ).toBeUndefined();

    const zeroBar = renderCompactSheetHtml([
      makeCard("cursor", {
        status: "ok",
        metrics: [{ id: "auto-pool", label: "Included", kind: "progress", percent: 0 }],
      }),
    ]);
    expect(zeroBar).toContain("width:0%");
    const filledBar = renderCompactSheetHtml([
      makeCard("cursor", {
        status: "ok",
        metrics: [{ id: "auto-pool", label: "Included", kind: "progress", percent: 71 }],
      }),
    ]);
    expect(filledBar).toContain("width:71%");
    expect(zeroBar).not.toContain('class="amounts"');
  });

describe("自定义展示工具筛选与高度计算", () => {
  it("规范化展示工具列表：去重、按固定顺序排列，缺省或全非法时回退全部", () => {
    expect(parseOptionalEnabledProviders(undefined)).toBeUndefined();
    expect(parseOptionalEnabledProviders("deepseek")).toBeUndefined();
    expect(parseOptionalEnabledProviders([])).toBeUndefined();
    expect(parseOptionalEnabledProviders(["unknown"])).toBeUndefined();
    expect(parseOptionalEnabledProviders(["grok-bot", "deepseek", "deepseek", "bad"])).toEqual([
      "deepseek",
      "grok-bot",
    ]);

    expect(normalizeEnabledProviders(undefined)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
    ]);
    expect(normalizeEnabledProviders([])).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
    ]);
    expect(normalizeEnabledProviders(["cursor", "deepseek"])).toEqual(["deepseek", "cursor"]);
  });

  it("合并快照与本地覆写工具列表，无交集时回退快照列表", () => {
    expect(resolveDisplayedProviders(undefined, undefined)).toEqual([
      "deepseek",
      "moonshot",
      "cursor",
      "grok-bot",
    ]);
    expect(resolveDisplayedProviders(["deepseek", "cursor"], undefined)).toEqual([
      "deepseek",
      "cursor",
    ]);
    expect(resolveDisplayedProviders(["deepseek", "moonshot", "cursor"], ["cursor", "grok-bot"])).toEqual([
      "cursor",
    ]);
    expect(resolveDisplayedProviders(["cursor"], ["deepseek"])).toEqual(["cursor"]);
    expect(resolveDisplayedProviders(undefined, ["deepseek"])).toEqual(["deepseek"]);
  });

  it("按已启用列表筛选渲染卡片并补齐缺失占位，并按工具组合计算小组件高度", () => {
    const cards = [
      makeCard("deepseek", {
        status: "ok",
        metrics: [{ id: "balance", label: "余额", kind: "balance", value: 10, unit: "CNY" }],
      }),
      makeCard("moonshot", {
        status: "ok",
        metrics: [{ id: "balance", label: "可用余额", kind: "balance", value: 20, unit: "CNY" }],
      }),
    ];
    expect(ensureCompactSheetCards(cards, ["cursor", "deepseek"]).map((card) => card.id)).toEqual([
      "deepseek",
      "cursor",
    ]);

    const html = renderCompactSheetHtml(cards, ["deepseek", "cursor"]);
    expect(html).toContain("DeepSeek");
    expect(html).toContain("Cursor");
    expect(html).not.toContain("Kimi");
    expect(html).not.toContain("Grok Bot");
    expect(html.match(/class="row"/g)?.length).toBe(2);

    expect(computeWidgetWindowHeight()).toBe(WIDGET_WINDOW_HEIGHT_PX);
    expect(computeWidgetWindowHeight(["deepseek"])).toBeLessThan(WIDGET_WINDOW_HEIGHT_PX);
    expect(computeWidgetWindowHeight(["deepseek", "cursor"])).toBe(
      computeWidgetWindowHeight(["deepseek"]) + computeWidgetWindowHeight(["cursor"]) - 61,
    );
  });
});
