import {
  generateDemoSnapshot,
  normalizeEnabledProviders,
  SNAPSHOT_VERSION,
  type ProviderCard,
  type ProviderId,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import {
  collectAntigravity,
  collectCursor,
  collectDeepSeek,
  collectGeminiWeb,
  collectGrokBot,
  collectMoonshot,
  collectMuse,
  collectNotebookLM,
} from "./adapters/index.js";
import {
  loadCache,
  loadKimiConsoleSession,
  loadSettings,
  saveCache,
  saveSettings,
  type ExtensionSettings,
} from "./storage.js";

export async function collectUsage(
  now: Date = new Date(),
  settingsOverride?: ExtensionSettings,
): Promise<UsageSnapshot> {
  const settings = settingsOverride || (await loadSettings());
  const enabledProviders = normalizeEnabledProviders(settings.enabledProviders);
  if (settings.demoMode) {
    return generateDemoSnapshot(now, enabledProviders);
  }

  const enabled = new Set<ProviderId>(enabledProviders);
  const cache = await loadCache();
  const kimiSession = enabled.has("moonshot") ? await loadKimiConsoleSession() : undefined;
  const [deepseek, moonshot, cursor, grok, antigravity, geminiWeb, notebooklm, muse] = await Promise.all([
    enabled.has("deepseek")
      ? collectDeepSeek({
          apiKey: settings.deepseekApiKey,
          history: cache.deepseekHistory,
          now,
        })
      : Promise.resolve(undefined),
    enabled.has("moonshot")
      ? collectMoonshot({
          apiKey: settings.moonshotApiKey,
          history: cache.moonshotHistory,
          now,
          session: kimiSession,
        })
      : Promise.resolve(undefined),
    enabled.has("cursor") ? collectCursor(now) : Promise.resolve(undefined),
    enabled.has("grok-bot") ? collectGrokBot(now) : Promise.resolve(undefined),
    enabled.has("antigravity")
      ? collectAntigravity({
          syncToken: settings.syncToken,
          now,
          onSyncToken: settingsOverride
            ? undefined
            : async (token) => {
                const latest = await loadSettings();
                await saveSettings({ ...latest, syncToken: token });
              },
        })
      : Promise.resolve(undefined),
    enabled.has("gemini-web")
      ? collectGeminiWeb({
          accountIndex: settings.geminiAccountIndex,
          now,
        })
      : Promise.resolve(undefined),
    enabled.has("notebooklm") ? collectNotebookLM(now) : Promise.resolve(undefined),
    enabled.has("muse") ? collectMuse(now) : Promise.resolve(undefined),
  ]);

  if (deepseek || moonshot) {
    await saveCache({
      ...(deepseek ? { deepseekHistory: deepseek.history } : {}),
      ...(moonshot ? { moonshotHistory: moonshot.history } : {}),
    });
  }

  const byId: Partial<Record<ProviderId, ProviderCard>> = {
    deepseek: deepseek?.card,
    moonshot: moonshot?.card,
    cursor,
    "grok-bot": grok,
    antigravity,
    "gemini-web": geminiWeb,
    notebooklm,
    muse,
  };
  const cards = enabledProviders
    .map((id) => byId[id])
    .filter((card): card is ProviderCard => Boolean(card));

  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    enabledProviders,
    cards,
  };
}
