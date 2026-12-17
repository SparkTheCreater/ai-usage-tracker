import {
  isProviderId,
  parseOptionalEnabledProviders,
  PROVIDER_ORDER,
  SNAPSHOT_VERSION,
  type ProviderCard,
  type UsageSnapshot,
} from "./types.js";

const FORBIDDEN_KEY = /(api[_-]?key|cookie|session|authorization|password|secret|token|set-cookie)/i;

export function hasForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEY.test(key);
}

export function stripForbiddenFields<T>(value: T): T {
  return stripInner(value, 0) as T;
}

function valueAtDepthLimit(value: unknown): unknown {
  if (Array.isArray(value)) {
    return [];
  }
  if (typeof value === "object") {
    return {};
  }
  return value;
}

function stripInner(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (depth > 20) {
    return valueAtDepthLimit(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripInner(item, depth + 1));
  }
  if (typeof value !== "object") {
    return value;
  }
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (hasForbiddenKey(key)) {
      continue;
    }
    result[key] = stripInner(item, depth + 1);
  }
  return result;
}

function isProviderCardShape(card: unknown): boolean {
  if (typeof card !== "object" || card === null) {
    return false;
  }
  const item = card as Record<string, unknown>;
  return typeof item.id === "string" && typeof item.title === "string" && Array.isArray(item.metrics);
}

export function isUsageSnapshot(value: unknown): value is UsageSnapshot {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.version !== SNAPSHOT_VERSION || !Array.isArray(record.cards)) {
    return false;
  }
  if (typeof record.generatedAt !== "string") {
    return false;
  }
  return record.cards.every(isProviderCardShape);
}

/** 只保留归一化单张卡片，去掉任何疑似密钥字段。 */
export function sanitizeProviderCard(value: unknown): ProviderCard | null {
  const stripped = stripForbiddenFields(value);
  if (!isProviderCardShape(stripped)) {
    return null;
  }
  const card = stripped as ProviderCard;
  if (!isProviderId(card.id)) {
    return null;
  }
  return card;
}

/** 只保留归一化快照，去掉任何疑似密钥字段。 */
export function sanitizeUsageSnapshot(value: unknown): UsageSnapshot | null {
  const stripped = stripForbiddenFields(value);
  if (!isUsageSnapshot(stripped)) {
    return null;
  }
  const enabledProviders = parseOptionalEnabledProviders(
    (stripped as { enabledProviders?: unknown }).enabledProviders,
  );
  const allowed = new Set<string>(enabledProviders ?? PROVIDER_ORDER);
  const cards = stripped.cards.filter((card) => allowed.has(card.id)) as ProviderCard[];
  return {
    version: SNAPSHOT_VERSION,
    generatedAt: stripped.generatedAt,
    demo: stripped.demo === true ? true : undefined,
    ...(enabledProviders ? { enabledProviders } : {}),
    cards,
  };
}
