import { PROVIDER_TITLES, type CardStatus, type ProviderCard, type ProviderId } from "./types.js";

export function makeCard(
  id: ProviderId,
  overrides: Partial<Omit<ProviderCard, "id" | "title">> & { title?: string } = {},
): ProviderCard {
  return {
    id,
    title: overrides.title ?? PROVIDER_TITLES[id],
    status: overrides.status ?? "ok",
    period: overrides.period,
    metrics: overrides.metrics ?? [],
    unofficial: overrides.unofficial,
    message: overrides.message,
    updatedAt: overrides.updatedAt,
    diagnostics: overrides.diagnostics,
  };
}

export function notConfiguredCard(id: ProviderId, message: string): ProviderCard {
  return makeCard(id, { status: "not-configured", message, metrics: [] });
}

function statusMessageCard(
  id: ProviderId,
  status: "error" | "unavailable",
  message: string,
  extras?: Partial<ProviderCard>,
): ProviderCard {
  return makeCard(id, {
    status,
    message,
    metrics: extras?.metrics ?? [],
    period: extras?.period,
    unofficial: extras?.unofficial,
    updatedAt: extras?.updatedAt,
    diagnostics: status === "error" ? extras?.diagnostics : undefined,
  });
}

export function errorCard(id: ProviderId, message: string, extras?: Partial<ProviderCard>): ProviderCard {
  return statusMessageCard(id, "error", message, extras);
}

export function unavailableCard(
  id: ProviderId,
  message: string,
  extras?: Partial<ProviderCard>,
): ProviderCard {
  return statusMessageCard(id, "unavailable", message, extras);
}

export function withUpdatedAt(card: ProviderCard, at: Date = new Date()): ProviderCard {
  return { ...card, updatedAt: at.toISOString() };
}

export function worstStatus(statuses: CardStatus[]): CardStatus {
  const rank: Record<CardStatus, number> = {
    ok: 0,
    estimated: 1,
    degraded: 2,
    "not-configured": 3,
    unavailable: 4,
    error: 5,
  };
  return statuses.reduce((current, next) => (rank[next] > rank[current] ? next : current), "ok");
}
