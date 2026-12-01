import { describe, expect, it } from "vitest";
import {
  currencyForKimiSite,
  detectKimiPlatformSite,
  isDataNotReady,
  isMoonshotAdminKey,
  kimiConsoleApiUrl,
  kimiConsoleSpendCutoff,
  KimiConsoleAuthError,
  milliFenToYuan,
  normalizeKimiLocalStorageValue,
  officialApiBaseForSite,
  parseKimiConsoleRefresh,
  parseKimiConsoleUserInfo,
  parseKimiOrganizationAccountInfo,
  parseKimiOrganizationDailyBills,
  parseKimiOrganizationMonthlyBills,
  parseMoonshotBalance,
  parseMoonshotDailyBills,
  resolveKimiConsoleMonthSpend,
  unwrapKimiConsoleData,
  consoleOriginsForSite,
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
    expect(isDataNotReady({ error: { type: "data_not_ready" } })).toBe(true);
    expect(
      isDataNotReady({ error: { message: "temporarily unavailable", type: "data_not_ready" } }),
    ).toBe(true);
    expect(isDataNotReady({}, 425)).toBe(true);
    expect(isDataNotReady({}, 409)).toBe(true);
    expect(isDataNotReady({}, 200)).toBe(false);
    const bills = parseMoonshotDailyBills(payload, 425);
    expect(bills.dataNotReady).toBe(true);
    expect(bills.totalYuan).toBeNull();
    expect(bills.dayCount).toBe(0);
    expect(bills.message).toContain("07:00");
  });

  it("识别企业认证 Admin Key", () => {
    expect(isMoonshotAdminKey("sk-admin-abc")).toBe(true);
    expect(isMoonshotAdminKey("sk-normal")).toBe(false);
  });
});

describe("Kimi 开放平台控制台会话解析", () => {
  it("识别国内站与国际站，避免混用 API 主机", () => {
    expect(detectKimiPlatformSite("https://platform.kimi.com")).toBe("cn");
    expect(detectKimiPlatformSite("https://platform.moonshot.cn")).toBe("cn");
    expect(detectKimiPlatformSite("https://api.moonshot.cn")).toBe("cn");
    expect(detectKimiPlatformSite("https://platform.kimi.ai")).toBe("intl");
    expect(detectKimiPlatformSite("https://api.moonshot.ai/v1")).toBe("intl");
    expect(officialApiBaseForSite("cn")).toBe("https://api.moonshot.cn");
    expect(officialApiBaseForSite("intl")).toBe("https://api.moonshot.ai");
    expect(currencyForKimiSite("cn")).toBe("CNY");
    expect(currencyForKimiSite("intl")).toBe("USD");
  });

  it("组装已验证的控制台 endpoint 路径", () => {
    expect(kimiConsoleApiUrl("https://platform.kimi.com", "userInfo")).toBe(
      "https://platform.kimi.com/api?endpoint=userInfo",
    );
    expect(
      kimiConsoleApiUrl("https://platform.kimi.com", "organizationAccountInfo", { oid: "org-1" }),
    ).toBe("https://platform.kimi.com/api?endpoint=organizationAccountInfo&oid=org-1");
  });

  it("解开 localStorage 可能被引号包裹的 token，并解析 refresh 响应", () => {
    expect(normalizeKimiLocalStorageValue('"tok-abc"')).toBe("tok-abc");
    expect(normalizeKimiLocalStorageValue("tok-abc")).toBe("tok-abc");
    expect(normalizeKimiLocalStorageValue("")).toBeUndefined();
    expect(
      parseKimiConsoleRefresh({ code: 0, data: { token: "n1", rtoken: "r1" } }),
    ).toEqual({ token: "n1", refreshToken: "r1" });
    expect(parseKimiConsoleRefresh({ token: "flat", rtoken: "rflat" })).toEqual({
      token: "flat",
      refreshToken: "rflat",
    });
    expect(parseKimiConsoleRefresh(null)).toEqual({ token: undefined, refreshToken: undefined });
  });

  it("code=401 视为登录失效，不把错误体当成余额", () => {
    expect(() => unwrapKimiConsoleData({ code: 401, msg: "unauthorized" })).toThrow(
      KimiConsoleAuthError,
    );
    expect(() => unwrapKimiConsoleData({ msg: "unauthorized" }, 401)).toThrow(
      KimiConsoleAuthError,
    );
    expect(() => unwrapKimiConsoleData({ msg: "forbidden" }, 403)).toThrow(
      KimiConsoleAuthError,
    );
    expect(unwrapKimiConsoleData({ token: "ok" }, 200)).toEqual({ token: "ok" });
    expect(unwrapKimiConsoleData("not-json", 200)).toBe("not-json");
    expect(unwrapKimiConsoleData(null, 200)).toBeNull();
  });

  it("从 userInfo 读取组织 ID，并从 organizationAccountInfo 按 1 元 = 100,000 毫分解析余额", () => {
    expect(
      parseKimiConsoleUserInfo({
        code: 0,
        data: { organizations: [{ organization: { id: "org-88" } }] },
      }),
    ).toEqual({ organizationIds: ["org-88"] });

    const account = parseKimiOrganizationAccountInfo({
      code: 0,
      data: {
        cur: 8_000_000,
        voucher_cur: 650_000,
        today_consume: 20_000,
        hold_amount: 0,
      },
    });
    expect(account).toEqual({
      cashBalance: 80,
      voucherBalance: 6.5,
      availableBalance: 86.5,
      todayConsumeYuan: 0.2,
      holdAmountYuan: 0,
    });
    expect(milliFenToYuan(100_000)).toBe(1);
  });

  it("缺字段时不编造控制台余额", () => {
    expect(parseKimiOrganizationAccountInfo({ code: 0, data: { today_consume: 1 } })).toBeUndefined();
  });

  it("汇总日账单与当月月账单，并在今日未出账时叠加 today_consume", () => {
    const daily = parseKimiOrganizationDailyBills({
      code: 0,
      data: [
        { date: "2026-12-01", recharge_fee: 1_000_000, voucher_fee: 200_000 },
        { date: "2026-12-02", recharge_fee: 300_000, voucher_fee: 0 },
      ],
    });
    expect(daily.totalYuan).toBeCloseTo(15);
    expect(daily.dayCount).toBe(2);
    expect(daily.dates).toEqual(["2026-12-01", "2026-12-02"]);

    const monthly = parseKimiOrganizationMonthlyBills(
      {
        code: 0,
        data: [
          { date: "2026-11-01", recharge_fee: 9_000_000, voucher_fee: 0 },
          { date: "2026-12-01", recharge_fee: 1_200_000, voucher_fee: 300_000 },
        ],
      },
      new Date("2026-12-15T08:00:00+08:00"),
    );
    expect(monthly.matched).toBe(true);
    expect(monthly.totalYuan).toBeCloseTo(15);

    const now = new Date("2026-12-15T08:00:00+08:00");
    const resolved = resolveKimiConsoleMonthSpend({
      daily,
      monthly,
      todayConsumeYuan: 0.5,
      now,
    });
    expect(resolved.amount).toBeCloseTo(15.5);
    expect(resolved.note).toContain("今日实时消耗");
  });

  it("日账单已含今日时不再重复叠加 today_consume，并给出出账截止说明", () => {
    const now = new Date("2026-12-02T10:00:00+08:00");
    const daily = parseKimiOrganizationDailyBills({
      code: 0,
      data: [{ date: "2026-12-02", recharge_fee: 100_000, voucher_fee: 0 }],
    });
    const resolved = resolveKimiConsoleMonthSpend({
      daily,
      todayConsumeYuan: 1,
      now,
    });
    expect(resolved.amount).toBeCloseTo(1);
    expect(resolved.note).toBeUndefined();

    const cutoff = kimiConsoleSpendCutoff(now);
    expect(cutoff.lastCompleteDate).toBe("2026-12-01");
    expect(cutoff.note).toContain("07:00");
    expect(kimiConsoleSpendCutoff(new Date("2026-12-02T06:30:00+08:00")).lastCompleteDate).toBe(
      "2026-11-30",
    );
    expect(kimiConsoleSpendCutoff(new Date("2026-12-02T07:00:00+08:00")).lastCompleteDate).toBe(
      "2026-12-01",
    );
  });
});

describe("控制台站点与账单回退", () => {
  it("国际站只返回 kimi.ai，国内站把已登录源放在前面并补齐默认源", () => {
    expect(consoleOriginsForSite("intl")).toEqual(["https://platform.kimi.ai"]);
    expect(consoleOriginsForSite("cn", "https://platform.moonshot.cn/")).toEqual([
      "https://platform.moonshot.cn",
      "https://platform.kimi.com",
    ]);
    expect(consoleOriginsForSite("cn")).toEqual([
      "https://platform.kimi.com",
      "https://platform.moonshot.cn",
    ]);
  });

  it("月账单按当前上海自然月匹配合计，日账单行能汇总金额", () => {
    const now = new Date("2026-12-15T08:00:00+08:00");
    const monthly = parseKimiOrganizationMonthlyBills(
      {
        data: {
          bills: [
            { month: "2026-12", amount: 1500000 },
            { month: "2026-11", amount: 900000 },
          ],
        },
      },
      now,
    );
    expect(monthly.fetched).toBe(true);
    expect(monthly.matched).toBe(true);
    expect(monthly.totalYuan).toBeCloseTo(15);

    const daily = parseKimiOrganizationDailyBills({
      code: 0,
      data: [
        { date: "2026-12-10", recharge_fee: 200_000, voucher_fee: 0 },
        { date: "2026-12-11", recharge_fee: 100_000, voucher_fee: 0 },
      ],
    });
    expect(daily.fetched).toBe(true);
    expect(daily.totalYuan).toBeCloseTo(3);
    expect(daily.dates).toContain("2026-12-10");
  });
});

  it("官方日账单支持 items 包装和总额回退", () => {
    const wrapped = parseMoonshotDailyBills({
      data: { items: [{ amount: 200_000 }, { cost: 100_000 }, "skip"] },
    });
    expect(wrapped.totalYuan).toBeCloseTo(3);
    expect(wrapped.dayCount).toBe(2);

    const totalOnly = parseMoonshotDailyBills({ data: { total_amount: 500_000 } });
    expect(totalOnly.totalYuan).toBeCloseTo(5);
    expect(totalOnly.dataNotReady).toBe(false);
    expect(totalOnly.dayCount).toBe(0);
  });

  it("userInfo 支持多种组织字段，并把当前组织放到最前", () => {
    const info = parseKimiConsoleUserInfo({
      code: 0,
      data: {
        organization_list: ["", { org_id: "org-b" }, "org-c"],
        current_organization_id: "org-current",
      },
    });
    expect(info.organizationIds[0]).toBe("org-current");
    expect(info.organizationIds).toContain("org-b");
    expect(info.organizationIds).toContain("org-c");
  });

  it("组织账户可解析代金券、今日消耗和冻结金额", () => {
    const account = parseKimiOrganizationAccountInfo({
      code: 0,
      data: { voucher_cur: 200_000, today_consume: 50_000, hold_amount: 10_000 },
    });
    expect(account?.cashBalance).toBe(0);
    expect(account?.voucherBalance).toBeCloseTo(2);
    expect(account?.availableBalance).toBeCloseTo(2);
    expect(account?.todayConsumeYuan).toBeCloseTo(0.5);
    expect(account?.holdAmountYuan).toBeCloseTo(0.1);
  });

  it("日账单可从 list 字段读取，并跳过没有金额的行", () => {
    const daily = parseKimiOrganizationDailyBills({
      code: 0,
      data: { list: [{ day: "2026-12-01", amount: 100_000 }, { date: "2026-12-02" }] },
    });
    expect(daily.fetched).toBe(true);
    expect(daily.totalYuan).toBeCloseTo(1);
    expect(daily.dayCount).toBe(1);
    expect(daily.dates).toContain("2026-12-01");
  });

  it("无日账单时用当月月账单，未匹配则花费为 0", () => {
    const now = new Date("2026-12-15T08:00:00+08:00");
    const matched = resolveKimiConsoleMonthSpend({
      monthly: { totalYuan: 4.5, matched: true, fetched: true },
      now,
    });
    expect(matched.amount).toBeCloseTo(4.5);

    const unmatched = resolveKimiConsoleMonthSpend({
      monthly: { totalYuan: 9, matched: false, fetched: true },
      now,
    });
    expect(unmatched.amount).toBe(0);

    const todayOnly = resolveKimiConsoleMonthSpend({
      todayConsumeYuan: 1.2,
      now,
    });
    expect(todayOnly.amount).toBeCloseTo(1.2);
  });

  it("localStorage 数字 JSON 与非法 JSON 都能安全处理", () => {
    expect(normalizeKimiLocalStorageValue("123")).toBe("123");
    expect(normalizeKimiLocalStorageValue("{not-json")).toBe("{not-json");
    expect(normalizeKimiLocalStorageValue(JSON.stringify(88))).toBe("88");
  });

  it("日账单根节点可以是数组，非对象时不编造金额", () => {
    const listed = parseMoonshotDailyBills([{ amount: 100_000 }, { amount: 200_000 }]);
    expect(listed.totalYuan).toBeCloseTo(3);
    const empty = parseMoonshotDailyBills({ data: 1 });
    expect(empty.dayCount).toBe(0);
    expect(empty.totalYuan).toBe(0);
    expect(empty.dataNotReady).toBe(false);
  });

  it("userInfo 在 data 非对象时返回空组织列表", () => {
    expect(parseKimiConsoleUserInfo({ code: 0, data: 0 })).toEqual({ organizationIds: [] });
  });

  it("组织账户 data 非对象时不编造余额", () => {
    expect(parseKimiOrganizationAccountInfo({ code: 0, data: "nope" })).toBeUndefined();
  });

  it("月账单跳过无日期和无金额的行，未匹配时花费为 0", () => {
    const now = new Date("2026-12-15T08:00:00+08:00");
    const monthly = parseKimiOrganizationMonthlyBills(
      {
        code: 0,
        data: [
          { amount: 100_000 },
          { month: "2026-11-01", recharge_fee: 900_000 },
          { month: "2026-12-01" },
        ],
      },
      now,
    );
    expect(monthly.fetched).toBe(true);
    expect(monthly.matched).toBe(false);
    expect(monthly.totalYuan).toBe(0);
  });


  it("缺代金券或现金字段时按 0 计，不把缺失写成 1", () => {
    expect(
      parseMoonshotBalance({ data: { available_balance: 12.5 } }),
    ).toEqual({
      availableBalance: 12.5,
      voucherBalance: 0,
      cashBalance: 0,
    });

    const cashOnly = parseKimiOrganizationAccountInfo({
      code: 0,
      data: { cur: 200_000 },
    });
    expect(cashOnly).toEqual({
      cashBalance: 2,
      voucherBalance: 0,
      availableBalance: 2,
      todayConsumeYuan: undefined,
      holdAmountYuan: undefined,
    });
  });

  it("日账单行只有充值或只有代金券时按 0 补齐另一项，空账单合计为 0", () => {
    const rechargeOnly = parseKimiOrganizationDailyBills({
      code: 0,
      data: [{ date: "2026-12-01", recharge_fee: 100_000 }],
    });
    expect(rechargeOnly.totalYuan).toBe(1);
    expect(rechargeOnly.dayCount).toBe(1);

    const voucherOnly = parseKimiOrganizationDailyBills({
      code: 0,
      data: [{ date: "2026-12-01", voucher_fee: 200_000 }],
    });
    expect(voucherOnly.totalYuan).toBe(2);
    expect(voucherOnly.dayCount).toBe(1);

    const empty = parseKimiOrganizationDailyBills({ code: 0, data: [] });
    expect(empty.totalYuan).toBe(0);
    expect(empty.dayCount).toBe(0);
    expect(empty.dates).toEqual([]);

    const skipped = parseKimiOrganizationDailyBills({
      code: 0,
      data: [{ date: "2026-12-01" }],
    });
    expect(skipped.totalYuan).toBe(0);
    expect(skipped.dayCount).toBe(0);
  });

  it("官方日账单在无金额明细时合计为 0，单日金额不被阈值吃掉", () => {
    const single = parseMoonshotDailyBills({
      data: { items: [{ amount: 100_000 }] },
    });
    expect(single.totalYuan).toBe(1);
    expect(single.dayCount).toBe(1);
    expect(single.dataNotReady).toBe(false);

    const noAmounts = parseMoonshotDailyBills({
      data: { items: [{ date: "2026-12-01" }] },
    });
    expect(noAmounts.totalYuan).toBe(0);
    expect(noAmounts.dayCount).toBe(0);
    expect(noAmounts.dataNotReady).toBe(false);
  });

  it("localStorage 只解开带引号的字符串，对象、数组和布尔值保持原文", () => {
    expect(normalizeKimiLocalStorageValue('"tok-quoted"')).toBe("tok-quoted");
    expect(normalizeKimiLocalStorageValue('""')).toBe('""');
    expect(normalizeKimiLocalStorageValue('"   "')).toBe('"   "');
    expect(normalizeKimiLocalStorageValue('"unterminated')).toBe('"unterminated');
    expect(normalizeKimiLocalStorageValue('{"token":"x"}')).toBe('{"token":"x"}');
    expect(normalizeKimiLocalStorageValue("[1,2]")).toBe("[1,2]");
    expect(normalizeKimiLocalStorageValue("true")).toBe("true");
  });
