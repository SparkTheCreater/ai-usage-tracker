import { describe, expect, it } from "vitest";
import {
  isDataNotReady,
  isMoonshotAdminKey,
  parseMoonshotBalance,
  parseMoonshotDailyBills,
} from "../../src/index.js";

describe("Kimi / Moonshot 解析器", () => {
  it("按人民币元解析余额", () => {
    expect(
      parseMoonshotBalance({
        code: 0,
        data: {
          available_balance: 86.5,
          voucher_balance: 6.5,
          cash_balance: 80,
        },
      }),
    ).toEqual({
      availableBalance: 86.5,
      voucherBalance: 6.5,
      cashBalance: 80,
    });
  });

  it("缺少 available_balance 时抛出错误而不是编造数字", () => {
    expect(() => parseMoonshotBalance({ data: { cash_balance: 1 } })).toThrow(
      /available_balance/,
    );
  });

  it("日账单按 1 元 = 100,000 单位换算", () => {
    const bills = parseMoonshotDailyBills({
      data: {
        items: [{ amount: 1_350_000 }, { amount: 200_000 }],
      },
    });
    expect(bills.dataNotReady).toBe(false);
    expect(bills.totalYuan).toBeCloseTo(15.5);
    expect(bills.dayCount).toBe(2);
  });

  it("优雅处理 data_not_ready，不把未出账金额写成 0", () => {
    const payload = { error: { type: "data_not_ready", message: "data_not_ready" } };
    expect(isDataNotReady(payload)).toBe(true);
    const bills = parseMoonshotDailyBills(payload, 425);
    expect(bills.dataNotReady).toBe(true);
    expect(bills.totalYuan).toBeNull();
    expect(bills.message).toContain("07:00");
  });

  it("识别企业认证 Admin Key", () => {
    expect(isMoonshotAdminKey("sk-admin-abc")).toBe(true);
    expect(isMoonshotAdminKey("sk-normal")).toBe(false);
  });
});
