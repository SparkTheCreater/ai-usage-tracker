import { describe, expect, it } from "vitest";
import {
  DEEPSEEK_BALANCE_HINT,
  DEEPSEEK_NOT_CONFIGURED_MESSAGE,
  createCalendarMonthPeriod,
  presentDeepSeekUsage,
} from "../src/index.js";

const period = createCalendarMonthPeriod(new Date("2026-12-01T08:00:00.000Z"));

describe("DeepSeek 免 Key 展示", () => {
  it("既没有 API Key 也未登录控制台时才显示未配置", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: false,
      period,
    });
    expect(card.status).toBe("not-configured");
    expect(card.message).toBe(DEEPSEEK_NOT_CONFIGURED_MESSAGE);
    expect(card.metrics).toHaveLength(0);
  });

  it("未填 API Key 但控制台已返回花费时，仍展示本月花费并提示可补填 Key 查看余额", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      cost: 12.68,
      costFromConsole: true,
      period,
    });
    expect(card.status).toBe("degraded");
    expect(card.message).toBe(DEEPSEEK_BALANCE_HINT);
    const spend = card.metrics.find((item) => item.id === "spend");
    expect(spend?.value).toBe(12.68);
    expect(spend?.estimated).toBeFalsy();
    expect(card.metrics.find((item) => item.id === "balance")).toBeUndefined();
  });

  it("未填 API Key 时可用控制台余额加花费完整展示", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      balance: { currency: "CNY", totalBalance: 47.32, grantedBalance: 0, toppedUpBalance: 47.32 },
      cost: 3.5,
      costFromConsole: true,
      period,
    });
    expect(card.status).toBe("ok");
    expect(card.message).toBeUndefined();
    expect(card.metrics.find((item) => item.id === "balance")?.value).toBe(47.32);
    expect(card.metrics.find((item) => item.id === "spend")?.value).toBe(3.5);
  });

  it("已登录但接口都失败时不显示未配置，而是给出可操作的失败说明", () => {
    const card = presentDeepSeekUsage({
      hasApiKey: false,
      hasUserToken: true,
      period,
    });
    expect(card.status).toBe("unavailable");
    expect(card.message).toContain("已检测到控制台登录");
    expect(card.message).toContain(DEEPSEEK_BALANCE_HINT);
  });
});
