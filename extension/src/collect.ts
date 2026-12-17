import {
  generateDemoSnapshot,
  SNAPSHOT_VERSION,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import {
  collectAntigravity,
  collectCursor,
  collectDeepSeek,
  collectGeminiWeb,
  collectGrokBot,
  collectMoonshot,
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
  if (settings.demoMode) {
    return generateDemoSnapshot(now);
  }

  const cache = await loadCache();
  const kimiSession = await loadKimiConsoleSession();
  const [deepseek, moonshot, cursor, grok, antigravity, geminiWeb, notebooklm] = await Promise.all([
    collectDeepSeek({
      apiKey: settings.deepseekApiKey,
      history: cache.deepseekHistory,
      now,
    }),
    collectMoonshot({
      apiKey: settings.moonshotApiKey,
      history: cache.moonshotHistory,
      now,
      session: kimiSession,
    }),
    collectCursor(now),
    collectGrokBot(now),
    collectAntigravity({
      syncToken: settings.syncToken,
      now,
      onSyncToken: settingsOverride
        ? undefined
        : async (token) => {
            const latest = await loadSettings();
            await saveSettings({ ...latest, syncToken: token });
          },
    }),
    collectGeminiWeb({
      accountIndex: settings.geminiAccountIndex,
      now,
    }),
    collectNotebookLM(now),
  ]);

  await saveCache({
    deepseekHistory: deepseek.history,
    moonshotHistory: moonshot.history,
  });

  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    cards: [deepseek.card, moonshot.card, cursor, grok, antigravity, geminiWeb, notebooklm],
  };
}
