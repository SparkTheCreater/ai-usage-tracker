import {
  parseDeepSeekUserToken,
  type BalanceSnapshot,
  type KimiConsoleSession,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";

export interface ExtensionSettings {
  deepseekApiKey: string;
  moonshotApiKey: string;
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
  "syncToken",
  "demoMode",
  "refreshIntervalMinutes",
] as const;

const DEFAULT_SETTINGS: ExtensionSettings = {
  deepseekApiKey: "",
  moonshotApiKey: "",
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
  const stored = await chrome.storage.local.get([...SETTINGS_KEYS]);
  return {
    deepseekApiKey: String(stored.deepseekApiKey ?? DEFAULT_SETTINGS.deepseekApiKey),
    moonshotApiKey: String(stored.moonshotApiKey ?? DEFAULT_SETTINGS.moonshotApiKey),
    syncToken: String(stored.syncToken ?? ""),
    demoMode: Boolean(stored.demoMode),
    refreshIntervalMinutes: normalizeRefreshInterval(stored.refreshIntervalMinutes),
  };
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({
    deepseekApiKey: settings.deepseekApiKey,
    moonshotApiKey: settings.moonshotApiKey,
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
  const parsed = parseDeepSeekUserToken(token);
  const storage = chrome.storage.session ?? chrome.storage.local;
  if (!parsed) {
    await storage.remove("deepseekUserToken");
    return;
  }
  await storage.set({ deepseekUserToken: parsed });
}

export async function loadDeepseekUserToken(): Promise<string | undefined> {
  const read = async (area: chrome.storage.StorageArea): Promise<string | undefined> => {
    const stored = await area.get("deepseekUserToken");
    return typeof stored.deepseekUserToken === "string"
      ? parseDeepSeekUserToken(stored.deepseekUserToken)
      : undefined;
  };
  if (chrome.storage.session) {
    const token = await read(chrome.storage.session);
    if (token) {
      return token;
    }
  }
  return read(chrome.storage.local);
}

export type { KimiConsoleSession };

export async function saveKimiConsoleSession(session: KimiConsoleSession): Promise<void> {
  const payload = {
    kimiConsoleSession: {
      origin: session.origin,
      token: session.token,
      refreshToken: session.refreshToken,
      organizationId: session.organizationId,
    },
  };
  const storage = chrome.storage.session ?? chrome.storage.local;
  await storage.set(payload);
}

export async function clearKimiConsoleSession(): Promise<void> {
  const storage = chrome.storage.session ?? chrome.storage.local;
  await storage.remove("kimiConsoleSession");
}

export async function loadKimiConsoleSession(): Promise<KimiConsoleSession | undefined> {
  const read = async (area: chrome.storage.StorageArea): Promise<KimiConsoleSession | undefined> => {
    const stored = await area.get("kimiConsoleSession");
    const value = stored.kimiConsoleSession as KimiConsoleSession | undefined;
    if (value && typeof value.origin === "string" && typeof value.token === "string" && value.token) {
      return {
        origin: value.origin,
        token: value.token,
        refreshToken: typeof value.refreshToken === "string" && value.refreshToken ? value.refreshToken : undefined,
        organizationId:
          typeof value.organizationId === "string" && value.organizationId ? value.organizationId : undefined,
      };
    }
    return undefined;
  };

  if (chrome.storage.session) {
    const session = await read(chrome.storage.session);
    if (session) {
      return session;
    }
  }
  return read(chrome.storage.local);
}
