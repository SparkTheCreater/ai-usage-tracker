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
      "geminiAccountIndex",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "provider-deepseek",
      "provider-moonshot",
      "provider-cursor",
      "provider-grok-bot",
      "provider-antigravity",
      "provider-gemini-web",
      "provider-notebooklm",
      "provider-muse",
      "diagnostics",
      "diagnosticsBody",
    ]);
    nodes.diagnostics.hidden = true;
    const local = storageArea({
      deepseekApiKey: "sk-ds",
      moonshotApiKey: "sk-ms",
      geminiAccountIndex: "2",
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
    expect(nodes.geminiAccountIndex.value).toBe("2");
    expect(nodes.demoMode.checked).toBe(true);
    expect(nodes.syncToken.value).toBe("token-1");
    expect(nodes.refreshIntervalMinutes.value).toBe("30");
    for (const id of [
      "provider-deepseek",
      "provider-moonshot",
      "provider-cursor",
      "provider-grok-bot",
      "provider-antigravity",
      "provider-gemini-web",
      "provider-notebooklm",
      "provider-muse",
    ]) {
      expect(nodes[id].checked).toBe(true);
    }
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
      "geminiAccountIndex",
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
    nodes.geminiAccountIndex.value = " 4 ";
    nodes.demoMode.checked = true;
    nodes.refreshIntervalMinutes.value = "60";
    nodes.form.dispatch("submit", { preventDefault() {} });
    await vi.waitFor(() => {
      expect(nodes.status.textContent).toBe("已保存，并开始刷新用量。");
    });
    expect(local.store.deepseekApiKey).toBe("sk-new");
    expect(local.store.moonshotApiKey).toBe("sk-kimi");
    expect(local.store.geminiAccountIndex).toBe("4");
    expect(nodes.geminiAccountIndex.value).toBe("4");
    expect(local.store.demoMode).toBe(true);
    expect(local.store.refreshIntervalMinutes).toBe(60);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SETTINGS_UPDATED" }),
    );

    // 非法账号序号保存时会同步清空输入框显示
    nodes.geminiAccountIndex.value = "abc";
    nodes.form.dispatch("submit", { preventDefault() {} });
    await vi.waitFor(() => {
      expect(local.store.geminiAccountIndex).toBe("");
    });
    expect(nodes.geminiAccountIndex.value).toBe("");
  });
});

  it("配对返回空 Token 时不写入，空诊断数组也不展示标题", async () => {
    vi.doMock("../src/sync.js", () => ({
      fetchWidgetPairingToken: async () => ({ ok: true, token: "" }),
    }));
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
    nodes.diagnostics.hidden = false;
    nodes.diagnosticsBody.textContent = "preset";
    const local = storageArea({ refreshIntervalMinutes: 15 });
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: {
        sendMessage: vi.fn(async () => ({
          snapshot: {
            cards: [
              { title: "Kimi", diagnostics: [] },
              { title: "DeepSeek" },
            ],
          },
        })),
      },
    });

    await import("../src/options/options.js");
    await vi.waitFor(() => {
      expect(nodes.diagnostics.hidden).toBe(true);
    });
    expect(nodes.diagnosticsBody.textContent).toBe("");
    expect(nodes.diagnosticsBody.textContent).not.toContain("Kimi");
    expect(nodes.syncToken.value).toBe("");
    expect(local.store.syncToken).toBeUndefined();
  });

  it("只有诊断容器没有正文时直接返回；快照缺失会清空正文；消息失败则隐藏", async () => {
    const withSectionOnly = installDocument([
      "form",
      "status",
      "deepseekApiKey",
      "moonshotApiKey",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "diagnostics",
    ]);
    withSectionOnly.diagnostics.hidden = false;
    const local = storageArea({ syncToken: "keep", refreshIntervalMinutes: 15 });
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage: vi.fn(async () => ({ snapshot: { cards: [] } })) },
    });
    await import("../src/options/options.js");
    await vi.waitFor(() => {
      expect(withSectionOnly.syncToken.value).toBe("keep");
    });
    expect(withSectionOnly.diagnostics.hidden).toBe(false);

    vi.resetModules();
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
    nodes.diagnostics.hidden = false;
    nodes.diagnosticsBody.textContent = "preset";
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage: vi.fn(async () => ({})) },
    });
    await import("../src/options/options.js");
    await vi.waitFor(() => {
      expect(nodes.diagnosticsBody.textContent).toBe("");
    });
    expect(nodes.diagnostics.hidden).toBe(true);

    vi.resetModules();
    const failing = installDocument([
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
    failing.diagnostics.hidden = false;
    failing.diagnosticsBody.textContent = "keep-on-error";
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage: vi.fn(async () => { throw new Error("no bg"); }) },
    });
    await import("../src/options/options.js");
    await vi.waitFor(() => {
      expect(failing.diagnostics.hidden).toBe(true);
    });
    expect(failing.diagnosticsBody.textContent).toBe("keep-on-error");
  });

  it("支持回填、保存展示的 AI 工具类型，且全不选时阻止保存并提示", async () => {
    const nodes = installDocument([
      "form",
      "status",
      "deepseekApiKey",
      "moonshotApiKey",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "provider-deepseek",
      "provider-moonshot",
      "provider-cursor",
      "provider-grok-bot",
      "provider-antigravity",
      "provider-gemini-web",
      "provider-notebooklm",
      "provider-muse",
      "diagnostics",
      "diagnosticsBody",
    ]);
    const local = storageArea({
      syncToken: "token-1",
      refreshIntervalMinutes: 15,
      enabledProviders: ["deepseek", "cursor", "antigravity"],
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
    expect(nodes["provider-deepseek"].checked).toBe(true);
    expect(nodes["provider-moonshot"].checked).toBe(false);
    expect(nodes["provider-cursor"].checked).toBe(true);
    expect(nodes["provider-grok-bot"].checked).toBe(false);
    expect(nodes["provider-antigravity"].checked).toBe(true);
    expect(nodes["provider-gemini-web"].checked).toBe(false);
    expect(nodes["provider-notebooklm"].checked).toBe(false);
    expect(nodes["provider-muse"].checked).toBe(false);

    nodes["provider-deepseek"].checked = false;
    nodes["provider-cursor"].checked = false;
    nodes["provider-antigravity"].checked = false;
    nodes.form.dispatch("submit", { preventDefault() {} });
    expect(nodes.status.textContent).toBe("请至少选择一个要展示的 AI 工具。");
    expect(local.set).not.toHaveBeenCalled();

    nodes["provider-moonshot"].checked = true;
    nodes["provider-grok-bot"].checked = true;
    nodes["provider-notebooklm"].checked = true;
    nodes["provider-muse"].checked = true;
    nodes.form.dispatch("submit", { preventDefault() {} });
    await vi.waitFor(() => {
      expect(nodes.status.textContent).toBe("已保存，并开始刷新用量。");
    });
    expect(local.store.enabledProviders).toEqual(["moonshot", "grok-bot", "notebooklm", "muse"]);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "SETTINGS_UPDATED",
        settings: expect.objectContaining({
          enabledProviders: ["moonshot", "grok-bot", "notebooklm", "muse"],
        }),
      }),
    );
  });

  it("回填并保存重置提醒设置，非法选择经归一化回退", async () =>
  {
    const nodes = installDocument([
      "form",
      "status",
      "deepseekApiKey",
      "moonshotApiKey",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "resetReminderPopupEnabled",
      "resetReminderLeadHours",
      "resetReminderRemainingThresholdPercent",
      "emailReminderWebhookUrl",
      "diagnostics",
      "diagnosticsBody",
    ]);
    const local = storageArea({
      syncToken: "token-1",
      refreshIntervalMinutes: 15,
      resetReminderPopupEnabled: false,
      resetReminderLeadHours: 72,
      resetReminderRemainingThresholdPercent: 80,
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
    const sendMessage = vi.fn(async () => ({}));
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage },
    });
    await import("../src/options/options.js");
    await vi.waitFor(() =>
    {
      expect(nodes.syncToken.value).toBe("token-1");
    });
    expect(nodes.resetReminderPopupEnabled.checked).toBe(false);
    expect(nodes.resetReminderLeadHours.value).toBe("72");
    expect(nodes.resetReminderRemainingThresholdPercent.value).toBe("80");
    expect(nodes.emailReminderWebhookUrl.value).toBe("https://relay.example.com/hook");
    nodes.resetReminderPopupEnabled.checked = true;
    nodes.resetReminderLeadHours.value = "999";
    nodes.resetReminderRemainingThresholdPercent.value = "10";
    nodes.emailReminderWebhookUrl.value = "  https://relay.example.com/new  ";
    nodes.form.dispatch("submit", { preventDefault() {} });
    await vi.waitFor(() =>
    {
      expect(nodes.status.textContent).toBe("已保存，并开始刷新用量。");
    });
    expect(local.store.resetReminderPopupEnabled).toBe(true);
    expect(local.store.resetReminderLeadHours).toBe(24);
    expect(local.store.resetReminderRemainingThresholdPercent).toBe(50);
    expect(local.store.emailReminderWebhookUrl).toBe("https://relay.example.com/new");
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "SETTINGS_UPDATED",
        settings: expect.objectContaining({
          resetReminderPopupEnabled: true,
          resetReminderLeadHours: 24,
          resetReminderRemainingThresholdPercent: 50,
          emailReminderWebhookUrl: "https://relay.example.com/new",
        }),
      }),
    );
  });

  it("提交带凭据的 Webhook URL 时拒绝保存并提示错误", async () =>
  {
    const nodes = installDocument([
      "form",
      "status",
      "deepseekApiKey",
      "moonshotApiKey",
      "demoMode",
      "syncToken",
      "refreshIntervalMinutes",
      "resetReminderPopupEnabled",
      "resetReminderLeadHours",
      "resetReminderRemainingThresholdPercent",
      "emailReminderWebhookUrl",
      "diagnostics",
      "diagnosticsBody",
    ]);
    const local = storageArea({
      syncToken: "token-1",
      refreshIntervalMinutes: 15,
    });
    const sendMessage = vi.fn(async () => ({}));
    vi.stubGlobal("chrome", {
      storage: { local, session: undefined },
      runtime: { sendMessage },
    });
    await import("../src/options/options.js");
    await vi.waitFor(() =>
    {
      expect(nodes.syncToken.value).toBe("token-1");
    });
    local.set.mockClear();
    nodes.emailReminderWebhookUrl.value = "https://user:secret@relay.example.com/hook";
    nodes.form.dispatch("submit", { preventDefault() {} });
    expect(nodes.status.textContent).toContain("Webhook URL 不合法");
    expect(nodes.status.textContent).not.toContain("已保存");
    expect(local.set).not.toHaveBeenCalled();
    expect(local.store.emailReminderWebhookUrl).toBeUndefined();
    const settingsUpdatedCalls = sendMessage.mock.calls.filter(
      (call) => (call[0] as { type?: string })?.type === "SETTINGS_UPDATED",
    );
    expect(settingsUpdatedCalls).toHaveLength(0);
    nodes.emailReminderWebhookUrl.value = "ftp://relay.example.com/hook";
    nodes.form.dispatch("submit", { preventDefault() {} });
    expect(nodes.status.textContent).toContain("Webhook URL 不合法");
    expect(local.set).not.toHaveBeenCalled();
  });
