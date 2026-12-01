/** 宽松、可测试的 JSON 取值工具，适配各家接口字段名不一致的情况。 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

export function getPath(value: unknown, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  let current: unknown = value;
  for (const part of parts) {
    if (!isRecord(current) && !Array.isArray(current)) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = Number(part);
      current = Number.isInteger(index) ? current[index] : undefined;
    } else {
      current = current[part];
    }
  }
  return current;
}

export function firstDefined(value: unknown, paths: string[]): unknown {
  for (const path of paths) {
    const found = getPath(value, path);
    if (found !== undefined && found !== null && found !== "") {
      return found;
    }
  }
  return undefined;
}

export function firstNumber(value: unknown, paths: string[]): number | undefined {
  for (const path of paths) {
    const found = asNumber(getPath(value, path));
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

export function firstString(value: unknown, paths: string[]): string | undefined {
  for (const path of paths) {
    const found = asString(getPath(value, path));
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

export function unwrapData(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  if (value.data !== undefined && (isRecord(value.data) || Array.isArray(value.data))) {
    return value.data;
  }
  return value;
}

/** 将 0–1 的比例或已经是百分比的数字统一为 0–100。 */
export function toPercent(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value < 0) {
    return 0;
  }
  if (value <= 1) {
    return value * 100;
  }
  return Math.min(value, 100);
}

export function readErrorMessage(payload: unknown, fallback = "请求失败"): string {
  const message = firstString(payload, [
    "error.message",
    "error",
    "message",
    "msg",
    "error_msg",
    "detail",
  ]);
  if (typeof message === "string") {
    return message;
  }
  const type = firstString(payload, ["error.type", "type", "code", "error_code"]);
  return type ?? fallback;
}

export function containsToken(haystack: string, token: string): boolean {
  return haystack.toLowerCase().includes(token.toLowerCase());
}
