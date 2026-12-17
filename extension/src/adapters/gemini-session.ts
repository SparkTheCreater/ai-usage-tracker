import { GEMINI_WEB_ORIGIN } from "@ai-usage-tracker/shared";

export const GEMINI_SESSION_COOKIE_NAMES = [
  "__Secure-1PSID",
  "__Secure-3PSID",
  "SID",
] as const;

export async function hasGeminiSessionCookie(): Promise<boolean> {
  for (const name of GEMINI_SESSION_COOKIE_NAMES) {
    const cookie = await chrome.cookies.get({
      url: GEMINI_WEB_ORIGIN,
      name,
    });
    if (cookie?.value) {
      return true;
    }
  }
  return false;
}
