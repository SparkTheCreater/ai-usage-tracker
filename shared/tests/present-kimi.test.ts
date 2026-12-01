import { describe, expect, it } from "vitest";
import {
  MOONSHOT_NOT_CONFIGURED_MESSAGE,
  createCalendarMonthPeriod,
  presentMoonshotUsage,
} from "../src/index.js";

const now = new Date("2026-12-15T08:00:00+08:00");
const period = createCalendarMonthPeriod(now);

describe("Kimi / Moonshot 开放平台展示与免 Key 降级", () => {
  it("未填 Key 且无控制台会话时，引导登录开放平台，不编造数字", () => {
    const card = presentMoonshotUsage({
      hasApiKey: false,
      hasConsoleSession: false,
      period,
      now,
    });
    expect(card.status).toBe("not-configured");
    expect(card.message).toBe(MOONSHOT_NOT_CONFIGURED_MESSAGE);
    expect(card.metrics).toEqual([]);
    expect(card.title).toBe("Kimi / Moonshot 开放平台");
  });

  it("仅有控制台会话时展示余额、本月花费、周期和数据来源", () => {
    const card = presentMoonshotUsage({
      hasApiKey: false,
      hasConsoleSession: true,
      period,
      now,
      site: "cn",
      balance: { availableBalance: 86.5, cashBalance: 80, voucherBalance: 6.5 },
      balanceSource: "console-session",
      spendYuan: 15.5,
      spendSource: "console-session",
      cutoffNote: "日账单数据截止 12月14日；当日账单通常在次日 07:00（北京时间）前出账",
    });
    expect(card.status).toBe("ok");
    expect(card.period?.kind).toBe("calendar-month");
    expect(card.period?.label).toContain("12月1日");
    const balance = card.metrics.find((item) => item.id === "balance");
    const spend = card.metrics.find((item) => item.id === "spend");
    expect(balance?.value).toBeCloseTo(86.5);
    expect(balance?.unit).toBe("CNY");
    expect(balance?.note).toContain("现金 80 / 代金券 6.5");
    expect(balance?.note).toContain("来源：控制台会话");
    expect(spend?.value).toBeCloseTo(15.5);
    expect(spend?.note).toContain("来源：控制台会话");
    expect(spend?.note).toContain("07:00");
    expect(spend?.estimated).toBeFalsy();
  });

  it("填写 API Key 后余额走官方 API，本月花费仍优先使用控制台会话", () => {
    const card = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: true,
      period,
      now,
      balance: { availableBalance: 10, cashBalance: 10, voucherBalance: 0 },
      balanceSource: "official-api",
      spendYuan: 3.2,
      spendSource: "console-session",
    });
    expect(card.metrics.find((item) => item.id === "balance")?.note).toContain("来源：官方 API");
    expect(card.metrics.find((item) => item.id === "spend")?.note).toContain("来源：控制台会话");
    expect(card.metrics.find((item) => item.id === "spend")?.estimated).toBeFalsy();
  });

  it("只有 Key 没有控制台会话时，不编造本月花费，可回退到估算并标明来源", () => {
    const card = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
      balance: { availableBalance: 10, cashBalance: 10, voucherBalance: 0 },
      balanceSource: "official-api",
      spendYuan: 2,
      spendSource: "balance-estimate",
      spendEstimated: true,
      message: "个人 API Key 无法读取官方月消费，请登录开放平台控制台以获取本月花费；目前已用余额快照估算",
    });
    expect(card.status).toBe("estimated");
    expect(card.metrics.find((item) => item.id === "spend")?.estimated).toBe(true);
    expect(card.metrics.find((item) => item.id === "spend")?.note).toContain("来源：余额快照估算");
    expect(card.message).toContain("请登录开放平台控制台");
  });

  it("已登录但解析失败时给出可操作提示，不生成假数字", () => {
    const card = presentMoonshotUsage({
      hasApiKey: false,
      hasConsoleSession: true,
      period,
      now,
    });
    expect(card.status).toBe("unavailable");
    expect(card.metrics).toEqual([]);
    expect(card.message).toContain("platform.kimi.com");
    expect(card.message).toContain("未能读取");
  });

  it("无余额无花费时优先展示采集给出的具体原因", () => {
    const card = presentMoonshotUsage({
      hasApiKey: false,
      hasConsoleSession: true,
      period,
      now,
      message: "开放平台控制台暂时不可用，请稍后重试",
    });
    expect(card.status).toBe("unavailable");
    expect(card.metrics).toEqual([]);
    expect(card.message).toBe("开放平台控制台暂时不可用，请稍后重试");
  });
});

  it("只有 API Key 但读不到数据时提示登录控制台，不编造数字", () => {
    const card = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
    });
    expect(card.status).toBe("unavailable");
    expect(card.metrics).toEqual([]);
    expect(card.message).toContain("已配置 API Key");
  });

  it("有余额但没有花费时降级展示，估算但无金额时也保持 degraded", () => {
    const missingSpend = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
      balance: { availableBalance: 10, cashBalance: 10, voucherBalance: 0 },
      balanceSource: "official-api",
    });
    expect(missingSpend.status).toBe("degraded");
    expect(missingSpend.metrics.find((item) => item.id === "balance")?.value).toBe(10);

    const estimatedMissing = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
      balance: { availableBalance: 10, cashBalance: 10, voucherBalance: 0 },
      spendEstimated: true,
    });
    expect(estimatedMissing.status).toBe("degraded");
  });

  it("国际站余额使用美元单位", () => {
    const card = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: true,
      period,
      now,
      site: "intl",
      balance: { availableBalance: 12, cashBalance: 12, voucherBalance: 0 },
      spendYuan: 1,
    });
    expect(card.metrics.find((item) => item.id === "balance")?.unit).toBe("USD");
    expect(card.metrics.find((item) => item.id === "spend")?.unit).toBe("USD");
  });

  it("仅现金或仅来源时仍展示余额备注，并尊重显式币种与传入时间", () => {
    const cashOnly = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
      balance: { availableBalance: 10, cashBalance: 10, voucherBalance: 0 },
      balanceSource: "official-api",
    });
    expect(cashOnly.metrics.find((item) => item.id === "balance")?.note).toContain("现金 10 / 代金券 0");
    expect(cashOnly.updatedAt).toBe(now.toISOString());

    const sourceOnly = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
      balance: { availableBalance: 0, cashBalance: 0, voucherBalance: 0 },
      balanceSource: "official-api",
    });
    expect(sourceOnly.metrics.find((item) => item.id === "balance")?.note).toBe("来源：官方 API");

    const usd = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
      currency: "USD",
      site: "cn",
      balance: { availableBalance: 8, cashBalance: 8, voucherBalance: 0 },
    });
    expect(usd.metrics.find((item) => item.id === "balance")?.unit).toBe("USD");

    const noNote = presentMoonshotUsage({
      hasApiKey: true,
      hasConsoleSession: false,
      period,
      now,
      balance: { availableBalance: 0, cashBalance: 0, voucherBalance: 0 },
    });
    expect(noNote.metrics.find((item) => item.id === "balance")?.note).toBeUndefined();
    expect(noNote.message).toBeUndefined();
  });
