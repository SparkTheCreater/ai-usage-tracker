import { afterEach, describe, expect, it, vi } from "vitest";
import { NOTEBOOKLM_GUIDANCE } from "@ai-usage-tracker/shared";
import { collectNotebookLM } from "../src/adapters/notebooklm.js";

const now = new Date("2026-12-01T08:00:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubLoggedInCookie(): void {
  vi.stubGlobal("chrome", {
    cookies: {
      get: vi.fn(async ({ name }: { name: string }) =>
        name === "__Secure-1PSID" ? { value: "google-psid" } : undefined,
      ),
    },
  });
}

function makeBatchResponse(rpcId: string, data: unknown, status = 200): Response {
  const frame = JSON.stringify([["wrb.fr", rpcId, JSON.stringify(data), null, null, null, "generic"]]);
  return new Response(`)]}'\n\n${frame.length}\n${frame}\n`, { status });
}

function makePageResponse(
  html: string,
  options: { status?: number; url?: string } = {},
): Response {
  const response = new Response(html, { status: options.status ?? 200 });
  if (options.url) {
    Object.defineProperty(response, "url", { value: options.url });
  }
  return response;
}

const VALID_HTML = `
  <script>
    window.WIZ_global_data = {
      "SNlM0e": "csrf-token-123",
      "cfb2h": "boq_labs-tailwind-frontend_20261201.01_p0",
      "FdrFJe": "-1234567890"
    };
  </script>
`;

describe("collectNotebookLM", () => {
  it("未检测到 Google 登录 Cookie 时直接返回 unavailable 且不请求网络", async () => {
    vi.stubGlobal("chrome", { cookies: { get: vi.fn(async () => undefined) } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectNotebookLM(now);
    expect(card.id).toBe("notebooklm");
    expect(card.status).toBe("unavailable");
    expect(card.unofficial).toBe(true);
    expect(card.message).toBe(NOTEBOOKLM_GUIDANCE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("首页重定向到 Google 登录页时返回 unavailable", async () => {
    stubLoggedInCookie();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        makePageResponse("<html>Sign in</html>", {
          status: 200,
          url: "https://accounts.google.com/v3/signin",
        }),
      ),
    );

    const card = await collectNotebookLM(now);
    expect(card.status).toBe("unavailable");
    expect(card.message).toBe(NOTEBOOKLM_GUIDANCE);
  });

  it("读取实时算力双窗口与 Pro 层级，并记录脱敏诊断信息", async () => {
    stubLoggedInCookie();
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === "https://notebook.google.com/") {
        return makePageResponse(VALID_HTML, { url: "https://notebook.google.com/" });
      }
      if (url.includes("rpcids=SatQRc")) {
        return makeBatchResponse("SatQRc", [
          [null, null, null, null, [null, null, null, null, null, null, true]],
        ]);
      }
      if (url.includes("rpcids=ZwVcOc")) {
        return makeBatchResponse("ZwVcOc", [[null, [6, 500, 300, 500000, 2]]]);
      }
      if (url.includes("rpcids=EylDcb")) {
        return makeBatchResponse("EylDcb", [
          1,
          [
            [null, null, null, null, 1, [1796126400, 0], 32.5, 67.5],
            [null, null, null, null, 2, [1796644800, 0], 11, 89],
          ],
        ]);
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectNotebookLM(now);
    expect(card.status).toBe("ok");
    expect(card.title).toBe("NotebookLM Pro");
    expect(card.unofficial).toBe(true);
    expect(card.period?.kind).toBe("rolling-quota");
    expect(card.metrics.find((m) => m.id === "rolling-quota")?.percent).toBe(32.5);
    expect(card.metrics.find((m) => m.id === "weekly-quota")?.percent).toBe(11);
    expect(card.diagnostics).toEqual(
      expect.arrayContaining([
        { path: "notebooklm.page.status", value: 200 },
        { path: "notebooklm.quota_summary.status", value: 200 },
        { path: "notebooklm.quota_summary.rpc_status", value: 1 },
      ]),
    );
    expect(JSON.stringify(card.diagnostics)).not.toContain("csrf-token-123");
  });

  it("第一个域名失败时回退到 notebooklm.google.com，并在未开启算力计量时回退到笔记本容量", async () => {
    stubLoggedInCookie();
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === "https://notebook.google.com/") {
        return makePageResponse("error", { status: 503 });
      }
      if (url === "https://notebooklm.google.com/") {
        return makePageResponse(VALID_HTML, { url: "https://notebooklm.google.com/" });
      }
      if (url.includes("rpcids=SatQRc")) {
        return makeBatchResponse("SatQRc", [
          [null, null, null, null, [null, null, null, null, null, null, false]],
        ]);
      }
      if (url.includes("rpcids=ZwVcOc")) {
        return makeBatchResponse("ZwVcOc", [[null, [6, 100, 50, 500000, 1]]]);
      }
      if (url.includes("rpcids=wXbhsf")) {
        return makeBatchResponse("wXbhsf", [[["Notebook A"], ["Notebook B"], ["Notebook C"]]]);
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const card = await collectNotebookLM(now);
    expect(card.status).toBe("ok");
    expect(card.title).toBe("NotebookLM");
    expect(card.metrics).toEqual([
      {
        id: "notebooks",
        label: "笔记本数",
        kind: "progress",
        percent: 3,
        note: "3 / 100",
      },
    ]);
    // computeMeteringEnabled === false 时不应调用 ListQuotaSummary
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("rpcids=EylDcb"))).toBe(false);
  });

  it("算力接口 SKIPPED 或失败且无容量数据时返回 unavailable，网络异常时吞掉错误", async () => {
    stubLoggedInCookie();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url === "https://notebook.google.com/") {
          return makePageResponse(VALID_HTML);
        }
        if (url.includes("rpcids=SatQRc")) {
          return new Response("server error", { status: 500 });
        }
        if (url.includes("rpcids=ZwVcOc")) {
          return new Response(")]}'\n[[\"er\",\"ZwVcOc\",\"Auth expired\"]]", { status: 200 });
        }
        if (url.includes("rpcids=EylDcb")) {
          return makeBatchResponse("EylDcb", [2, []]);
        }
        return new Response("not found", { status: 404 });
      }),
    );

    const unavailable = await collectNotebookLM(now);
    expect(unavailable.status).toBe("unavailable");
    expect(unavailable.message).toBe(NOTEBOOKLM_GUIDANCE);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const failed = await collectNotebookLM(now);
    expect(failed.status).toBe("unavailable");
    expect(failed.message).toContain("network down");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw "raw-error";
      }),
    );
    const failedRaw = await collectNotebookLM(now);
    expect(failedRaw.status).toBe("unavailable");
    expect(failedRaw.message).toContain("读取失败");
  });

  it("首页缺少 SNlM0e Token 或所有域名都无有效 Token 时返回 unavailable", async () => {
    stubLoggedInCookie();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => makePageResponse("<html>no wiz tokens</html>", { status: 200 })),
    );
    const card = await collectNotebookLM(now);
    expect(card.status).toBe("unavailable");
  });
});
