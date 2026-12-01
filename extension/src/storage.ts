import {
  resolveKimiMembershipEnabled,
  type BalanceSnapshot,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";

export interface ExtensionSettings {
  deepseekApiKey: string;
  moonshotApiKey: string;
  kimiMembershipEnabled: boolean;
  syncToken: string;
  demoMode: boolean;
  refreshIntervalMinutes: number;
}

export interface ExtensionCache {
  lastSnapshot?: UsageSnapshot;
  lastSyncAt?: string;
  lastSyncOk?: boolean;
  lastSyncError?: string;
  deepseekHistory: BalanceSnapshot[];
  moonshotHistory: BalanceSnapshot[];
}

const SETTINGS_KEYS = [
  "deepseekApiKey",
  "moonshotApiKey",
  "kimiMembershipEnabled",
  "syncToken",
  "demoMode",
  "refreshIntervalMinutes",
] as const;

const DEFAULT_SETTINGS: ExtensionSettings = {
  deepseekApiKey: "",
  moonshotApiKey: "",
  kimiMembershipEnabled: true,
  syncToken: "",
  demoMode: false,
  refreshIntervalMinutes: 15,
};

const DEFAULT_CACHE: ExtensionCache = {
  deepseekHistory: [],
  moonshotHistory: [],
};

export function normalizeRefreshInterval(value: unknown): number {
  const allowed = [5, 15, 30, 60];
  const numeric = Number(value);
  return allowed.includes(numeric) ? numeric : 15;
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get([
    ...SETTINGS_KEYS,
    "kimiMembershipMigrated",
  ]);
  const membership = resolveKimiMembershipEnabled({
    kimiMembershipEnabled: stored.kimiMembershipEnabled,
    kimiMembershipMigrated: stored.kimiMembershipMigrated,
  });
  if (membership.shouldPersistMigration) {
    await chrome.storage.local.set({
      kimiMembershipEnabled: true,
      kimiMembershipMigrated: true,
    });
  }
  return {
    deepseekApiKey: String(stored.deepseekApiKey ?? DEFAULT_SETTINGS.deepseekApiKey),
    moonshotApiKey: String(stored.moonshotApiKey ?? DEFAULT_SETTINGS.moonshotApiKey),
    kimiMembershipEnabled: membership.enabled,
    syncToken: String(stored.syncToken ?? ""),
    demoMode: Boolean(stored.demoMode),
    refreshIntervalMinutes: normalizeRefreshInterval(stored.refreshIntervalMinutes),
  };
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({
    deepseekApiKey: settings.deepseekApiKey,
    moonshotApiKey: settings.moonshotApiKey,
    kimiMembershipEnabled: settings.kimiMembershipEnabled,
    kimiMembershipMigrated: true,
    syncToken: settings.syncToken,
    demoMode: settings.demoMode,
    refreshIntervalMinutes: normalizeRefreshInterval(settings.refreshIntervalMinutes),
  });
}

export async function loadCache(): Promise<ExtensionCache> {
  const stored = await chrome.storage.local.get([
    "lastSnapshot",
    "lastSyncAt",
    "lastSyncOk",
    "lastSyncError",
    "deepseekHistory",
    "moonshotHistory",
  ]);
  return {
    lastSnapshot: stored.lastSnapshot as UsageSnapshot | undefined,
    lastSyncAt: stored.lastSyncAt as string | undefined,
    lastSyncOk: stored.lastSyncOk as boolean | undefined,
    lastSyncError: stored.lastSyncError as string | undefined,
    deepseekHistory: Array.isArray(stored.deepseekHistory)
      ? (stored.deepseekHistory as BalanceSnapshot[])
      : [],
    moonshotHistory: Array.isArray(stored.moonshotHistory)
      ? (stored.moonshotHistory as BalanceSnapshot[])
      : [],
  };
}

export async function saveCache(patch: Partial<ExtensionCache>): Promise<void> {
  await chrome.storage.local.set(patch);
}

export async function saveDeepseekUserToken(token: string): Promise<void> {
  const session = chrome.storage.session;
  if (session) {
    await session.set({ deepseekUserToken: token });
    return;
  }
  await chrome.storage.local.set({ deepseekUserToken: token });
}

export async function loadDeepseekUserToken(): Promise<string | undefined> {
  const session = chrome.storage.session;
  if (session) {
    const stored = await session.get("deepseekUserToken");
    const token = stored.deepseekUserToken;
    if (typeof token === "string" && token) {
      return token;
    }
  }
  const local = await chrome.storage.local.get("deepseekUserToken");
  return typeof local.deepseekUserToken === "string" && local.deepseekUserToken
    ? local.deepseekUserToken
    : undefined;
}
