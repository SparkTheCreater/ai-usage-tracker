import { afterEach, describe, expect, it, vi } from "vitest";
import { installDocument } from "./dom-mock.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

function storageArea(initial: Record<string, unknown> = {}) {
  const store = { ...initial };
  return {
    store,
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
  };
}

describe("选项页", () => {
  it("加载已有设置，并展示快照中的诊断信息", async () => {
    const nodes = installDocument([
      "form",
      "status",
      "deepseekApiKey",
      "moonshotApiKey",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "diagnostics",
      "diagnosticsBody",
    ]);
    nodes.diagnostics.hidden = true;
    const local = storageArea({
      deepseekApiKey: "sk-ds",
      moonshotApiKey: "sk-ms",
      syncToken: "token-1",
      demoMode: true,
      refreshIntervalMinutes: 30,
    });
    const sendMessage = vi.fn(async () => ({
      snapshot: {
        cards: [
          {
            title: "DeepSeek",
            diagnostics: [{ path: "console.get_user_summary.status", value: 200 }],
          },
        ],
      },
    }));
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage },
    });

    await import("../src/options/options.js");
    await vi.waitFor(() => {
      expect(nodes.deepseekApiKey.value).toBe("sk-ds");
    });
    expect(nodes.moonshotApiKey.value).toBe("sk-ms");
    expect(nodes.demoMode.checked).toBe(true);
    expect(nodes.syncToken.value).toBe("token-1");
    expect(nodes.refreshIntervalMinutes.value).toBe("30");
    expect(nodes.diagnostics.hidden).toBe(false);
    expect(nodes.diagnosticsBody.textContent).toContain("console.get_user_summary.status: 200");
  });

  it("空 Token 时会自动从本机小组件配对并保存", async () => {
    const nodes = installDocument([
      "form",
      "status",
      "deepseekApiKey",
      "moonshotApiKey",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "diagnostics",
      "diagnosticsBody",
    ]);
    const local = storageArea({ refreshIntervalMinutes: 15 });
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage: vi.fn(async () => ({})) },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, token: "a".repeat(64) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    await import("../src/options/options.js");
    await vi.waitFor(() => {
      expect(nodes.syncToken.value).toBe("a".repeat(64));
      expect(nodes.status.textContent).toContain("已自动从本机小组件获取同步 Token");
    });
    expect(local.store.syncToken).toBe("a".repeat(64));
  });

  it("提交表单会保存设置并通知后台刷新", async () => {
    const nodes = installDocument([
      "form",
      "status",
      "deepseekApiKey",
      "moonshotApiKey",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "diagnostics",
      "diagnosticsBody",
    ]);
    const local = storageArea({
      deepseekApiKey: "old",
      syncToken: "token-1",
      refreshIntervalMinutes: 15,
    });
    const sendMessage = vi.fn(async () => ({}));
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage },
    });

    await import("../src/options/options.js");
    await vi.waitFor(() => {
      expect(nodes.syncToken.value).toBe("token-1");
    });
    nodes.deepseekApiKey.value = " sk-new ";
    nodes.moonshotApiKey.value = " sk-kimi ";
    nodes.demoMode.checked = true;
    nodes.refreshIntervalMinutes.value = "60";
    nodes.form.dispatch("submit", { preventDefault() {} });
    await vi.waitFor(() => {
      expect(nodes.status.textContent).toBe("已保存，并开始刷新用量。");
    });
    expect(local.store.deepseekApiKey).toBe("sk-new");
    expect(local.store.moonshotApiKey).toBe("sk-kimi");
    expect(local.store.demoMode).toBe(true);
    expect(local.store.refreshIntervalMinutes).toBe(60);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SETTINGS_UPDATED" }),
    );
  });
});
