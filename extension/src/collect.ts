import {
  adjustMoonshotCardWithoutKey,
  generateDemoSnapshot,
  SNAPSHOT_VERSION,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import {
  collectCursor,
  collectDeepSeek,
  collectGrokBot,
  collectKimiMembership,
  collectMoonshot,
} from "./adapters/index.js";
import { loadCache, loadSettings, saveCache, type ExtensionSettings } from "./storage.js";

export async function collectUsage(
  now: Date = new Date(),
  settingsOverride?: ExtensionSettings,
): Promise<UsageSnapshot> {
  const settings = settingsOverride ?? (await loadSettings());
  if (settings.demoMode) {
    return generateDemoSnapshot(now);
  }

  const cache = await loadCache();
  const [deepseek, moonshot, membership, cursor, grok] = await Promise.all([
    collectDeepSeek({
      apiKey: settings.deepseekApiKey,
      history: cache.deepseekHistory,
      now,
    }),
    collectMoonshot({
      apiKey: settings.moonshotApiKey,
      history: cache.moonshotHistory,
      now,
    }),
    settings.kimiMembershipEnabled
      ? collectKimiMembership(now)
      : Promise.resolve(undefined),
    collectCursor(now),
    collectGrokBot(now),
  ]);

  const moonshotCard = settings.moonshotApiKey.trim()
    ? moonshot.card
    : adjustMoonshotCardWithoutKey(moonshot.card, membership);

  const cards = [deepseek.card, moonshotCard];
  if (membership) {
    cards.push(membership);
  }
  cards.push(cursor, grok);

  await saveCache({
    deepseekHistory: deepseek.history,
    moonshotHistory: moonshot.history,
  });

  return {
    version: SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    cards,
  };
}
