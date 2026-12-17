import {
  sanitizeProviderCard,
  SYNC_ANTIGRAVITY_PATH,
  SYNC_HOST,
  SYNC_PORT,
  SYNC_TOKEN_HEADER,
  unavailableCard,
  withUpdatedAt,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { statusMessage } from "../http.js";
import { fetchWidgetPairingToken } from "../sync.js";

export const ANTIGRAVITY_WIDGET_REQUIRED_MESSAGE =
  "需要启动本机桌面小组件以通过 agy CLI 读取 Antigravity 用量。";
export const ANTIGRAVITY_FETCH_FAILED_MESSAGE =
  "无法从本机桌面小组件读取 Antigravity 用量，请确认小组件已更新并正在运行。";
export const ANTIGRAVITY_TIMEOUT_MESSAGE =
  "读取本机 Antigravity 用量超时，请确认桌面小组件和 agy CLI 正常运行。";

const ANTIGRAVITY_FETCH_TIMEOUT_MS = 16_000;

export interface AntigravityCollectOptions {
  syncToken?: string;
  now?: Date;
  onSyncToken?: (token: string) => Promise<void>;
}

function antigravityUrl(): string {
  return `http://${SYNC_HOST}:${SYNC_PORT}${SYNC_ANTIGRAVITY_PATH}`;
}

async function fetchAntigravityWithTimeout(token: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANTIGRAVITY_FETCH_TIMEOUT_MS);
  try {
    return await fetch(antigravityUrl(), {
      method: "GET",
      headers: {
        Accept: "application/json",
        [SYNC_TOKEN_HEADER]: token,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveInitialToken(
  options: AntigravityCollectOptions,
): Promise<string | null> {
  const existing = options.syncToken?.trim();
  if (existing) {
    return existing;
  }
  const pairing = await fetchWidgetPairingToken();
  if (!pairing.ok) {
    return null;
  }
  await options.onSyncToken?.(pairing.token);
  return pairing.token;
}

async function fetchWithAutoRepair(
  token: string,
  options: AntigravityCollectOptions,
): Promise<Response> {
  const response = await fetchAntigravityWithTimeout(token);
  if (response.status !== 401) {
    return response;
  }
  const pairing = await fetchWidgetPairingToken();
  if (!pairing.ok || pairing.token === token) {
    return response;
  }
  await options.onSyncToken?.(pairing.token);
  return fetchAntigravityWithTimeout(pairing.token);
}

function parseAntigravityResponseBody(body: unknown): ProviderCard | null {
  if (!body || typeof body !== "object") {
    return null;
  }
  const record = body as { ok?: unknown; card?: unknown };
  if (record.ok !== true) {
    return null;
  }
  const card = sanitizeProviderCard(record.card);
  return card && card.id === "antigravity" ? card : null;
}

export async function collectAntigravity(
  options: AntigravityCollectOptions = {},
): Promise<ProviderCard> {
  const now = options.now ?? new Date();
  try {
    const token = await resolveInitialToken(options);
    if (!token) {
      return withUpdatedAt(
        unavailableCard("antigravity", ANTIGRAVITY_WIDGET_REQUIRED_MESSAGE),
        now,
      );
    }

    const response = await fetchWithAutoRepair(token, options);
    if (!response.ok) {
      return withUpdatedAt(
        unavailableCard(
          "antigravity",
          statusMessage(response.status, ANTIGRAVITY_FETCH_FAILED_MESSAGE),
        ),
        now,
      );
    }

    const body = await response.json();
    const card = parseAntigravityResponseBody(body);
    if (!card) {
      return withUpdatedAt(
        unavailableCard("antigravity", ANTIGRAVITY_FETCH_FAILED_MESSAGE),
        now,
      );
    }
    return card.updatedAt ? card : withUpdatedAt(card, now);
  } catch (error) {
    const message =
      error instanceof DOMException && error.name === "AbortError"
        ? ANTIGRAVITY_TIMEOUT_MESSAGE
        : ANTIGRAVITY_WIDGET_REQUIRED_MESSAGE;
    return withUpdatedAt(unavailableCard("antigravity", message), now);
  }
}
