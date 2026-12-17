import type { UsageSnapshot } from "@ai-usage-tracker/shared";
import { collectUsage } from "./collect.js";
import {
  clearKimiConsoleSession,
  loadCache,
  loadSettings,
  saveCache,
  saveDeepseekUserToken,
  saveKimiConsoleSession,
  saveSettings,
  type ExtensionSettings,
} from "./storage.js";
import { sendResetReminders } from "./reset-reminder.js";
import { pushSnapshotWithAutoPair } from "./sync.js";

const ALARM_NAME = "ai-usage-refresh";

export type BackgroundMessage =
  | { type: "GET_SNAPSHOT" }
  | { type: "REFRESH" }
  | { type: "SETTINGS_UPDATED"; settings?: ExtensionSettings }
  | { type: "DEEPSEEK_USER_TOKEN"; token: string }
  | {
      type: "KIMI_CONSOLE_SESSION";
      origin: string;
      token: string;
      refreshToken?: string;
      organizationId?: string;
    };

async function scheduleAlarm(intervalMinutes?: number): Promise<void> {
  const settings = intervalMinutes
    ? { refreshIntervalMinutes: intervalMinutes }
    : await loadSettings();
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    periodInMinutes: settings.refreshIntervalMinutes,
    delayInMinutes: 1,
  });
}

async function refreshAndStore(): Promise<UsageSnapshot> {
  const settings = await loadSettings();
  const snapshot = await collectUsage(new Date(), settings);
  const sync = await pushSnapshotWithAutoPair(snapshot, settings.syncToken, async (token) => {
    const latest = await loadSettings();
    await saveSettings({ ...latest, syncToken: token });
  });
  await saveCache({
    lastSnapshot: snapshot,
    lastSyncAt: new Date().toISOString(),
    lastSyncOk: sync.ok,
    lastSyncError: sync.ok ? "" : sync.message,
  });
  const latestSettings = await loadSettings();
  await sendResetReminders(snapshot, latestSettings);
  return snapshot;
}

chrome.runtime.onInstalled.addListener(() => {
  void scheduleAlarm();
  void refreshAndStore();
});

chrome.runtime.onStartup.addListener(() => {
  void scheduleAlarm();
  void refreshAndStore();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    void refreshAndStore();
  }
});

chrome.runtime.onMessage.addListener((message: BackgroundMessage, _sender, sendResponse) => {
  void (async () => {
    if (message.type === "DEEPSEEK_USER_TOKEN") {
      await saveDeepseekUserToken(message.token ?? "");
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "KIMI_CONSOLE_SESSION") {
      if (message.token || message.refreshToken) {
        await saveKimiConsoleSession({
          origin: message.origin,
          token: message.token,
          refreshToken: message.refreshToken,
          organizationId: message.organizationId,
        });
      } else {
        await clearKimiConsoleSession();
      }
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "GET_SNAPSHOT") {
      const cache = await loadCache();
      const settings = await loadSettings();
      sendResponse({
        snapshot: cache.lastSnapshot,
        lastSyncAt: cache.lastSyncAt,
        lastSyncOk: cache.lastSyncOk,
        lastSyncError: cache.lastSyncError,
        demoMode: settings.demoMode,
        enabledProviders: settings.enabledProviders,
      });
      return;
    }
    if (message.type === "SETTINGS_UPDATED") {
      await scheduleAlarm(message.settings?.refreshIntervalMinutes);
      const snapshot = await refreshAndStore();
      const cache = await loadCache();
      sendResponse({
        snapshot,
        lastSyncAt: cache.lastSyncAt,
        lastSyncOk: cache.lastSyncOk,
        lastSyncError: cache.lastSyncError,
        enabledProviders: snapshot.enabledProviders,
      });
      return;
    }
    if (message.type === "REFRESH") {
      const snapshot = await refreshAndStore();
      const cache = await loadCache();
      sendResponse({
        snapshot,
        lastSyncAt: cache.lastSyncAt,
        lastSyncOk: cache.lastSyncOk,
        lastSyncError: cache.lastSyncError,
        enabledProviders: snapshot.enabledProviders,
      });
    }
  })();
  return true;
});
