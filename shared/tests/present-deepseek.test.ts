import { describe, expect, it } from "vitest";
import {
  DEEPSEEK_CONSOLE_EXPIRED_MESSAGE,
  DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE,
  DEEPSEEK_NOT_CONFIGURED_MESSAGE,
  createCalendarMonthPeriod,
  presentDeepSeekUsage,
} from "../src/index.js";

const now = new Date("2026-12-01T08:00:00.000Z");
const period = createCalendarMonthPeriod(now);

describe("DeepSeek 免 Key 展示", () => {
  it("既没有 API Key 也未登录控制台时才显示未配置", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: false,
      period,
      now,
    });
    expect(card.status).toBe("not-configured");
    expect(card.message).toBe(DEEPSEEK_NOT_CONFIGURED_MESSAGE);
    expect(card.metrics).toHaveLength(0);
  });

  it("未填 API Key 但控制台已返回花费时，仍展示本月花费并提示刷新控制台查看余额", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      cost: 12.68,
      costFromConsole: true,
      spendSource: "console-session",
      period,
      now,
    });
    expect(card.status).toBe("degraded");
    expect(card.message).toContain("未能读取余额");
    const spend = card.metrics.find((item) => item.id === "spend");
    expect(spend?.value).toBe(12.68);
    expect(spend?.estimated).toBeFalsy();
    expect(spend?.note).toContain("来源：控制台会话");
    expect(card.metrics.find((item) => item.id === "balance")).toBeUndefined();
  });

  it("未填 API Key 时可用控制台余额加花费完整展示，并标明数据来源", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      balance: { currency: "CNY", totalBalance: 47.32, grantedBalance: 10, toppedUpBalance: 37.32 },
      balanceSource: "console-session",
      cost: 3.5,
      costFromConsole: true,
      spendSource: "console-session",
      period,
      now,
    });
    expect(card.status).toBe("ok");
    expect(card.message).toBeUndefined();
    const balance = card.metrics.find((item) => item.id === "balance");
    expect(balance?.value).toBe(47.32);
    expect(balance?.note).toContain("赠送 10 / 充值 37.32");
    expect(balance?.note).toContain("来源：控制台会话");
    const spend = card.metrics.find((item) => item.id === "spend");
    expect(spend?.value).toBe(3.5);
    expect(spend?.note).toContain("来源：控制台会话");
  });

  it("已登录但接口都失败时给出可操作提示，并保留脱敏诊断信息", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      period,
      now,
      diagnostics: [
        { path: "console.get_user_summary.status", value: 200 },
        { path: "console.get_user_summary.code", value: 40003 },
      ],
    });
    expect(card.status).toBe("unavailable");
    expect(card.message).toBe(DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE);
    expect(card.message).not.toContain("填写 API Key");
    expect(card.metrics).toEqual([]);
    expect(card.diagnostics).toEqual([
      { path: "console.get_user_summary.status", value: 200 },
      { path: "console.get_user_summary.code", value: 40003 },
    ]);
  });

  it("token 失效时提示刷新控制台页面，不编造数字", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      consoleUnauthorized: true,
      period,
      now,
      diagnostics: [{ path: "console.by_api_key_cost.code", value: 40003 }],
    });
    expect(card.status).toBe("unavailable");
    expect(card.message).toBe(DEEPSEEK_CONSOLE_EXPIRED_MESSAGE);
    expect(card.metrics).toEqual([]);
  });
});

  it("没有控制台花费时可用余额估算，并标明估算来源", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: true,
      hasUserToken: false,
      balance: { currency: "CNY", totalBalance: 20, grantedBalance: 0, toppedUpBalance: 20 },
      balanceSource: "official-api",
      estimate: { amount: 1.59, warning: "余额快照天数不足" },
      period,
      now,
    });
    expect(card.status).toBe("estimated");
    const spend = card.metrics.find((item) => item.id === "spend");
    expect(spend?.value).toBeCloseTo(1.59);
    expect(spend?.estimated).toBe(true);
    expect(spend?.note).toContain("来源：余额快照估算");
    expect(card.message).toContain("余额快照天数不足");
    const balance = card.metrics.find((item) => item.id === "balance");
    expect(balance?.note).toBe("赠送 0 / 充值 20 · 来源：官方 API");
  });

  it("已登录控制台但未能解析花费时给出提示", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: true,
      hasUserToken: true,
      balance: { currency: "CNY", totalBalance: 20, grantedBalance: 0, toppedUpBalance: 20 },
      balanceSource: "official-api",
      period,
      now,
    });
    expect(card.status).toBe("degraded");
    expect(card.message).toContain("未能解析本月花费");
    const spend = card.metrics.find((item) => item.id === "spend");
    expect(spend?.text).toBe("暂无数据");
  });

  it("无控制台会话但有官方花费时按金额展示，花费为 0 也保留", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: true,
      hasUserToken: false,
      cost: 0,
      period,
      now,
    });
    expect(card.status).toBe("degraded");
    expect(card.metrics.find((item) => item.id === "spend")?.value).toBe(0);
    expect(card.updatedAt).toBe(now.toISOString());
    expect(card.metrics.find((item) => item.id === "spend")?.unit).toBe("CNY");
  });

  it("控制台已标记花费来源但金额缺失时不误报解析失败；估算为 0 时展示 0", () => {
    const consoleMissing = presentDeepSeekUsage({
      hasApiKey: true,
      hasUserToken: true,
      balance: { currency: "USD", totalBalance: 8, grantedBalance: 0, toppedUpBalance: 8 },
      balanceSource: "official-api",
      costFromConsole: true,
      period,
      now,
    });
    expect(consoleMissing.message ?? "").not.toContain("未能解析本月花费");
    expect(consoleMissing.metrics.find((item) => item.id === "balance")?.unit).toBe("USD");
    expect(consoleMissing.metrics.find((item) => item.id === "balance")?.note).toContain("赠送 0 / 充值 8");

    const zeroEstimate = presentDeepSeekUsage({
      hasApiKey: true,
      hasUserToken: false,
      balance: { currency: "CNY", totalBalance: 0, grantedBalance: 0, toppedUpBalance: 0 },
      estimate: { amount: 0 },
      period,
      now,
    });
    expect(zeroEstimate.metrics.find((item) => item.id === "spend")?.value).toBe(0);
    expect(zeroEstimate.metrics.find((item) => item.id === "spend")?.estimated).toBe(true);
    expect(zeroEstimate.metrics.find((item) => item.id === "balance")?.note).toBeUndefined();

    const sourceOnly = presentDeepSeekUsage({
      hasApiKey: true,
      hasUserToken: false,
      balance: { currency: "CNY", totalBalance: 0, grantedBalance: 0, toppedUpBalance: 0 },
      balanceSource: "official-api",
      cost: 1,
      period,
      now,
    });
    expect(sourceOnly.metrics.find((item) => item.id === "balance")?.note).toBe("来源：官方 API");

    const inferredSource = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      cost: 2.5,
      costFromConsole: true,
      period,
      now,
    });
    expect(inferredSource.metrics.find((item) => item.id === "spend")?.note).toContain("来源：控制台会话");
    expect(inferredSource.status).toBe("degraded");
  });
