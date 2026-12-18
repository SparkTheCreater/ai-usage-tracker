import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID,
  MUSE_GUIDANCE,
  MUSE_URL,
} from "@ai-usage-tracker/shared";
import {
  collectMuse,
  isSameMuseOrigin,
  MUSE_AUTH_EXPIRED_MESSAGE,
  MUSE_RATE_LIMIT_MESSAGE,
  MUSE_REDIRECT_MESSAGE,
} from "../src/adapters/muse.js";

const now = new Date("2026-12-18T02:00:00.000Z");

const VALID_FLIGHT_BODY = [
  '0:{"a":"$@1","f":"","b":"build-1"}',
  '1:{"success":true,"subscription":{"tier":{"name":"Muse 免费版"},"usageRowLabel":"免费版","usage":{"state":"METERED","percentUsed":2,"resetsAt":1798119671,"quotaStatus":"SUFFICIENT"},"statusSubtitle":"周限额重置时间：12月24日","topupBalance":40000000,"topupTotal":40000000,"topupRowLabel":"额外的使用额度","topupRowValueLabel":"已使用 0%（剩余 10 亿个词元）"}}',
].join("\n");

function stubMuseCookies(cookies: Array<{ name: string; value: string }>) {
  vi.stubGlobal("chrome", {
    cookies: {
      getAll: vi.fn(async () => cookies),
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Muse 适配器", () => {
  it("无 cookie 时返回不可用并引导打开 muse.ai", async () => {
    stubMuseCookies([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectMuse(now);
    expect(card.id).toBe("muse");
    expect(card.status).toBe("unavailable");
    expect(card.message).toBe(MUSE_GUIDANCE);
    expect(card.metrics).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("使用默认 next-action ID 成功拉取用量并保留脱敏诊断信息", async () => {
    stubMuseCookies([{ name: "__session", value: "ok" }]);
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(init?.method).toBe("POST");
      expect(init?.credentials).toBe("include");
      expect(headers["Next-Action"]).toBe(DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID);
      expect(headers.Accept).toBe("text/x-component");
      return new Response(VALID_FLIGHT_BODY, { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectMuse(now);
    expect(card.status).toBe("ok");
    expect(card.title).toBe("Muse 免费版");
    expect(card.metrics.find((m) => m.id === "weekly-quota")?.percent).toBe(2);
    expect(card.metrics.find((m) => m.id === "topup-quota")?.percent).toBe(0);
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([
        { path: "muse.action_source", value: "default" },
        { path: "muse.quota_status", value: "SUFFICIENT" },
      ]),
    );
  });

  it("默认 action ID 失效时从页面 chunk 动态发现最新 action ID 并重试成功", async () => {
    stubMuseCookies([{ name: "__session", value: "ok" }]);
    const freshActionId = "11223344556677889900aabbccddeeff11223344";
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === MUSE_URL && init?.method === "POST") {
        const headers = init.headers as Record<string, string>;
        if (headers["Next-Action"] === DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID) {
          return new Response("Not Found", { status: 404 });
        }
        if (headers["Next-Action"] === freshActionId) {
          return new Response(VALID_FLIGHT_BODY, { status: 200 });
        }
      }
      if (url === MUSE_URL && init?.method === "GET") {
        return new Response(
          '<html><script src="/_next/static/chunks/app/page-xyz.js"></script></html>',
          { status: 200 },
        );
      }
      if (url === "https://muse.ai/_next/static/chunks/app/page-xyz.js") {
        return new Response(
          `createServerReference("${freshActionId}",callServer,void 0,findSourceMapURL,"fetchSubscriptionAction")`,
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectMuse(now);
    expect(card.status).toBe("ok");
    expect(card.metrics.find((m) => m.id === "weekly-quota")?.percent).toBe(2);
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([
        { path: "muse.action_source", value: "discovered" },
        { path: "muse.discovery.found", value: true },
      ]),
    );
  });

  it("处理 401/403、重定向、429 与网络异常，绝不编造数字", async () => {
    stubMuseCookies([{ name: "__session", value: "ok" }]);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unauthorized", { status: 401 })));
    const authCard = await collectMuse(now);
    expect(authCard.status).toBe("unavailable");
    expect(authCard.message).toBe(MUSE_AUTH_EXPIRED_MESSAGE);
    expect(authCard.metrics).toEqual([]);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 302 })));
    const redirectCard = await collectMuse(now);
    expect(redirectCard.status).toBe("unavailable");
    expect(redirectCard.message).toBe(MUSE_REDIRECT_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("Too Many Requests", { status: 429 })));
    const rateCard = await collectMuse(now);
    expect(rateCard.status).toBe("unavailable");
    expect(rateCard.message).toBe(MUSE_RATE_LIMIT_MESSAGE);

    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    const errCard = await collectMuse(now);
    expect(errCard.status).toBe("unavailable");
    expect(errCard.message).toContain("network down");
    expect(errCard.diagnostics).toEqual(
      expect.arrayContaining([{ path: "muse.network_error", value: true }]),
    );
  });

  it("支持 declarativeNetRequest 时配置 Origin/Referer/Sec-Fetch-Site 会话规则以通过 Next.js 校验", async () => {
    const updateSessionRules = vi.fn(async () => undefined);
    vi.stubGlobal("chrome", {
      cookies: { getAll: vi.fn(async () => [{ name: "__session", value: "ok" }]) },
      declarativeNetRequest: { updateSessionRules },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(VALID_FLIGHT_BODY, { status: 200 })));

    const card = await collectMuse(now);
    expect(card.status).toBe("ok");
    expect(updateSessionRules).toHaveBeenCalledWith(
      expect.objectContaining({
        removeRuleIds: [11001],
        addRules: [
          expect.objectContaining({
            id: 11001,
            condition: expect.objectContaining({
              urlFilter: "||muse.ai/",
              tabIds: [-1],
            }),
          }),
        ],
      }),
    );
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([{ path: "muse.dnr_rule", value: "ok" }]),
    );
  });
  it("Server Action 返回 opaqueredirect 时提示登录或地区重定向", async () => {
    stubMuseCookies([{ name: "__session", value: "ok" }]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        type: "opaqueredirect",
        status: 0,
        ok: false,
        headers: new Headers(),
        url: "",
        text: async () => "",
      })),
    );
    const card = await collectMuse(now);
    expect(card.status).toBe("unavailable");
    expect(card.message).toBe(MUSE_REDIRECT_MESSAGE);
    expect(card.metrics).toEqual([]);
  });

  it("declarativeNetRequest 写入规则失败时记录诊断并继续请求", async () => {
    vi.stubGlobal("chrome", {
      cookies: { getAll: vi.fn(async () => [{ name: "__session", value: "ok" }]) },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => {
          throw new Error("dnr unavailable");
        }),
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(VALID_FLIGHT_BODY, { status: 200 })));
    const card = await collectMuse(now);
    expect(card.status).toBe("ok");
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([{ path: "muse.dnr_rule", value: "error" }]),
    );
  });

  it("动态发现时页面跳转到外域则提示登录失效，且不会携带 Cookie 请求外域 chunk", async () => {
    stubMuseCookies([{ name: "__session", value: "ok" }]);
    const fetched: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        fetched.push(url);
        if (url === MUSE_URL && init?.method === "POST") {
          return new Response("Not Found", { status: 404 });
        }
        if (url === MUSE_URL && init?.method === "GET") {
          const res = new Response("<html></html>", { status: 200 });
          Object.defineProperty(res, "url", { value: "https://accounts.example.com/login" });
          return res;
        }
        return new Response("unexpected", { status: 500 });
      }),
    );
    const card = await collectMuse(now);
    expect(card.status).toBe("unavailable");
    expect(card.message).toBe(MUSE_AUTH_EXPIRED_MESSAGE);
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([{ path: "muse.discovery.redirected", value: true }]),
    );
    expect(fetched.every((u) => u.startsWith("https://muse.ai/"))).toBe(true);
  });

  it("动态发现时跳过页面中引用的外域 chunk", async () => {
    stubMuseCookies([{ name: "__session", value: "ok" }]);
    const fetched: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        fetched.push(url);
        if (url === MUSE_URL && init?.method === "POST") {
          return new Response("Not Found", { status: 404 });
        }
        if (url === MUSE_URL && init?.method === "GET") {
          return new Response(
            '<html><script src="https://evil.example.com/_next/static/chunks/app/page-x.js"></script></html>',
            { status: 200 },
          );
        }
        return new Response("unexpected", { status: 500 });
      }),
    );
    const card = await collectMuse(now);
    expect(card.status).toBe("unavailable");
    expect(fetched).not.toContain("https://evil.example.com/_next/static/chunks/app/page-x.js");
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([{ path: "muse.discovery.chunks", value: 0 }]),
    );
  });

  it("请求带超时信号，超时中止时返回不可用且不编造数字", async () => {
    stubMuseCookies([{ name: "__session", value: "ok" }]);
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    vi.stubGlobal("fetch", fetchMock);
    const card = await collectMuse(now);
    expect(card.status).toBe("unavailable");
    expect(card.metrics).toEqual([]);
    expect(card.updatedAt).toBe(now.toISOString());
  });

  it("没有 chrome 全局对象时不抛错", async () => {
    vi.stubGlobal("chrome", undefined);
    const card = await collectMuse(now);
    expect(card.status).toBe("unavailable");
    expect(card.message).toBe(MUSE_GUIDANCE);
  });

  it("同源判断只接受 https://muse.ai", () => {
    expect(isSameMuseOrigin("https://muse.ai/settings")).toBe(true);
    expect(isSameMuseOrigin("https://www.muse.ai/")).toBe(false);
    expect(isSameMuseOrigin("http://muse.ai/")).toBe(false);
    expect(isSameMuseOrigin("not a url")).toBe(false);
    expect(isSameMuseOrigin(undefined)).toBe(false);
  });
});
