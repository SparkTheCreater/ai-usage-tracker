import { afterEach, describe, expect, it, vi } from "vitest";
import { GEMINI_WEB_GUIDANCE } from "@ai-usage-tracker/shared";
import {
  collectGeminiWeb,
  GEMINI_WEB_AUTH_EXPIRED_MESSAGE,
  GEMINI_WEB_NO_WINDOWS_MESSAGE,
  GEMINI_WEB_PARSE_ERROR_MESSAGE,
  GEMINI_WEB_RATE_LIMIT_MESSAGE,
  GEMINI_WEB_REDIRECT_MESSAGE,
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
  options: { status?: number; headers?: Record<string, string>; url?: string; type?: string } = {},
): Response {
  const res = new Response(body, {
    status: options.status ?? 200,
    headers: options.headers,
  });
  if (options.url) {
    Object.defineProperty(res, "url", { value: options.url });
  }
  if (options.type) {
    Object.defineProperty(res, "type", { value: options.type });
  }
  return res;
}

function opaqueRedirectResponse(): Response {
  return {
    type: "opaqueredirect",
    status: 0,
    ok: false,
    url: "",
    headers: new Headers(),
    text: vi.fn(async () => ""),
  } as unknown as Response;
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

const EMPTY_WINDOWS_BODY = `[{"data":{"viewer":{"rpcs":{"getUsageInfo":{"pools":[]}}}}}]`;
const DISABLED_GATE_BODY = `[{"data":{"viewer":{"status":{"featureGates":{"canSeeUsageLimits":false}}}},"path":[]}]`;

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

  it("成功读取默认账号的 5 小时与每周额度，使用 redirect: manual 且不传递无效跨源 referrer", async () => {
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
    const requestInit = fetchMock.mock.calls[0]?.[1];
    expect(requestInit).toMatchObject({
      method: "GET",
      credentials: "include",
      redirect: "manual",
    });
    expect(requestInit).not.toHaveProperty("referrer");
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

  it("多账号自动探测时，遇到免费账号无窗口或 canSeeUsageLimits=false 会继续探测 /u/1–/u/3", async () => {
    stubCookie(true);

    // /u/0 返回空 pools，/u/1 返回 Pro 用量
    const probeAfterEmpty = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/u/1/")) {
        return textResponse(VALID_NESTED_BODY);
      }
      return textResponse(EMPTY_WINDOWS_BODY);
    });
    vi.stubGlobal("fetch", probeAfterEmpty);
    const fromSlot1 = await collectGeminiWeb({ now });
    expect(fromSlot1.status).toBe("ok");
    expect(fromSlot1.diagnostics).toEqual(
      expect.arrayContaining([
        { path: "gemini.u_0.result", value: "no_windows" },
        { path: "gemini.account_slot", value: "/u/1" },
      ]),
    );

    // /u/0 返回 canSeeUsageLimits=false，/u/1 权限拒绝，/u/2 返回 Pro 用量
    const probeAfterDisabledGate = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/u/2/")) {
        return textResponse(VALID_NESTED_BODY);
      }
      if (url.includes("/u/1/")) {
        return textResponse(DENIED_BODY);
      }
      return textResponse(DISABLED_GATE_BODY);
    });
    vi.stubGlobal("fetch", probeAfterDisabledGate);
    const fromSlot2 = await collectGeminiWeb({ now });
    expect(fromSlot2.status).toBe("ok");
    expect(probeAfterDisabledGate).toHaveBeenCalledTimes(3);
    expect(fromSlot2.diagnostics).toEqual(
      expect.arrayContaining([
        { path: "gemini.u_0.result", value: "no_windows" },
        { path: "gemini.u_1.result", value: "permission_denied" },
        { path: "gemini.account_slot", value: "/u/2" },
      ]),
    );

    // /u/0 无窗口且其余槽位均无权限时，保留无窗口提示
    const noWindowsThenDenied = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/u/")) {
        return textResponse(DENIED_BODY);
      }
      return textResponse(DISABLED_GATE_BODY);
    });
    vi.stubGlobal("fetch", noWindowsThenDenied);
    const noneFound = await collectGeminiWeb({ now });
    expect(noneFound.status).toBe("unavailable");
    expect(noneFound.message).toBe(GEMINI_WEB_NO_WINDOWS_MESSAGE);
    expect(noWindowsThenDenied).toHaveBeenCalledTimes(4);
  });

  it("显式指定 accountIndex 时仅请求对应 /u/N，不跨槽位探测", async () => {
    stubCookie(true);
    const deniedFetch = vi.fn(async () => textResponse(DENIED_BODY));
    vi.stubGlobal("fetch", deniedFetch);

    const specified = await collectGeminiWeb({ accountIndex: "6", now });
    expect(specified.status).toBe("unavailable");
    expect(specified.message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);
    expect(deniedFetch).toHaveBeenCalledTimes(1);
    expect(String(deniedFetch.mock.calls[0]?.[0])).toContain("/u/6/");

    const emptyFetch = vi.fn(async () => textResponse(EMPTY_WINDOWS_BODY));
    vi.stubGlobal("fetch", emptyFetch);
    const specifiedEmpty = await collectGeminiWeb({ accountIndex: "0", now });
    expect(specifiedEmpty.status).toBe("unavailable");
    expect(specifiedEmpty.message).toBe(GEMINI_WEB_NO_WINDOWS_MESSAGE);
    expect(emptyFetch).toHaveBeenCalledTimes(1);
    expect(String(emptyFetch.mock.calls[0]?.[0])).toContain("/u/0/");

    deniedFetch.mockClear();
    vi.stubGlobal("fetch", deniedFetch);
    const allDenied = await collectGeminiWeb({ now });
    expect(allDenied.status).toBe("unavailable");
    expect(allDenied.message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);
    expect(deniedFetch).toHaveBeenCalledTimes(4);
  });

  it("在 Chrome MV3 opaqueredirect、显式 3xx、人机验证、HTML 登录页或 401/403 时返回清晰提示", async () => {
    stubCookie(true);

    // 真实浏览器 redirect: "manual" 命中的 opaqueredirect
    const opaque = opaqueRedirectResponse();
    vi.stubGlobal("fetch", vi.fn(async () => opaque));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_REDIRECT_MESSAGE);
    expect(opaque.text).not.toHaveBeenCalled();

    // 可读 302 Location 指向人机验证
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

    // 最终 URL 为人机验证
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

    // 可读 302 Location 指向账号登录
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

    // 其他 302 Location
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        textResponse("", {
          status: 302,
          headers: { location: "https://gemini.google.com/app" },
        }),
      ),
    );
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_REDIRECT_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("<!doctype html><title>Sign in</title>")));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 401 })));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_AUTH_EXPIRED_MESSAGE);
  });

  it("处理 429、5xx、其他非 200 状态码、未登录、结构变更与网络异常", async () => {
    stubCookie(true);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 429 })));
    expect((await collectGeminiWeb({ now })).message).toBe(GEMINI_WEB_RATE_LIMIT_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 503 })));
    expect((await collectGeminiWeb({ now })).message).toContain("服务暂时不可用");

    vi.stubGlobal("fetch", vi.fn(async () => textResponse("", { status: 418 })));
    expect((await collectGeminiWeb({ now })).message).toContain("HTTP 418");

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
