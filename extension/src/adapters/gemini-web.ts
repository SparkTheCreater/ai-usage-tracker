import {
  buildGeminiWebCard,
  GEMINI_WEB_GUIDANCE,
  geminiWebAccountPrefixes,
  geminiWebUsageQueryUrl,
  parseGeminiWebUsageResponse,
  unavailableCard,
  withUpdatedAt,
  type DiagnosticField,
  type ProviderCard,
} from "@ai-usage-tracker/shared";
import { statusMessage } from "../http.js";
import { hasGeminiSessionCookie } from "./gemini-session.js";

export const GEMINI_WEB_REDIRECT_MESSAGE =
  "Gemini Web 触发了登录或人机验证重定向，请先在浏览器中打开 gemini.google.com/usage 登录并完成验证后刷新。";
export const GEMINI_WEB_VERIFICATION_MESSAGE =
  "Google 需要人机验证，请先在浏览器中打开 gemini.google.com/usage 完成验证后刷新。";
export const GEMINI_WEB_AUTH_EXPIRED_MESSAGE =
  "Gemini Web 登录态已失效或无权限，请重新打开并登录 gemini.google.com/usage 后刷新。";
export const GEMINI_WEB_NO_WINDOWS_MESSAGE =
  "当前 Google 账号暂无可用的 Gemini Web 额度窗口，请打开 gemini.google.com/usage 确认。";
export const GEMINI_WEB_PARSE_ERROR_MESSAGE =
  "Gemini Web 用量接口响应结构已变更，请打开 gemini.google.com/usage 查看。";
export const GEMINI_WEB_RATE_LIMIT_MESSAGE = "Gemini Web 请求过于频繁，请稍后重试。";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const GOOGLE_SORRY_RE = /^https:\/\/(?:www\.)?google\.com\/sorry(?:\/|[?#]|$)/i;
const GOOGLE_ACCOUNTS_RE = /^https:\/\/accounts\.google\.com(?:\/|$)/i;

export interface GeminiWebCollectInput {
  accountIndex?: string;
  now?: Date;
}

function slotLabel(prefix: string): string {
  return prefix ? prefix.replace(/^\//, "").replaceAll("/", "_") : "u_0";
}

function redirectFailureMessage(response: Response): string | undefined {
  if (response.type === "opaqueredirect") {
    return GEMINI_WEB_REDIRECT_MESSAGE;
  }
  if (REDIRECT_STATUSES.has(response.status)) {
    const location = response.headers.get("location") || "";
    if (GOOGLE_SORRY_RE.test(location)) {
      return GEMINI_WEB_VERIFICATION_MESSAGE;
    }
    if (GOOGLE_ACCOUNTS_RE.test(location)) {
      return GEMINI_WEB_AUTH_EXPIRED_MESSAGE;
    }
    return GEMINI_WEB_REDIRECT_MESSAGE;
  }
  if (GOOGLE_SORRY_RE.test(response.url || "")) {
    return GEMINI_WEB_VERIFICATION_MESSAGE;
  }
  return undefined;
}

function isAuthFailure(response: Response, text: string): boolean {
  return (
    GOOGLE_ACCOUNTS_RE.test(response.url || "") ||
    response.status === 401 ||
    response.status === 403 ||
    (response.status === 200 && text.trimStart().startsWith("<"))
  );
}

function unavailableGemini(message: string, now: Date): ProviderCard {
  return withUpdatedAt(unavailableCard("gemini-web", message, { unofficial: true }), now);
}

export async function collectGeminiWeb(
  input: GeminiWebCollectInput = {},
): Promise<ProviderCard> {
  const now = input.now || new Date();
  const diagnostics: DiagnosticField[] = [];
  try {
    const signedIn = await hasGeminiSessionCookie();
    if (!signedIn) {
      return unavailableGemini(GEMINI_WEB_GUIDANCE, now);
    }

    const prefixes = geminiWebAccountPrefixes(input.accountIndex);
    let sawNoWindows = false;

    for (const prefix of prefixes) {
      const slot = slotLabel(prefix);
      const response = await fetch(geminiWebUsageQueryUrl(prefix), {
        method: "GET",
        credentials: "include",
        redirect: "manual",
        headers: { Accept: "application/json, text/plain, */*" },
      });
      diagnostics.push({ path: `gemini.${slot}.status`, value: response.status });

      const redirectError = redirectFailureMessage(response);
      if (redirectError) {
        return unavailableGemini(redirectError, now);
      }

      const text = await response.text();
      if (isAuthFailure(response, text)) {
        return unavailableGemini(GEMINI_WEB_AUTH_EXPIRED_MESSAGE, now);
      }
      if (response.status === 429) {
        return unavailableGemini(GEMINI_WEB_RATE_LIMIT_MESSAGE, now);
      }
      if (response.status !== 200) {
        return unavailableGemini(
          `${statusMessage(response.status, `非官方接口返回 HTTP ${response.status}`)}。${GEMINI_WEB_GUIDANCE}`,
          now,
        );
      }

      const parsed = parseGeminiWebUsageResponse(text);
      if (parsed.kind === "ok") {
        diagnostics.push({ path: "gemini.account_slot", value: prefix || "/u/0" });
        if (parsed.usage.subscriptionTier) {
          diagnostics.push({ path: "gemini.tier", value: parsed.usage.subscriptionTier });
        }
        return buildGeminiWebCard(parsed.usage, { diagnostics, now });
      }
      if (parsed.kind === "no-windows") {
        diagnostics.push({ path: `gemini.${slot}.result`, value: "no_windows" });
        if (prefixes.length > 1) {
          sawNoWindows = true;
          continue;
        }
        return unavailableGemini(GEMINI_WEB_NO_WINDOWS_MESSAGE, now);
      }
      if (parsed.kind === "unauthenticated") {
        return unavailableGemini(GEMINI_WEB_AUTH_EXPIRED_MESSAGE, now);
      }
      if (parsed.kind === "permission-denied") {
        diagnostics.push({ path: `gemini.${slot}.result`, value: "permission_denied" });
        continue;
      }
      return unavailableGemini(GEMINI_WEB_PARSE_ERROR_MESSAGE, now);
    }

    return unavailableGemini(
      sawNoWindows ? GEMINI_WEB_NO_WINDOWS_MESSAGE : GEMINI_WEB_AUTH_EXPIRED_MESSAGE,
      now,
    );
  } catch (error) {
    return unavailableGemini(
      `${error instanceof Error ? error.message : "读取失败"}。${GEMINI_WEB_GUIDANCE}`,
      now,
    );
  }
}
