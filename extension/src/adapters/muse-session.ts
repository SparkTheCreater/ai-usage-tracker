import { MUSE_URL } from "@ai-usage-tracker/shared";

export async function hasMuseSessionCookie(): Promise<boolean> {
  if (!(globalThis as { chrome?: typeof chrome }).chrome?.cookies?.getAll) {
    return false;
  }
  const cookies = await chrome.cookies.getAll({ url: MUSE_URL });
  return cookies.some((cookie) => Boolean(cookie.value));
}
