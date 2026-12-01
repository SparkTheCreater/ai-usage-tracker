import { afterEach, describe, expect, it, vi } from "vitest";
import { bearerHeaders, fetchJson, statusMessage } from "../src/http.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HTTP 辅助", () => {
  it("fetchJson 解析 JSON，非法 JSON 时保留原文，空正文 data 为空", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
      .mockResolvedValueOnce(new Response("not-json", { status: 500 }))
      .mockResolvedValueOnce(new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchJson("https://example.test/a")).resolves.toEqual({
      ok: true,
      status: 200,
      data: { ok: true },
      text: '{"ok":true}',
    });
    await expect(fetchJson("https://example.test/b")).resolves.toMatchObject({
      ok: false,
      status: 500,
      data: "not-json",
      text: "not-json",
    });
    await expect(fetchJson("https://example.test/c")).resolves.toMatchObject({
      ok: true,
      status: 200,
      data: undefined,
      text: "",
    });
  });

  it("statusMessage 按状态码给出可操作提示", () => {
    expect(statusMessage(401, "fallback")).toBe("认证失败，请检查登录状态或 API Key");
    expect(statusMessage(403, "fallback")).toBe("认证失败，请检查登录状态或 API Key");
    expect(statusMessage(404, "fallback")).toBe("接口不存在或已变更");
    expect(statusMessage(500, "fallback")).toBe("服务暂时不可用，请稍后重试");
    expect(statusMessage(499, "fallback")).toBe("fallback");
    expect(statusMessage(503, "fallback")).toBe("服务暂时不可用，请稍后重试");
    expect(statusMessage(418, "自定义失败")).toBe("自定义失败");
  });

  it("bearerHeaders 写入 Authorization 与 Accept", () => {
    const headers = bearerHeaders("sk-test", { "X-Debug": "1" });
    expect(headers.get("Authorization")).toBe("Bearer sk-test");
    expect(headers.get("Accept")).toBe("application/json");
    expect(headers.get("X-Debug")).toBe("1");
  });
});
