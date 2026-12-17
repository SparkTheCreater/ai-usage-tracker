import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SHANGHAI_TIMEZONE,
  SNAPSHOT_VERSION,
  type ProviderCard,
  type ProviderId,
  type UsageSnapshot,
}
from "@ai-usage-tracker/shared";
import { sendResetReminders } from "../src/reset-reminder.js";
import type { ExtensionSettings } from "../src/storage.js";

const NOW = new Date("2026-12-01T08:00:00.000Z");
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

afterEach(() =>
{
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function storageArea(initial: Record<string, unknown> = {})
{
  const store = { ...initial };
  return {
    store,
    get: vi.fn(async (keys?: string | string[]) =>
    {
      const list = keys === undefined ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
      const result: Record<string, unknown> = {};
      for (const key of list)
      {
        result[key] = store[key];
      }
      return result;
    }),
    set: vi.fn(async (payload: Record<string, unknown>) =>
    {
      Object.assign(store, payload);
    }),
    remove: vi.fn(async (key: string) =>
    {
      delete store[key];
    }),
  };
}

function makeSettings(overrides: Partial<ExtensionSettings> = {}): ExtensionSettings
{
  return {
    deepseekApiKey: "",
    moonshotApiKey: "",
    geminiAccountIndex: "",
    syncToken: "",
    demoMode: false,
    refreshIntervalMinutes: 15,
    enabledProviders: ["cursor", "grok-bot"],
    resetReminderPopupEnabled: true,
    resetReminderLeadHours: 24,
    resetReminderRemainingThresholdPercent: 50,
    emailReminderWebhookUrl: "",
    ...overrides,
  };
}

function makeCard(
  id: ProviderId,
  title: string,
  endOffsetMs: number,
  percent: number,
): ProviderCard
{
  return {
    id,
    title,
    status: "ok",
    period: {
      start: new Date(NOW.getTime() + endOffsetMs - 20 * DAY_MS).toISOString(),
      end: new Date(NOW.getTime() + endOffsetMs).toISOString(),
      timeZone: SHANGHAI_TIMEZONE,
      kind: "subscription-cycle",
      label: "测试周期",
    },
    metrics: [{ id: "pool", label: "额度池", kind: "progress", percent }],
  };
}

function cursorCard(): ProviderCard
{
  return makeCard("cursor", "Cursor 订阅", 12 * HOUR_MS, 20);
}

function grokCard(): ProviderCard
{
  return makeCard("grok-bot", "Grok Bot", 6 * HOUR_MS, 10);
}

function makeSnapshot(cards: ProviderCard[], demo?: boolean): UsageSnapshot
{
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: NOW.toISOString(),
    demo,
    cards,
  };
}

function stubChrome(options: {
  initial?: Record<string, unknown>;
  create?: ReturnType<typeof vi.fn>;
  withNotifications?: boolean;
})
{
  const local = storageArea(options.initial ?? {});
  const create = options.create ?? vi.fn(async () => "notification-id");
  const chromeStub: Record<string, unknown> = {
    storage: { local, session: undefined },
  };
  if (options.withNotifications !== false)
  {
    chromeStub.notifications = { create };
  }
  vi.stubGlobal("chrome", chromeStub);
  return { local, create };
}

describe("重置提醒发送适配层", () =>
{
  it("弹窗只发一次并记账，同周期二次评估不重发", async () =>
  {
    const { local, create } = stubChrome({});
    const snapshot = makeSnapshot([cursorCard()]);
    await sendResetReminders(snapshot, makeSettings(), NOW);
    await sendResetReminders(snapshot, makeSettings(), NOW);
    expect(create).toHaveBeenCalledTimes(1);
    const endIso = cursorCard().period?.end;
    expect(create).toHaveBeenCalledWith(
      `cursor:${endIso}`,
      expect.objectContaining({
        type: "basic",
        iconUrl: "icons/icon128.png",
        title: "Cursor 订阅",
      }),
    );
    const options = (create.mock.calls[0]?.[1] ?? {}) as { message?: string };
    expect(options.message).toContain("Cursor 订阅");
    expect(local.store.resetReminderNotified).toEqual({
      [`popup:cursor:${endIso}`]: NOW.toISOString(),
    });
  });

  it("弹窗关闭时不发送也不记账", async () =>
  {
    const { local, create } = stubChrome({});
    await sendResetReminders(
      makeSnapshot([cursorCard()]),
      makeSettings({ resetReminderPopupEnabled: false }),
      NOW,
    );
    expect(create).not.toHaveBeenCalled();
    expect(local.store.resetReminderNotified).toBeUndefined();
  });

  it("浏览器无 notifications API 时守卫跳过且不抛错、不记账", async () =>
  {
    const { local } = stubChrome({ withNotifications: false });
    await expect(
      sendResetReminders(makeSnapshot([cursorCard()]), makeSettings(), NOW),
    ).resolves.toBeUndefined();
    expect(local.store.resetReminderNotified).toBeUndefined();
  });

  it("单个弹窗失败不记账且不影响其他提醒", async () =>
  {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const create = vi.fn(async () => "ok");
    create.mockRejectedValueOnce(new Error("boom"));
    const { local } = stubChrome({ create });
    await sendResetReminders(makeSnapshot([cursorCard(), grokCard()]), makeSettings(), NOW);
    const notified = local.store.resetReminderNotified as Record<string, string>;
    expect(notified[`popup:cursor:${cursorCard().period?.end}`]).toBeUndefined();
    expect(notified[`popup:grok-bot:${grokCard().period?.end}`]).toBe(NOW.toISOString());
  });

  it("每次评估先修剪过期与无法解析的去重条目", async () =>
  {
    const futureEnd = new Date(NOW.getTime() + DAY_MS).toISOString();
    const { local, create } = stubChrome({
      initial: {
        resetReminderNotified: {
          "popup:cursor:2020-01-01T00:00:00.000Z": "2020-01-01T00:00:00.000Z",
          garbage: "2020-01-01T00:00:00.000Z",
          [`email:grok-bot:${futureEnd}`]: NOW.toISOString(),
        },
      },
    });
    await sendResetReminders(
      makeSnapshot([]),
      makeSettings({ resetReminderPopupEnabled: false }),
      NOW,
    );
    expect(create).not.toHaveBeenCalled();
    expect(local.store.resetReminderNotified).toEqual({
      [`email:grok-bot:${futureEnd}`]: NOW.toISOString(),
    });
  });

  it("邮件以单个 POST 发送全部待发提醒并记账去重", async () =>
  {
    const { local } = stubChrome({});
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const settings = makeSettings({
      resetReminderPopupEnabled: false,
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
    const snapshot = makeSnapshot([cursorCard(), grokCard()]);
    await sendResetReminders(snapshot, settings, NOW);
    await sendResetReminders(snapshot, settings, NOW);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://relay.example.com/hook");
    const initRecord = init as RequestInit;
    expect(initRecord.method).toBe("POST");
    expect(initRecord.headers).toEqual({ "Content-Type": "application/json" });
    expect(initRecord.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(initRecord.body)) as {
      subject: string;
      text: string;
      reminders: Array<{ key: string }>;
    };
    expect(body.subject).toBe("额度即将重置提醒（2 项）");
    expect(body.text).toContain("Cursor 订阅");
    expect(body.text).toContain("Grok Bot");
    expect(body.reminders.map((reminder) => reminder.key)).toEqual([
      `cursor:${cursorCard().period?.end}`,
      `grok-bot:${grokCard().period?.end}`,
    ]);
    const notified = local.store.resetReminderNotified as Record<string, string>;
    expect(notified[`email:cursor:${cursorCard().period?.end}`]).toBe(NOW.toISOString());
    expect(notified[`email:grok-bot:${grokCard().period?.end}`]).toBe(NOW.toISOString());
  });

  it("邮件非 2xx 不记账且下次重试，弹窗通道不受影响", async () =>
  {
    const { local, create } = stubChrome({});
    const fetchMock = vi
      .fn(async () => new Response("no", { status: 500 }))
      .mockResolvedValueOnce(new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const settings = makeSettings({
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
    const snapshot = makeSnapshot([cursorCard()]);
    await sendResetReminders(snapshot, settings, NOW);
    let notified = local.store.resetReminderNotified as Record<string, string>;
    expect(notified[`popup:cursor:${cursorCard().period?.end}`]).toBe(NOW.toISOString());
    expect(notified[`email:cursor:${cursorCard().period?.end}`]).toBeUndefined();
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }));
    await sendResetReminders(snapshot, settings, NOW);
    notified = local.store.resetReminderNotified as Record<string, string>;
    expect(create).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(notified[`email:cursor:${cursorCard().period?.end}`]).toBe(NOW.toISOString());
  });

  it("邮件请求抛错不记账、不外抛，日志不包含 URL", async () =>
  {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { local } = stubChrome({});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
      {
        throw new Error("fetch failed https://relay.example.com/hook?token=supersecret");
      }),
    );
    await sendResetReminders(
      makeSnapshot([cursorCard()]),
      makeSettings({
        resetReminderPopupEnabled: false,
        emailReminderWebhookUrl: "https://relay.example.com/hook?token=supersecret",
      }),
      NOW,
    );
    expect(local.store.resetReminderNotified).toBeUndefined();
    const logged = warn.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(logged).not.toContain("supersecret");
    expect(logged).not.toContain("relay.example.com");
  });

  it("含凭据或非 http/https 的 Webhook URL 被拒绝且日志不泄漏", async () =>
  {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { local } = stubChrome({});
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const badUrls = [
      "https://user:pass123@relay.example.com/hook",
      "ftp://relay.example.com/hook",
      "not-a-url",
    ];
    for (const badUrl of badUrls)
    {
      await sendResetReminders(
        makeSnapshot([cursorCard()]),
        makeSettings({
          resetReminderPopupEnabled: false,
          emailReminderWebhookUrl: badUrl,
        }),
        NOW,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(local.store.resetReminderNotified).toBeUndefined();
    const logged = warn.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(logged).not.toContain("pass123");
    expect(logged).not.toContain("relay.example.com");
  });

  it("并发评估不重复发送同一提醒", async () =>
  {
    const delayed = async (): Promise<string> =>
    {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return "ok";
    };
    const create = vi.fn(delayed);
    stubChrome({ create });
    const fetchMock = vi.fn(async () =>
    {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return new Response("ok", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const settings = makeSettings({
      emailReminderWebhookUrl: "https://relay.example.com/hook",
    });
    const snapshot = makeSnapshot([cursorCard()]);
    await Promise.all([
      sendResetReminders(snapshot, settings, NOW),
      sendResetReminders(snapshot, settings, NOW),
    ]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("演示快照不发任何提醒", async () =>
  {
    const { create } = stubChrome({});
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendResetReminders(
      makeSnapshot([cursorCard()], true),
      makeSettings({ emailReminderWebhookUrl: "https://relay.example.com/hook" }),
      NOW,
    );
    expect(create).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
