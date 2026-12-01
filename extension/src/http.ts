export interface JsonResponse {
  ok: boolean;
  status: number;
  data: unknown;
  text: string;
}

export async function fetchJson(
  url: string,
  init: RequestInit = {},
): Promise<JsonResponse> {
  const response = await fetch(url, init);
  const text = await response.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { ok: response.ok, status: response.status, data, text };
}

export function bearerHeaders(apiKey: string, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.set("Accept", "application/json");
  return headers;
}

export function statusMessage(status: number, fallback: string): string {
  if (status === 401 || status === 403) {
    return "认证失败，请检查登录状态或 API Key";
  }
  if (status === 404) {
    return "接口不存在或已变更";
  }
  if (status >= 500) {
    return "服务暂时不可用，请稍后重试";
  }
  return fallback;
}
