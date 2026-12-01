export const CURSOR_ORIGIN = "https://cursor.com";
export const CURSOR_SESSION_COOKIE_NAME = "WorkosCursorSessionToken";

export async function getCursorSessionCookie(): Promise<string | undefined> {
  const cookie = await chrome.cookies.get({
    url: CURSOR_ORIGIN,
    name: CURSOR_SESSION_COOKIE_NAME,
  });
  return cookie?.value ? cookie.value : undefined;
}
