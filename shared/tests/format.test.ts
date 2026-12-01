import { describe, expect, it } from "vitest";
import { formatCurrency, formatPercent, formatUsd, formatYuan } from "../src/format.js";

describe("货币与百分比格式", () => {
  it("人民币与美元都固定两位小数，并使用对应地区的千分位", () => {
    expect(formatYuan(24.23)).toBe("¥24.23");
    expect(formatYuan(0)).toBe("¥0.00");
    expect(formatYuan(1234.5)).toBe("¥1,234.50");
    expect(formatUsd(20.29)).toBe("$20.29");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(2029)).toBe("$2,029.00");
  });

  it("formatCurrency 仅在 USD / US$ 时走美元，其余默认人民币", () => {
    expect(formatCurrency(20.29, "USD")).toBe("$20.29");
    expect(formatCurrency(20.29, "us$")).toBe("$20.29");
    expect(formatCurrency(24.23)).toBe("¥24.23");
    expect(formatCurrency(24.23, "CNY")).toBe("¥24.23");
    expect(formatCurrency(24.23, "")).toBe("¥24.23");
  });

  it("百分比四舍五入到一位小数，整数不保留小数点", () => {
    expect(formatPercent(100)).toBe("100%");
    expect(formatPercent(45.3)).toBe("45.3%");
    expect(formatPercent(45.34)).toBe("45.3%");
    expect(formatPercent(45.35)).toBe("45.4%");
  });
});
