import { describe, expect, it } from "vitest";
import {
  parseDeepSeekBalance,
  parseDeepSeekCost,
  pickPreferredBalance,
} from "../../src/index.js";

describe("DeepSeek 解析器", () => {
  it("解析 balance_infos，并优先使用人民币余额", () => {
    const infos = parseDeepSeekBalance({
      is_available: true,
      balance_infos: [
        {
          currency: "USD",
          total_balance: "3.20",
          granted_balance: "0.00",
          topped_up_balance: "3.20",
        },
        {
          currency: "CNY",
          total_balance: "47.32",
          granted_balance: "10.00",
          topped_up_balance: "37.32",
        },
      ],
    });
    expect(infos).toHaveLength(2);
    expect(pickPreferredBalance(infos)).toEqual({
      currency: "CNY",
      totalBalance: 47.32,
      grantedBalance: 10,
      toppedUpBalance: 37.32,
    });
  });

  it("也能解析没有 balance_infos 的控制台余额对象", () => {
    const infos = parseDeepSeekBalance({
      data: { currency: "CNY", total_balance: "19.80", granted_balance: "0", topped_up_balance: "19.80" },
    });
    expect(pickPreferredBalance(infos)).toEqual({
      currency: "CNY",
      totalBalance: 19.8,
      grantedBalance: 0,
      toppedUpBalance: 19.8,
    });
  });

  it("支持包在 data 里的响应，缺失字段时不编造余额", () => {
    expect(parseDeepSeekBalance({ data: { balance_infos: [] } })).toEqual([]);
    expect(parseDeepSeekBalance({ hello: true })).toEqual([]);
    const onlyUsd = parseDeepSeekBalance({
      balance_infos: [{ currency: "USD", total_balance: 1 }],
    });
    expect(pickPreferredBalance(onlyUsd)?.currency).toBe("USD");
  });

  it("汇总 buckets[].cost 作为本月花费", () => {
    expect(
      parseDeepSeekCost({
        buckets: [{ cost: "1.20" }, { cost: 2.5 }, { cost: "0.30" }],
      }),
    ).toBeCloseTo(4.0);
    expect(parseDeepSeekCost({ data: { buckets: [{ amount: 3 }] } })).toBe(3);
    expect(parseDeepSeekCost({ total_cost: "8.8" })).toBe(8.8);
    expect(parseDeepSeekCost({ buckets: [] })).toBeUndefined();
  });
});
