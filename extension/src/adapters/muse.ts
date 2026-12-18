import {
  buildMuseCard,
  DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID,
  extractMuseChunkUrls,
  extractMuseSubscriptionActionId,
  MUSE_GUIDANCE,
  MUSE_ORIGIN,
  MUSE_SUBSCRIPTION_ACTION_BODY,
  MUSE_URL,
  parseMuseSubscriptionResponse,
  unavailableCard,
  withUpdatedAt,
  type DiagnosticField,
  type MuseParseResult,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { statusMessage } from "../http.js";
import { hasMuseSessionCookie } from "./muse-session.js";

export const MUSE_AUTH_EXPIRED_MESSAGE =
  "Muse 登录态已失效或无权限，请先在当前浏览器打开 muse.ai（设置 → 通用 → 使用情况）重新登录后刷新。";
export const MUSE_REDIRECT_MESSAGE =
  "Muse 触发了登录或地区重定向，请先在当前浏览器打开 muse.ai 登录并确认账号可用后刷新。";
export const MUSE_UNAVAILABLE_MESSAGE =
  "当前 Muse 账号暂无法读取用量（可能未开通或受地区限制），请打开 muse.ai（设置 → 通用 → 使用情况）确认。";
export const MUSE_PARSE_ERROR_MESSAGE =
  "Muse 用量接口或 Server Action 已变更，请打开 muse.ai（设置 → 通用 → 使用情况）查看。";
export const MUSE_RATE_LIMIT_MESSAGE = "Muse 请求过于频繁，请稍后重试。";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_DISCOVERY_CHUNKS = 25;
const DISCOVERY_BATCH_SIZE = 5;
export const MUSE_REQUEST_TIMEOUT_MS = 10_000;

function requestTimeoutSignal(): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(MUSE_REQUEST_TIMEOUT_MS)
    : undefined;
}

/** 仅允许 https://muse.ai 同源 URL，避免发现阶段携带 Cookie 请求外域。 */
export function isSameMuseOrigin(url: string | undefined): boolean {
  if (!url) {
    return false;
  }
  try {
    return new URL(url).origin === MUSE_ORIGIN;
  } catch {
    return false;
  }
}

const MUSE_DNR_RULE_ID = 11001;

async function ensureMuseOriginRule(diagnostics: DiagnosticField[]): Promise<void> {
  const dnr = (globalThis as { chrome?: typeof chrome }).chrome?.declarativeNetRequest;
  if (!dnr?.updateSessionRules) {
    return;
  }
  try {
    await dnr.updateSessionRules({
      removeRuleIds: [MUSE_DNR_RULE_ID],
      addRules: [
        {
          id: MUSE_DNR_RULE_ID,
          priority: 1,
          action: {
            type: "modifyHeaders" as chrome.declarativeNetRequest.RuleActionType,
            requestHeaders: [
              {
                header: "Origin",
                operation: "set" as chrome.declarativeNetRequest.HeaderOperation,
                value: MUSE_ORIGIN,
              },
              {
                header: "Referer",
                operation: "set" as chrome.declarativeNetRequest.HeaderOperation,
                value: MUSE_URL,
              },
              {
                header: "Sec-Fetch-Site",
                operation: "set" as chrome.declarativeNetRequest.HeaderOperation,
                value: "same-origin",
              },
            ],
          },
          condition: {
            urlFilter: "||muse.ai/",
            tabIds: [-1],
            requestMethods: ["post" as chrome.declarativeNetRequest.RequestMethod],
            resourceTypes: [
              "xmlhttprequest" as chrome.declarativeNetRequest.ResourceType,
              "other" as chrome.declarativeNetRequest.ResourceType,
            ],
          },
        },
      ],
    });
    diagnostics.push({ path: "muse.dnr_rule", value: "ok" });
  } catch {
    diagnostics.push({ path: "muse.dnr_rule", value: "error" });
  }
}


function unavailableMuse(
  message: string,
  now: Date,
  diagnostics: DiagnosticField[],
): ProviderCard {
  const card = withUpdatedAt(unavailableCard("muse", message, { unofficial: true }), now);
  return diagnostics.length > 0 ? { ...card, diagnostics } : card;
}

interface ActionCallResult {
  kind: "parsed" | "redirect" | "auth" | "rate-limit" | "http-error";
  status: number;
  parsed?: MuseParseResult;
}

async function callMuseSubscriptionAction(
  actionId: string,
  diagnostics: DiagnosticField[],
  stage: "default" | "discovered",
): Promise<ActionCallResult> {
  const response = await fetch(MUSE_URL, {
    method: "POST",
    credentials: "include",
    redirect: "manual",
    headers: {
      Accept: "text/x-component",
      "Content-Type": "text/plain;charset=UTF-8",
      "Next-Action": actionId,
    },
    body: MUSE_SUBSCRIPTION_ACTION_BODY,
    signal: requestTimeoutSignal(),
  });

  diagnostics.push({ path: `muse.${stage}.status`, value: response.status });

  if (response.type === "opaqueredirect" || REDIRECT_STATUSES.has(response.status)) {
    return { kind: "redirect", status: response.status };
  }
  if (response.status === 401 || response.status === 403) {
    return { kind: "auth", status: response.status };
  }
  if (response.status === 429) {
    return { kind: "rate-limit", status: response.status };
  }
  if (!response.ok) {
    return { kind: "http-error", status: response.status };
  }

  const text = await response.text();
  const parsed = parseMuseSubscriptionResponse(text);
  diagnostics.push({ path: `muse.${stage}.parse`, value: parsed.kind });
  if (parsed.kind !== "ok" && parsed.reason) {
    diagnostics.push({ path: `muse.${stage}.reason`, value: parsed.reason.slice(0, 80) });
  }
  return { kind: "parsed", status: response.status, parsed };
}

interface DiscoveryResult {
  id: string | null;
  redirected: boolean;
}

async function discoverLatestMuseActionId(
  diagnostics: DiagnosticField[],
): Promise<DiscoveryResult> {
  try {
    const pageResponse = await fetch(MUSE_URL, {
      method: "GET",
      credentials: "include",
      redirect: "follow",
      headers: { Accept: "text/html,application/xhtml+xml,*/*" },
      signal: requestTimeoutSignal(),
    });
    diagnostics.push({ path: "muse.discovery.page_status", value: pageResponse.status });
    if (pageResponse.url && !isSameMuseOrigin(pageResponse.url)) {
      diagnostics.push({ path: "muse.discovery.redirected", value: true });
      return { id: null, redirected: true };
    }
    if (!pageResponse.ok) {
      return { id: null, redirected: false };
    }
    const html = await pageResponse.text();
    const chunkUrls = extractMuseChunkUrls(html, MUSE_ORIGIN)
      .filter((url) => isSameMuseOrigin(url))
      .slice(0, MAX_DISCOVERY_CHUNKS);
    diagnostics.push({ path: "muse.discovery.chunks", value: chunkUrls.length });

    for (let i = 0; i < chunkUrls.length; i += DISCOVERY_BATCH_SIZE) {
      const batch = chunkUrls.slice(i, i + DISCOVERY_BATCH_SIZE);
      const scripts = await Promise.all(
        batch.map(async (url) => {
          try {
            const res = await fetch(url, {
              method: "GET",
              credentials: "include",
              signal: requestTimeoutSignal(),
            });
            return res.ok ? await res.text() : "";
          } catch {
            return "";
          }
        }),
      );
      for (const script of scripts) {
        const found = extractMuseSubscriptionActionId(script);
        if (found) {
          diagnostics.push({ path: "muse.discovery.found", value: true });
          return { id: found, redirected: false };
        }
      }
    }
    diagnostics.push({ path: "muse.discovery.found", value: false });
    return { id: null, redirected: false };
  } catch {
    diagnostics.push({ path: "muse.discovery.error", value: true });
    return { id: null, redirected: false };
  }
}

function shouldTryActionDiscovery(result: ActionCallResult): boolean {
  if (result.kind === "http-error") {
    return result.status === 404 || result.status === 405 || result.status >= 500;
  }
  if (result.kind === "parsed" && result.parsed?.kind === "invalid") {
    return true;
  }
  return false;
}

function resultToCard(
  result: ActionCallResult,
  actionSource: "default" | "discovered",
  diagnostics: DiagnosticField[],
  now: Date,
): ProviderCard {
  if (result.kind === "redirect") {
    return unavailableMuse(MUSE_REDIRECT_MESSAGE, now, diagnostics);
  }
  if (result.kind === "auth") {
    return unavailableMuse(MUSE_AUTH_EXPIRED_MESSAGE, now, diagnostics);
  }
  if (result.kind === "rate-limit") {
    return unavailableMuse(MUSE_RATE_LIMIT_MESSAGE, now, diagnostics);
  }
  if (result.kind === "http-error") {
    return unavailableMuse(
      `${statusMessage(result.status, `非官方接口返回 HTTP ${result.status}`)}。${MUSE_GUIDANCE}`,
      now,
      diagnostics,
    );
  }

  const parsed = result.parsed;
  if (!parsed) {
    return unavailableMuse(MUSE_PARSE_ERROR_MESSAGE, now, diagnostics);
  }
  if (parsed.kind === "ok") {
    diagnostics.push({ path: "muse.action_source", value: actionSource });
    if (parsed.usage.state) {
      diagnostics.push({ path: "muse.state", value: parsed.usage.state });
    }
    if (parsed.usage.quotaStatus) {
      diagnostics.push({ path: "muse.quota_status", value: parsed.usage.quotaStatus });
    }
    diagnostics.push({
      path: "muse.has_topup",
      value: parsed.usage.topupPercentUsed !== undefined || Boolean(parsed.usage.topupRowValueLabel),
    });
    return buildMuseCard(parsed.usage, { diagnostics, now });
  }
  if (parsed.kind === "unauthenticated") {
    return unavailableMuse(MUSE_AUTH_EXPIRED_MESSAGE, now, diagnostics);
  }
  if (parsed.kind === "unavailable") {
    return unavailableMuse(MUSE_UNAVAILABLE_MESSAGE, now, diagnostics);
  }
  return unavailableMuse(MUSE_PARSE_ERROR_MESSAGE, now, diagnostics);
}

export async function collectMuse(now: Date = new Date()): Promise<ProviderCard> {
  const diagnostics: DiagnosticField[] = [];
  try {
    const signedIn = await hasMuseSessionCookie();
    diagnostics.push({ path: "muse.cookie_present", value: signedIn });
    if (!signedIn) {
      return unavailableMuse(MUSE_GUIDANCE, now, diagnostics);
    }

    await ensureMuseOriginRule(diagnostics);

    const initial = await callMuseSubscriptionAction(
      DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID,
      diagnostics,
      "default",
    );
    if (!shouldTryActionDiscovery(initial)) {
      return resultToCard(initial, "default", diagnostics, now);
    }

    const discovery = await discoverLatestMuseActionId(diagnostics);
    if (discovery.redirected) {
      return unavailableMuse(MUSE_AUTH_EXPIRED_MESSAGE, now, diagnostics);
    }
    const discoveredId = discovery.id;
    if (!discoveredId || discoveredId === DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID) {
      return resultToCard(initial, "default", diagnostics, now);
    }

    const retried = await callMuseSubscriptionAction(discoveredId, diagnostics, "discovered");
    return resultToCard(retried, "discovered", diagnostics, now);
  } catch (error) {
    diagnostics.push({ path: "muse.network_error", value: true });
    return unavailableMuse(
      `${error instanceof Error ? error.message : "读取失败"}。${MUSE_GUIDANCE}`,
      now,
      diagnostics,
    );
  }
}
