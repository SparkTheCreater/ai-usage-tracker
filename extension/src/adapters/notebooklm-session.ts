import { NOTEBOOKLM_ORIGINS } from "@ai-usage-tracker/shared";

export const NOTEBOOKLM_SESSION_COOKIE_NAMES = [
  "__Secure-1PSID",
  "__Secure-3PSID",
  "SID",
] as const;

export async function hasNotebookLMSessionCookie(): Promise<boolean> {
  if (!chrome.cookies?.get) {
    return false;
  }
  for (const origin of NOTEBOOKLM_ORIGINS) {
    for (const name of NOTEBOOKLM_SESSION_COOKIE_NAMES) {
      const cookie = await chrome.cookies.get({ url: origin, name });
      if (cookie?.value) {
        return true;
      }
    }
  }
  return false;
}
