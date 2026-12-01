import { describe, expect, it } from "vitest";
import { generateSyncToken, tokensMatch } from "../src/token.js";

describe("同步 Token", () => {
  it("生成 32 字节十六进制 Token，并做常量时间比较", () => {
    const token = generateSyncToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(tokensMatch(token, token)).toBe(true);
    expect(tokensMatch(token, generateSyncToken())).toBe(false);
    expect(tokensMatch("", "")).toBe(false);
    expect(tokensMatch(token, token.slice(0, 8))).toBe(false);
  });
});
