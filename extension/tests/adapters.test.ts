import { afterEach, describe, expect, it, vi } from "vitest";
import { collectCursor } from "../src/adapters/cursor.js";
import { collectDeepSeek } from "../src/adapters/deepseek.js";
import { collectGrokBot, GROK_BOT_GUIDANCE } from "../src/adapters/grok-bot.js";
import { collectMoonshot } from "../src/adapters/moonshot.js";
import {
  DEEPSEEK_CONSOLE_EXPIRED_MESSAGE,
  DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE,
  DEEPSEEK_NOT_CONFIGURED_MESSAGE,
  MOONSHOT_NOT_CONFIGURED_MESSAGE,
} from "@ai-usage-tracker/shared";

const now = new Date("2026-12-01T08:00:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function storageArea(initial: Record<string, unknown> = {}) {
  const store = { ...initial };
  return {
    get: vi.fn(async (keys?: string | string[]) => {
      const list = keys === undefined ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
      const result: Record<string, unknown> = {};
      for (const key of list) {
        result[key] = store[key];
      }
      return result;
    }),
    set: vi.fn(async (payload: Record<string, unknown>) => {
      Object.assign(store, payload);
    }),
    remove: vi.fn(async (key: string) => {
      delete store[key];
    }),
  };
}

function stubChrome(options: { cookie?: string; deepseekToken?: string } = {}) {
  const local = storageArea(
    options.deepseekToken ? { deepseekUserToken: options.deepseekToken } : {},
  );
  vi.stubGlobal("chrome", {
    cookies: {
      get: vi.fn(async () => (options.cookie ? { value: options.cookie } : undefined)),
    },
    storage: { local, session: undefined },
  });
}

describe("Cursor 采集", () => {
  it("没有会话 Cookie 时不编造数字", async () => {
    stubChrome();
    const card = await collectCursor(now);
    expect(card.status).toBe("unavailable");
    expect(card.message).toContain("未检测到 cursor.com 登录态");
    expect(card.metrics).toEqual([]);
  });

  it("会话存在但两个接口都失败时提示稍后重试", async () => {
    stubChrome({ cookie: "session-token" });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "down" }, 503)));
    const card = await collectCursor(now);
    expect(card.status).toBe("error");
    expect(card.message).toBe("服务暂时不可用，请稍后重试");
    expect(card.metrics).toEqual([]);
  });

  it("解析出订阅与周期用量，并把整数花费按美分换算", async () => {
    stubChrome({ cookie: "session-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("usage-summary")) {
          return jsonResponse({
            membershipType: "pro_plus",
            billingCycleStart: "2026-11-16T00:00:00.000Z",
            billingCycleEnd: "2026-12-16T00:00:00.000Z",
            individualUsage: {
              plan: { used: 100, limit: 500, autoPercentUsed: 20, apiPercentUsed: 8 },
              onDemand: { usedCents: 2029 },
            },
          });
        }
        return jsonResponse({}, 404);
      }),
    );
    const fetchMock = vi.mocked(fetch);
    const card = await collectCursor(now);
    expect(card.status).toBe("ok");
    const spend = card.metrics.find((item) => item.id === "on-demand");
    expect(spend?.value).toBeCloseTo(20.29);
    const getCall = fetchMock.mock.calls.find((call) => String(call[0]).includes("usage-summary"));
    const postCall = fetchMock.mock.calls.find((call) => String(call[0]).includes("period-usage"));
    expect(getCall?.[1]?.method).toBe("GET");
    expect(getCall?.[1]?.body).toBeUndefined();
    expect(new Headers(getCall?.[1]?.headers).get("Content-Type")).toBeNull();
    expect(postCall?.[1]?.method).toBe("POST");
    expect(postCall?.[1]?.body).toBe("{}");
    expect(new Headers(postCall?.[1]?.headers).get("Content-Type")).toBe("application/json");
  });

  it("已连接但响应没有用量字段时不编造数字", async () => {
    stubChrome({ cookie: "session-token" });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({})));
    const card = await collectCursor(now);
    expect(card.status).toBe("unavailable");
    expect(card.message).toContain("没有可用的用量字段");
    expect(card.metrics).toEqual([]);
  });

  it("没有用量但有诊断字段时仍展示卡片，而不是当作未连接", async () => {
    stubChrome({ cookie: "session-token" });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ membershipType: "hidden" })));
    const card = await collectCursor(now);
    expect(card.status).not.toBe("unavailable");
    expect(card.message ?? "").not.toContain("没有可用的用量字段");
    expect(card.diagnostics?.length).toBeGreaterThan(0);
  });

  it("请求抛出异常时返回错误卡片", async () => {
    stubChrome({ cookie: "session-token" });
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network down");
    }));
    const card = await collectCursor(now);
    expect(card.status).toBe("error");
    expect(card.message).toContain("network down");
    expect(card.metrics).toEqual([]);
  });
});

describe("Grok Bot 采集", () => {
  it("没有会话时提示先登录，不编造额度", async () => {
    stubChrome();
    const card = await collectGrokBot(now);
    expect(card.status).toBe("unavailable");
    expect(card.unofficial).toBe(true);
    expect(card.message).toBe(GROK_BOT_GUIDANCE);
    expect(card.metrics).toEqual([]);
  });

  it("会话存在但接口失败时不编造额度", async () => {
    stubChrome({ cookie: "grok-session" });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "no" }, 401)));
    const card = await collectGrokBot(now);
    expect(card.status).toBe("unavailable");
    expect(card.unofficial).toBe(true);
    expect(card.message).toContain("认证失败");
    expect(card.metrics).toEqual([]);
  });

  it("解析本周额度与重置时间", async () => {
    stubChrome({ cookie: "grok-session" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          usage_percent: 45.3,
          next_reset_at: "2026-12-02T05:53:00.000Z",
        }),
      ),
    );
    const card = await collectGrokBot(now);
    expect(card.status).toBe("ok");
    expect(card.unofficial).toBe(true);
    expect(card.metrics.find((item) => item.id === "weekly-quota")?.percent).toBeCloseTo(45.3);
    expect(card.metrics.find((item) => item.id === "reset")?.text).toContain("12月2日");
    expect(card.period?.start).toBe("2026-11-25T05:53:00.000Z");
    expect(card.period?.end).toBe("2026-12-02T05:53:00.000Z");
    expect(card.period?.kind).toBe("weekly-quota");
  });

  it("响应没有额度字段时不编造数字", async () => {
    stubChrome({ cookie: "grok-session" });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: true })));
    const card = await collectGrokBot(now);
    expect(card.status).toBe("unavailable");
    expect(card.unofficial).toBe(true);
    expect(card.metrics).toEqual([]);
  });

  it("请求抛出异常时带上引导文案", async () => {
    stubChrome({ cookie: "grok-session" });
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network down");
    }));
    const card = await collectGrokBot(now);
    expect(card.status).toBe("unavailable");
    expect(card.unofficial).toBe(true);
    expect(card.message).toContain("network down");
    expect(card.message).toContain(GROK_BOT_GUIDANCE);
  });
});

describe("DeepSeek 采集", () => {
  it("既没有 API Key 也没有控制台 token 时显示未配置", async () => {
    stubChrome();
    const result = await collectDeepSeek({ apiKey: "", history: [], now });
    expect(result.card.status).toBe("not-configured");
    expect(result.card.message).toBe(DEEPSEEK_NOT_CONFIGURED_MESSAGE);
  });

  it("控制台 token 失效时提示刷新页面", async () => {
    stubChrome({ deepseekToken: "expired-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("get_user_summary")) {
          return jsonResponse({ code: 40003, msg: "Authorization Failed (invalid token)" }, 200);
        }
        return jsonResponse({ code: 1, msg: "busy" });
      }),
    );
    const result = await collectDeepSeek({ apiKey: "", history: [], now });
    expect(result.card.status).toBe("unavailable");
    expect(result.card.message).toBe(DEEPSEEK_CONSOLE_EXPIRED_MESSAGE);
    expect(result.card.metrics).toEqual([]);
  });

  it("控制台返回余额与花费时展示来源", async () => {
    stubChrome({ deepseekToken: "user-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("get_user_summary")) {
          return jsonResponse({
            code: 0,
            data: {
              normal_wallets: [{ currency: "CNY", balance: "24.23" }],
              bonus_wallets: [{ currency: "CNY", balance: "0" }],
            },
          });
        }
        if (url.includes("cost")) {
          return jsonResponse({ code: 0, buckets: [{ cost: "1.59" }] });
        }
        return jsonResponse({ code: 0, data: {} });
      }),
    );
    const result = await collectDeepSeek({ apiKey: "", history: [], now });
    expect(result.card.status).toBe("ok");
    expect(result.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(24.23);
    expect(result.card.metrics.find((item) => item.id === "spend")?.value).toBeCloseTo(1.59);
  });

  it("官方余额接口可用时按 CNY 展示余额", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("api.deepseek.com")) {
          return jsonResponse({
            is_available: true,
            balance_infos: [
              { currency: "CNY", total_balance: "24.23", granted_balance: "0", topped_up_balance: "24.23" },
            ],
          });
        }
        return jsonResponse({ error: "no" }, 404);
      }),
    );
    const result = await collectDeepSeek({ apiKey: "sk-test", history: [], now });
    expect(["ok", "degraded", "estimated"]).toContain(result.card.status);
    expect(result.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(24.23);
    expect(result.card.updatedAt).toBe(now.toISOString());
    expect(result.card.diagnostics?.some((item) => item.path === "official.user_balance.status")).toBe(true);
    expect(result.card.message ?? "").not.toContain("过期");
    expect(result.card.metrics.find((item) => item.id === "spend")?.note ?? "").not.toContain("控制台会话");
  });

  it("没有控制台花费时会用余额快照估算", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("api.deepseek.com")) {
          return jsonResponse({
            is_available: true,
            balance_infos: [
              { currency: "CNY", total_balance: "20", granted_balance: "0", topped_up_balance: "20" },
            ],
          });
        }
        return jsonResponse({ error: "no" }, 404);
      }),
    );
    const history = [
      { date: "2026-11-01", balance: 40 },
      { date: "2026-12-01", balance: 20 },
    ];
    const result = await collectDeepSeek({ apiKey: "sk-test", history, now });
    expect(result.card.metrics.find((item) => item.id === "spend")?.estimated).toBe(true);
  });

  it("控制台花费优先于余额估算，诊断会记录 0 状态码和不超过 80 字的消息", async () => {
    stubChrome({ deepseekToken: "user-token" });
    const longOk = "m".repeat(80);
    const tooLong = "m".repeat(81);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("get_user_summary")) {
          return jsonResponse({
            code: 0,
            msg: longOk,
            data: {
              biz_code: 0,
              normal_wallets: [{ currency: "CNY", balance: "20" }],
              bonus_wallets: [{ currency: "CNY", balance: "0" }],
            },
          });
        }
        if (url.includes("cost")) {
          return jsonResponse({ code: 0, msg: tooLong, buckets: [{ cost: "3.5" }] });
        }
        return jsonResponse({ code: 0, data: {} });
      }),
    );
    const history = [
      { date: "2026-11-01", balance: 30 },
      { date: "2026-11-15", balance: 25 },
      { date: "2026-12-01", balance: 20 },
    ];
    const result = await collectDeepSeek({ apiKey: "", history, now });
    expect(result.card.metrics.find((item) => item.id === "spend")?.value).toBeCloseTo(3.5);
    expect(result.card.metrics.find((item) => item.id === "spend")?.estimated).toBeFalsy();
    const paths = result.card.diagnostics ?? [];
    expect(paths.some((item) => item.path.endsWith(".code") && item.value === 0)).toBe(true);
    expect(paths.some((item) => item.path.endsWith(".biz_code") && item.value === 0)).toBe(true);
    expect(paths.some((item) => item.path.endsWith(".msg") && item.value === longOk)).toBe(true);
    expect(paths.some((item) => typeof item.value === "string" && item.value.length > 80)).toBe(false);
  });

  it("仅花费接口未授权时也视为登录失效；官方余额优先于控制台余额", async () => {
    stubChrome({ deepseekToken: "user-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("get_user_summary")) {
          return jsonResponse({ code: 1, msg: "busy" });
        }
        return jsonResponse({ code: 40003, msg: "Authorization Failed (invalid token)" }, 200);
      }),
    );
    const expired = await collectDeepSeek({ apiKey: "", history: [], now });
    expect(expired.card.status).toBe("unavailable");
    expect(expired.card.message).toBe(DEEPSEEK_CONSOLE_EXPIRED_MESSAGE);

    stubChrome({ deepseekToken: "user-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("api.deepseek.com")) {
          return jsonResponse({
            is_available: true,
            balance_infos: [
              { currency: "CNY", total_balance: "10", granted_balance: "0", topped_up_balance: "10" },
            ],
          });
        }
        if (url.includes("get_user_summary")) {
          return jsonResponse({
            code: 0,
            data: {
              normal_wallets: [{ currency: "CNY", balance: "99" }],
              bonus_wallets: [{ currency: "CNY", balance: "0" }],
            },
          });
        }
        return jsonResponse({ code: 0, buckets: [{ cost: "1" }] });
      }),
    );
    const preferred = await collectDeepSeek({ apiKey: "sk-test", history: [], now });
    expect(preferred.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(10);

    stubChrome({ deepseekToken: "user-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("socket down");
      }),
    );
    const failed = await collectDeepSeek({ apiKey: "", history: [], now });
    expect(failed.card.status).toBe("unavailable");
    expect(failed.card.message ?? "").not.toContain("过期");
    expect(failed.card.diagnostics?.some((item) => String(item.path).includes("error"))).toBe(true);
  });

  it("控制台接口未成功且非未授权时提示读取失败，而不是登录过期", async () => {
    stubChrome({ deepseekToken: "user-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("get_user_summary")) {
          return jsonResponse({ code: 0, data: {} });
        }
        return jsonResponse({ code: 1, msg: "busy" });
      }),
    );
    const unparsed = await collectDeepSeek({ apiKey: "", history: [], now });
    expect(unparsed.card.status).toBe("unavailable");
    expect(unparsed.card.message).toBe(DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE);

    stubChrome({ deepseekToken: "user-token" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("get_user_summary")) {
          return jsonResponse({ code: 1, msg: "busy" });
        }
        return jsonResponse({ code: 1, msg: "busy" });
      }),
    );
    const notOk = await collectDeepSeek({ apiKey: "", history: [], now });
    expect(notOk.card.status).toBe("unavailable");
    expect(notOk.card.message).toBe(DEEPSEEK_CONSOLE_FETCH_FAILED_MESSAGE);
  });
});

describe("Kimi 开放平台采集", () => {
  it("既没有 API Key 也没有控制台会话时显示未配置", async () => {
    stubChrome();
    const result = await collectMoonshot({ apiKey: "", history: [], now, session: null });
    expect(result.card.status).toBe("not-configured");
    expect(result.card.message).toBe(MOONSHOT_NOT_CONFIGURED_MESSAGE);
  });

  it("控制台 token 失效时提示重新登录", async () => {
    stubChrome();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ code: 401, message: "unauthorized" }, 401)));
    const result = await collectMoonshot({
      apiKey: "",
      history: [],
      now,
      session: { origin: "https://platform.moonshot.cn", token: "expired" },
    });
    expect(result.card.status).toBe("unavailable");
    expect(result.card.message).toContain("请重新打开并登录");
    expect(result.card.metrics).toEqual([]);
  });

  it("官方余额接口可用时展示余额", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/v1/users/me/balance")) {
          return jsonResponse({
            data: { available_balance: 87.64, voucher_balance: 0, cash_balance: 87.64 },
          });
        }
        return jsonResponse({ data: [] }, 404);
      }),
    );
    const result = await collectMoonshot({ apiKey: "sk-kimi", history: [], now, session: null });
    expect(["ok", "degraded", "estimated"]).toContain(result.card.status);
    expect(result.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(87.64);
  });

  it("控制台会话可用时展示余额和本月花费", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("endpoint=userInfo")) {
          return jsonResponse({ code: 0, data: { organizations: [{ id: "org-1" }] } });
        }
        if (url.includes("endpoint=organizationAccountInfo")) {
          return jsonResponse({ code: 0, data: { cur: 8_764_000, voucher_cur: 0 } });
        }
        if (url.includes("endpoint=organizationDailyBills")) {
          return jsonResponse({
            code: 0,
            data: [{ date: "2026-12-01", recharge_fee: 159_000, voucher_fee: 0 }],
          });
        }
        return jsonResponse({ code: 0, data: [] });
      }),
    );
    const result = await collectMoonshot({
      apiKey: "",
      history: [],
      now,
      session: { origin: "https://platform.moonshot.cn", token: "console-token" },
    });
    expect(result.card.status).toBe("ok");
    expect(result.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(87.64);
    expect(result.card.metrics.find((item) => item.id === "spend")?.value).toBeCloseTo(1.59);
  });

  it("控制台 401 且有 refreshToken 时会刷新后再拉用量", async () => {
    stubChrome();
    let userInfoCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("endpoint=refreshToken")) {
          return jsonResponse({ data: { token: "new-token", rtoken: "new-rt" } });
        }
        if (url.includes("endpoint=userInfo")) {
          userInfoCalls += 1;
          if (userInfoCalls === 1) {
            return jsonResponse({ code: 401, message: "unauthorized" }, 401);
          }
          return jsonResponse({ code: 0, data: { organizations: [{ id: "org-1" }] } });
        }
        if (url.includes("endpoint=organizationAccountInfo")) {
          return jsonResponse({ code: 0, data: { cur: 1_000_000 } });
        }
        if (url.includes("endpoint=organizationDailyBills")) {
          return jsonResponse({
            code: 0,
            data: [{ date: "2026-12-01", recharge_fee: 100_000, voucher_fee: 0 }],
          });
        }
        return jsonResponse({ code: 0, data: [] });
      }),
    );
    const result = await collectMoonshot({
      apiKey: "",
      history: [],
      now,
      session: {
        origin: "https://platform.moonshot.cn",
        token: "expired",
        refreshToken: "rt",
      },
    });
    expect(result.card.status).toBe("ok");
    expect(result.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(10);
  });

  it("Admin Key 可用官方日账单作为本月花费", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/v1/users/me/balance")) {
          return jsonResponse({
            data: { available_balance: 87.64, voucher_balance: 0, cash_balance: 87.64 },
          });
        }
        if (url.includes("daily_bills")) {
          return jsonResponse({
            data: [{ date: "2026-12-01", amount: 200_000 }],
          });
        }
        return jsonResponse({ data: [] }, 404);
      }),
    );
    const result = await collectMoonshot({
      apiKey: "sk-admin-test",
      history: [],
      now,
      session: null,
    });
    expect(["ok", "degraded"]).toContain(result.card.status);
    expect(result.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(87.64);
    expect(result.card.metrics.find((item) => item.id === "spend")?.value).toBeCloseTo(2);
  });

  it("没有控制台花费时可用余额快照估算，并标明估算", async () => {
    stubChrome();
    const later = new Date("2026-12-15T08:00:00.000Z");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/v1/users/me/balance")) {
          return jsonResponse({
            data: { available_balance: 80, voucher_balance: 0, cash_balance: 80 },
          });
        }
        return jsonResponse({ data: [] }, 404);
      }),
    );
    const result = await collectMoonshot({
      apiKey: "sk-kimi",
      history: [
        { date: "2026-12-01", balance: 100 },
        { date: "2026-12-14", balance: 82 },
      ],
      now: later,
      session: null,
    });
    expect(result.card.status).toBe("estimated");
    const spend = result.card.metrics.find((item) => item.id === "spend");
    expect(spend?.estimated).toBe(true);
    expect(typeof spend?.value).toBe("number");
    expect(result.card.message).toContain("请登录开放平台控制台");
  });

  it("官方 Key 与登录站点不匹配时给出站点提示", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("api.moonshot.cn") && url.includes("balance")) {
          return jsonResponse({ error: "unauthorized" }, 401);
        }
        if (url.includes("endpoint=userInfo")) {
          return jsonResponse({ code: 0, data: { organizations: [{ id: "org-1" }] } });
        }
        if (url.includes("endpoint=organizationAccountInfo")) {
          return jsonResponse({ code: 0, data: { cur: 1_000_000 } });
        }
        if (url.includes("endpoint=organizationDailyBills")) {
          return jsonResponse({
            code: 0,
            data: [{ date: "2026-12-01", recharge_fee: 0, voucher_fee: 0 }],
          });
        }
        return jsonResponse({ code: 0, data: [] });
      }),
    );
    const result = await collectMoonshot({
      apiKey: "sk-kimi",
      history: [],
      now,
      session: { origin: "https://platform.moonshot.cn", token: "console-token" },
    });
    expect(result.card.message ?? "").toMatch(/站点不匹配|未能读取|API Key/);
    expect(result.card.metrics.find((item) => item.id === "balance")?.value).toBeCloseTo(10);
  });

  it("控制台无组织时给出提示；服务端 5xx 时提示稍后重试", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("endpoint=userInfo")) {
          return jsonResponse({ code: 0, data: { name: "no-org" } });
        }
        return jsonResponse({ code: 0, data: {} });
      }),
    );
    const missingOrg = await collectMoonshot({
      apiKey: "",
      history: [],
      now,
      session: { origin: "https://platform.moonshot.cn", token: "console-token" },
    });
    expect(missingOrg.card.status).toBe("unavailable");
    expect(missingOrg.card.message).toContain("未能读取余额或本月花费");

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "down" }, 503)));
    const down = await collectMoonshot({
      apiKey: "",
      history: [],
      now,
      session: { origin: "https://platform.moonshot.cn", token: "console-token" },
    });
    expect(down.card.status).toBe("unavailable");
    expect(down.card.message).toContain("未能读取余额或本月花费");
  });

  it("已登录但解析不到余额和花费时不编造数字", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("endpoint=userInfo")) {
          return jsonResponse({ code: 0, data: { organizations: [{ id: "org-1" }] } });
        }
        if (url.includes("endpoint=organizationAccountInfo")) {
          return jsonResponse({ code: 0, data: {} });
        }
        return jsonResponse({ error: "no" }, 500);
      }),
    );
    const result = await collectMoonshot({
      apiKey: "",
      history: [],
      now,
      session: { origin: "https://platform.moonshot.cn", token: "console-token" },
    });
    expect(result.card.status).toBe("unavailable");
    expect(result.card.message).toContain("未能读取余额或本月花费");
    expect(result.card.metrics).toEqual([]);
  });

  it("refresh 未返回新 token 时保持失效提示；官方余额非认证错误会停止重试", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("endpoint=refreshToken")) {
          return jsonResponse({ data: { rtoken: "only-refresh" } });
        }
        if (url.includes("endpoint=userInfo")) {
          return jsonResponse({ code: 401 }, 401);
        }
        return jsonResponse({ error: "down" }, 503);
      }),
    );
    const expired = await collectMoonshot({
      apiKey: "",
      history: [],
      now,
      session: {
        origin: "https://platform.moonshot.cn",
        token: "expired",
        refreshToken: "rt",
      },
    });
    expect(expired.card.status).toBe("unavailable");

    const officialDown = await collectMoonshot({
      apiKey: "sk-kimi",
      history: [],
      now,
      session: null,
    });
    expect(officialDown.card.status).toBe("unavailable");
    expect(officialDown.card.message).toContain("已配置 API Key，但未能读取余额");
  });

  it("Admin Key 遇到未出账或账单接口失败时保留提示，不编造花费", async () => {
    stubChrome();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/v1/users/me/balance")) {
          return jsonResponse({
            data: { available_balance: 10, voucher_balance: 0, cash_balance: 10 },
          });
        }
        if (url.includes("daily_bills")) {
          return jsonResponse({ error: { type: "data_not_ready" } }, 200);
        }
        return jsonResponse({}, 404);
      }),
    );
    const notReady = await collectMoonshot({
      apiKey: "sk-admin-test",
      history: [],
      now,
      session: null,
    });
    expect(notReady.card.metrics.find((item) => item.id === "balance")?.value).toBe(10);
    expect(notReady.card.message ?? "").toContain("尚未出账");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/v1/users/me/balance")) {
          return jsonResponse({
            data: { available_balance: 10, voucher_balance: 0, cash_balance: 10 },
          });
        }
        if (url.includes("daily_bills")) {
          return jsonResponse({ error: "no" }, 500);
        }
        return jsonResponse({}, 404);
      }),
    );
    const failed = await collectMoonshot({
      apiKey: "sk-admin-test",
      history: [],
      now,
      session: null,
    });
    expect(failed.card.message ?? "").toContain("官方日账单接口读取失败");
  });
});
