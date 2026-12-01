import { describe, expect, it } from "vitest";
import { asString, firstDefined, firstNumber, firstString, readErrorMessage, toPercent, unwrapData } from "../src/parse-utils.js";

describe("路径取值", () => {
  it("firstDefined 跳过 undefined、null 和空字符串，返回第一个有效值", () => {
    const source = { a: "", b: null, c: { d: "ok" }, e: 0 };
    expect(firstDefined(source, ["a", "b", "c.d"])).toBe("ok");
    expect(firstDefined(source, ["e"])).toBe(0);
    expect(firstDefined(source, ["missing", "a"])).toBeUndefined();
    expect(firstDefined(undefined, ["a"])).toBeUndefined();
  });

  it("firstNumber 与 firstString 按路径顺序取值", () => {
    const source = { n: "1.5", s: 12, nested: { label: "hi" } };
    expect(firstNumber(source, ["missing", "n"])).toBeCloseTo(1.5);
    expect(firstString(source, ["missing", "nested.label"])).toBe("hi");
  });
});

  it("asString 接受有限数字，拒绝 Infinity；toPercent 把 0–1 放大为百分比", () => {
    expect(asString(12)).toBe("12");
    expect(asString(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(asString(Number.NaN)).toBeUndefined();
    expect(toPercent(-5)).toBe(0);
    expect(toPercent(0)).toBe(0);
    expect(toPercent(1)).toBe(100);
    expect(toPercent(0.34)).toBeCloseTo(34);
    expect(toPercent(50)).toBe(50);
    expect(toPercent(150)).toBe(100);
  });

  it("unwrapData 只展开对象或数组 data，readErrorMessage 在无文案时回退", () => {
    expect(unwrapData({ data: { a: 1 } })).toEqual({ a: 1 });
    expect(unwrapData({ data: [1, 2] })).toEqual([1, 2]);
    expect(unwrapData({ data: 123 })).toEqual({ data: 123 });
    expect(unwrapData("plain")).toBe("plain");
    expect(readErrorMessage({ type: "data_not_ready" })).toBe("data_not_ready");
    expect(readErrorMessage({ status: "fail" })).toBe("请求失败");
    expect(readErrorMessage({ status: "fail" }, "自定义失败")).toBe("自定义失败");
  });
