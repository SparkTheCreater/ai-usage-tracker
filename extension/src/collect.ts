import {
  generateDemoSnapshot,
  SNAPSHOT_VERSION,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import {
  collectCursor,
  collectDeepSeek,
  collectGeminiWeb,
  collectGrokBot,
  collectMoonshot,
} from "./adapters/index.js";
import {
  loadCache,
  loadKimiConsoleSession,
  loadSettings,
  saveCache,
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
  const [deepseek, moonshot, cursor, grok, geminiWeb] = await Promise.all([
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
    collectGeminiWeb({
      accountIndex: settings.geminiAccountIndex,
      now,
    }),
  ]);

  await saveCache({
    deepseekHistory: deepseek.history,
    moonshotHistory: moonshot.history,
  });

  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    cards: [deepseek.card, moonshot.card, cursor, grok, geminiWeb],
  };
}
