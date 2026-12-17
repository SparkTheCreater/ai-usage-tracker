import { afterEach, describe, expect, it, vi } from "vitest";
import { GEMINI_WEB_GUIDANCE, GEMINI_WEB_USAGE_URL } from "@ai-usage-tracker/shared";
import {
  collectGeminiWeb,
  GEMINI_WEB_AUTH_EXPIRED_MESSAGE,
  GEMINI_WEB_NO_WINDOWS_MESSAGE,
  GEMINI_WEB_PARSE_ERROR_MESSAGE,
  GEMINI_WEB_RATE_LIMIT_MESSAGE,
  GEMINI_WEB_VERIFICATION_MESSAGE,
} from "../src/adapters/gemini-web.js";

const now = new Date("2026-12-09T08:00:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubCookie(signedIn: boolean) {
  vi.stubGlobal("chrome", {
    cookies: {
      get: vi.fn(async ({ name }: { name: string }) =>
        signedIn && name === "__Secure-1PSID" ? { value: "psid" } : null,
      ),
    },
  });
}

function textResponse(
  body: string,
  options: { status?: number; headers?: Record<string, string>; url?: string } = {},
): Response {
  const res = new Response(body, {
    status: options.status ?? 200,
    headers: options.headers,
  });
  if (options.url) {
    Object.defineProperty(res, "url", { value: options.url });
  }
  return res;
}

const VALID_NESTED_BODY = `)]}'
[{"data":{"viewer":{"if_can_see_usage_limits":{"rpcs":{"getUsageInfo":{"subscriptionTier":"TIER1","pools":[
  {"poolType":"GXU_FIVE_HOURLY","percentageUsed":0.24,"gxu":{"windowRefreshesAt":"2026-12-09T10:00:00.000Z"}},
  {"poolType":"GXU_WEEKLY","percentageUsed":0.0342,"gxu":{"windowRefreshesAt":"2026-12-12T10:00:00.000Z"}}
]}}}}}}]`;

const DENIED_BODY = `)]}'
[{"data":{"viewer":{"if_can_see_usage_limits":{"rpcs":{"getUsageInfo":null}}}},"errors":[
  {"path":["viewer","if_can_see_usage_limits","rpcs","getUsageInfo"],"extensions":{"status":{"code":7}}}
]}]`;

describe("Gemini Web 采集", () => {
  it("未检测到登录 Cookie 时直接返回引导文案，不发起网络请求", async () => {
    stubCookie(false);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectGeminiWeb({ now });
    expect(card.id).toBe("gemini-web");
    expect(card.status).toBe("unavailable");
    expect(card.unofficial).toBe(true);
    expect(card.message).toBe(GEMINI_WEB_GUIDANCE);
    expect(card.metrics).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("成功读取默认账号的 5 小时与每周额度，并附带脱敏诊断", async () => {
    stubCookie(true);
    const fetchMock = vi.fn(async () => textResponse(VALID_NESTED_BODY));
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectGeminiWeb({ now });
    expect(card.status).toBe("ok");
    expect(card.title).toBe("Gemini Pro");
    expect(card.unofficial).toBe(true);
    expect(card.metrics.find((m) => m.id === "five-hour-quota")?.percent).toBeCloseTo(24);
    expect(card.metrics.find((m) => m.id === "weekly-quota")?.percent).toBeCloseTo(3.42);
    expect(card.period?.kind).toBe("quota-window");
    expect(card.period?.end).toBe("2026-12-09T10:00:00.000Z");
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([
        { path: "gemini.u_0.status", value: 200 },
        { path: "gemini.account_slot", value: "/u/0" },
        { path: "gemini.tier", value: "TIER1" },
      ]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      credentials: "include",
      referrer: GEMINI_WEB_USAGE_URL,
    });
  });

  it("默认账号返回权限拒绝（gRPC 7）时自动探测 /u/1 并成功读取", async () => {
    stubCookie(true);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/u/1/")) {
        return textResponse(VALID_NESTED_BODY);
      }
      return textResponse(DENIED_BODY);
    });
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectGeminiWeb({ now });
    expect(card.status).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain("/u/");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/u/1/");
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([
        { path: "gemini.u_0.result", value: "permission_denied" },
        { path: "gemini.account_slot", value: "/u/1" },
      ]),
    );
  });

  it("显式指定 accountIndex 时仅请求对应 /u/N，所有槽位被拒时返回失效提示", async () => {
    stubCookie(true);
    const fetchMock = vi.fn(async () => textResponse(DENIED_BODY));
    vi.stubGlobal("fetch", fetchMock);

    const specified = await collectGeminiWeb({ accountIndex: "6", now });
    expect(specified.status).toBe("unavailable");
    expect(specified.message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/u/6/");

    fetchMock.mockClear();
    const allDenied = await collectGeminiWeb({ now });
    expect(allDenied.status).toBe("unavailable");
    expect(allDenied.message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("遇到 Google 人机验证、登录重定向、HTML 页或 401/403 时返回对应提示", async () => {
    stubCookie(true);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        textResponse("", {
          status: 302,
          headers: { location: "https://www.google.com/sorry/index?continue=..." },
        }),
      ),
    );
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_VERIFICATION_MESSAGE);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        textResponse("<html>verify</html>", {
          status: 200,
          url: "https://google.com/sorry/index",
        }),
      ),
    );
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_VERIFICATION_MESSAGE);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        textResponse("", {
          status: 302,
          headers: { location: "https://accounts.google.com/ServiceLogin" },
        }),
      ),
    );
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("<!doctype html><title>Sign in</title>")));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 401 })));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);
  });

  it("处理 429、5xx、其他非 200 状态码、无额度窗口、结构变更与网络异常", async () => {
    stubCookie(true);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 429 })));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_RATE_LIMIT_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 503 })));
    expect((await collectGeminiWeb({ now })).message).toContain("服务暂时不可用");

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 418 })));
    expect((await collectGeminiWeb({ now })).message).toContain("HTTP 418");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        textResponse(`[{"data":{"viewer":{"rpcs":{"getUsageInfo":{"pools":[]}}}}}]`),
      ),
    );
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_NO_WINDOWS_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse(`[{"data":{"viewer":null}}]`)));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse(`[{"data":{"viewer":{}}}]`)));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_PARSE_ERROR_MESSAGE);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("socket hang up");
      }),
    );
    const netErr = await collectGeminiWeb({ now });
    expect(netErr.status).toBe("unavailable");
    expect(netErr.message).toContain("socket hang up");
    expect(netErr.message).toContain(GEMINI_WEB_GUIDANCE);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw "unknown";
      }),
    );
    expect((await collectGeminiWeb({ now })).message).toContain("读取失败");
  });
});
