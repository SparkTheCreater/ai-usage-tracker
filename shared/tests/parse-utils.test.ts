import { describe, expect, it } from "vitest";
import { firstDefined, firstNumber, firstString } from "../src/parse-utils.js";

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
