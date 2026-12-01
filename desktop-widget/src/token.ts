import { randomBytes, timingSafeEqual } from "node:crypto";

export function generateSyncToken(): string {
  return randomBytes(32).toString("hex");
}

export function tokensMatch(expected: string, provided: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  if (left.length === 0 || left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}
