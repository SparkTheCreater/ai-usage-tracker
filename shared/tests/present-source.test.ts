import { describe, expect, it } from "vitest";
import { usageSourceLabel } from "../src/present-source.js";

describe("用量数据来源标签", () => {
  it("把已知来源映射为展示文案，未知或空值不编造", () => {
    expect(usageSourceLabel("official-api")).toBe("官方 API");
    expect(usageSourceLabel("console-session")).toBe("控制台会话");
    expect(usageSourceLabel("admin-daily-bills")).toBe("官方日账单");
    expect(usageSourceLabel("balance-estimate")).toBe("余额快照估算");
    expect(usageSourceLabel(undefined)).toBeUndefined();
    expect(usageSourceLabel("")).toBeUndefined();
    expect(usageSourceLabel("unknown")).toBeUndefined();
  });
});
