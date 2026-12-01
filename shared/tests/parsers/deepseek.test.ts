import { describe, expect, it } from "vitest";
import {
  createDeepSeekConsoleUsageRange,
  deepSeekConsoleCostUrl,
  deepSeekConsoleLegacyCostUrl,
  parseDeepSeekBalance,
  parseDeepSeekCost,
  parseDeepSeekUserSummary,
  parseDeepSeekUserToken,
  pickPreferredBalance,
  readDeepSeekConsoleStatus,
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

  it("从 localStorage.userToken 的 JSON 包装中取出真正的会话 token", () => {
    expect(parseDeepSeekUserToken('{"value":"sess-abc","__version":"0"}')).toBe("sess-abc");
    expect(parseDeepSeekUserToken("sess-abc")).toBe("sess-abc");
    expect(parseDeepSeekUserToken('{"value":null,"__version":"0"}')).toBeUndefined();
    expect(parseDeepSeekUserToken("")).toBeUndefined();
    expect(parseDeepSeekUserToken(null)).toBeUndefined();
  });

  it("识别控制台 HTTP 200 但 code 为 40002/40003 的登录失效", () => {
    expect(readDeepSeekConsoleStatus({ code: 40002, msg: "Missing Token", data: null }, 200)).toEqual(
      expect.objectContaining({ ok: false, unauthorized: true, code: 40002 }),
    );
    expect(
      readDeepSeekConsoleStatus(
        { code: 40003, msg: "Authorization Failed (invalid token)", data: null },
        200,
      ).unauthorized,
    ).toBe(true);
    expect(readDeepSeekConsoleStatus({ code: 0, data: { biz_code: 0, biz_data: {} } }, 200).ok).toBe(
      true,
    );
  });

  it("解析 get_user_summary 的 normal_wallets / bonus_wallets 为余额", () => {
    const balance = parseDeepSeekUserSummary({
      code: 0,
      data: {
        biz_code: 0,
        biz_data: {
          normal_wallets: [{ currency: "CNY", balance: "37.32", token_estimation: "1" }],
          bonus_wallets: [{ currency: "CNY", balance: "10.00" }],
          total_costs: [{ currency: "CNY", amount: "79.59" }],
        },
      },
    });
    expect(balance).toEqual({
      currency: "CNY",
      totalBalance: 47.32,
      grantedBalance: 10,
      toppedUpBalance: 37.32,
    });
    expect(parseDeepSeekUserSummary({ code: 40003, msg: "Authorization Failed (invalid token)" })).toBeUndefined();
    expect(parseDeepSeekUserSummary({ code: 0, data: { biz_code: 0, biz_data: {} } })).toBeUndefined();
  });

  it("汇总 by_api_key/cost 的 series 桶花费，并优先人民币", () => {
    const cost = parseDeepSeekCost({
      code: 0,
      data: {
        biz_code: 0,
        biz_data: {
          start: 1764518400,
          end: 1767196800,
          bucket: "1d",
          data: [
            {
              currency: "USD",
              series: [{ model: "deepseek-v4-flash", buckets: [{ time: 1764518400, cost: "99" }] }],
            },
            {
              currency: "CNY",
              series: [
                {
                  model: "deepseek-v4-flash",
                  buckets: [
                    { time: 1764518400, cost: "1.20" },
                    { time: 1764604800, cost: "2.50" },
                  ],
                },
                { model: "deepseek-v4-pro", buckets: [{ time: 1764518400, cost: "0.30" }] },
              ],
            },
          ],
        },
      },
    });
    expect(cost).toBeCloseTo(4.0);
    expect(
      parseDeepSeekCost({
        code: 0,
        data: { biz_code: 0, biz_data: { data: [] } },
      }),
    ).toBe(0);
    expect(parseDeepSeekCost({ code: 40003, msg: "Authorization Failed (invalid token)" })).toBeUndefined();
  });

  it("按 Asia/Shanghai 自然月计算控制台花费接口的 start/end/tz", () => {
    const now = new Date("2026-12-15T08:00:00+08:00");
    const range = createDeepSeekConsoleUsageRange(now);
    expect(range.tz).toBe(28800);
    expect(range.year).toBe(2026);
    expect(range.month).toBe(12);
    expect(range.start).toBe(Math.floor(Date.parse("2026-11-30T16:00:00.000Z") / 1000));
    expect(range.end).toBe(Math.floor(Date.parse("2026-12-31T16:00:00.000Z") / 1000));
    expect(range.end).toBeGreaterThan(range.start);
    expect(deepSeekConsoleCostUrl(now)).toBe(
      `https://platform.deepseek.com/api/v0/usage/by_api_key/cost?start=${range.start}&end=${range.end}&tz=28800`,
    );
    expect(deepSeekConsoleLegacyCostUrl(now)).toBe(
      "https://platform.deepseek.com/api/v0/usage/cost?month=12&year=2026",
    );
  });
});

  it("汇总 series 中的数字桶和 amount 字段，跳过无效项", () => {
    expect(
      parseDeepSeekCost({
        series: [{ buckets: [1.2, { amount: 0.3 }, "skip"] }, "nope", { buckets: [{ total: 0.5 }] }],
      }),
    ).toBeCloseTo(2.0);
    expect(parseDeepSeekCost({ data: { data: [] } })).toBe(0);
  });

  it("user_summary 在没有人民币钱包时使用其他币种，并跳过无效钱包", () => {
    const summary = parseDeepSeekUserSummary({
      code: 0,
      data: {
        normalWallets: [{ Currency: "USD", amount: 5 }, "bad", { Currency: "USD" }],
        bonusWallets: [{ Currency: "USD", balance: 1 }],
      },
    });
    expect(summary?.currency).toBe("USD");
    expect(summary?.toppedUpBalance).toBe(5);
    expect(summary?.grantedBalance).toBe(1);
    expect(summary?.totalBalance).toBe(6);
  });

  it("兼容根节点就是 buckets 数组，以及数字形式的花费桶", () => {
    expect(parseDeepSeekCost([{ cost: 1.2 }, 0.8, { total: 0.5 }])).toBeCloseTo(2.5);
    expect(parseDeepSeekCost({ buckets: [2, { amount: 1 }] })).toBeCloseTo(3);
  });

  it("缺赠送或充值字段时按 0 计，仅有美元时回退到第一条", () => {
    const infos = parseDeepSeekBalance({
      balance_infos: [{ currency: "USD", total_balance: 3 }],
    });
    expect(pickPreferredBalance(infos)).toEqual({
      currency: "USD",
      totalBalance: 3,
      grantedBalance: 0,
      toppedUpBalance: 0,
    });
  });

  it("控制台状态在 199/300 和业务错误码时不算成功，并读取 message / biz_msg", () => {
    expect(readDeepSeekConsoleStatus({}, 199).ok).toBe(false);
    expect(readDeepSeekConsoleStatus({}, 300).ok).toBe(false);
    expect(readDeepSeekConsoleStatus({}, 200).ok).toBe(true);
    expect(readDeepSeekConsoleStatus({}, 299).ok).toBe(true);
    expect(readDeepSeekConsoleStatus({ code: 1, msg: "busy" }, 200).ok).toBe(false);
    expect(readDeepSeekConsoleStatus({ message: "only-message" }, 200).message).toBe("only-message");
    expect(
      readDeepSeekConsoleStatus({ data: { biz_msg: "nested-only" } }, 200).message,
    ).toBe("nested-only");
    expect(
      readDeepSeekConsoleStatus({ msg: "top", data: { biz_msg: "nested" } }, 200).message,
    ).toBe("top");
  });

  it("biz_code 未授权或非 0 业务码时不把错误体当成花费", () => {
    expect(
      parseDeepSeekCost({
        data: {
          biz_code: 40002,
          biz_data: { data: [{ currency: "CNY", series: [{ buckets: [{ cost: 9 }] }] }] },
        },
      }),
    ).toBeUndefined();
    expect(parseDeepSeekCost({ code: 1, msg: "busy", total_cost: 8.8 })).toBeUndefined();
  });

  it("空钱包数组不回退到 camelCase，空花费组计 0，无效桶不编造花费", () => {
    expect(
      parseDeepSeekUserSummary({
        code: 0,
        data: {
          biz_code: 0,
          biz_data: {
            normal_wallets: [],
            normalWallets: [{ currency: "CNY", balance: 9 }],
            bonus_wallets: [],
          },
        },
      }),
    ).toBeUndefined();
    expect(
      parseDeepSeekUserSummary({
        code: 0,
        data: {
          biz_code: 0,
          biz_data: {
            normal_wallets: [{ currency: "CNY", balance: 1 }],
            bonus_wallets: [],
            bonusWallets: [{ currency: "CNY", balance: 8 }],
          },
        },
      }),
    ).toEqual({
      currency: "CNY",
      totalBalance: 1,
      grantedBalance: 0,
      toppedUpBalance: 1,
    });

    expect(
      parseDeepSeekCost({
        code: 0,
        data: { biz_code: 0, biz_data: { data: [{ currency: "CNY" }] } },
      }),
    ).toBe(0);
    expect(
      parseDeepSeekCost({
        code: 0,
        data: {
          biz_code: 0,
          biz_data: { data: [{ currency: "USD", series: [{ buckets: [{ cost: 99 }] }] }] },
        },
      }),
    ).toBe(99);
    expect(parseDeepSeekCost({ series: [{ buckets: [] }] })).toBe(0);
    expect(parseDeepSeekCost({ buckets: [{}, { foo: 1 }] })).toBeUndefined();
  });

  it("引号包裹的 userToken 会解开，空钱包缺省金额为 0", () => {
    expect(parseDeepSeekUserToken('"sess-quoted"')).toBe("sess-quoted");
  });
