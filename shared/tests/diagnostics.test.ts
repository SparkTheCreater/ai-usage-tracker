import { describe, expect, it } from "vitest";
import { summarizeDiagnosticFields } from "../src/index.js";

describe("诊断信息脱敏", () => {
  it("只保留字段路径和数值摘要，去掉 Cookie、Token 和过长字符串", () => {
    const fields = summarizeDiagnosticFields(
      {
        membershipType: "pro_plus",
        individualUsage: { plan: { autoPercentUsed: 0, apiPercentUsed: 12 } },
        cookie: "WorkosCursorSessionToken=abc",
        sessionToken: "secret",
        apiKey: "sk-live-should-hide",
        token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sign",
      },
      { prefix: "usage-summary" },
    );
    const paths = fields.map((item) => item.path);
    expect(paths).toContain("usage-summary.membershipType");
    expect(paths).toContain("usage-summary.individualUsage.plan.autoPercentUsed");
    expect(fields.find((item) => item.path.endsWith("autoPercentUsed"))?.value).toBe(0);
    expect(paths.some((path) => /cookie|token|apiKey/i.test(path))).toBe(false);
    expect(fields.some((item) => String(item.value).includes("sk-live"))).toBe(false);
  });
});

  it("记录空数组，并跳过不可解析的数值与 token 形态字符串", () => {
    const fields = summarizeDiagnosticFields(
      {
        empty: [],
        invalid: Number.NaN,
        note: "ok",
        jwtish: "aaa." + "b".repeat(40) + ".ccc",
        list: [1, { ok: true }],
      },
      { prefix: "probe" },
    );
    const paths = fields.map((item) => item.path);
    expect(paths).toContain("probe.empty");
    expect(fields.find((item) => item.path === "probe.empty")?.value).toBe("[]");
    expect(paths).toContain("probe.note");
    expect(paths).toContain("probe.list[0]");
    expect(paths).toContain("probe.list[1].ok");
    expect(paths).not.toContain("probe.invalid");
    expect(paths).not.toContain("probe.jwtish");
  });

  it("按长度与 JWT 形态隐藏字符串，并尊重 maxEntries 与深度上限", () => {
    const borderline = summarizeDiagnosticFields(
      { shortish: "x".repeat(64), tooLong: "y".repeat(65), almostJwt: "a.b." + "c".repeat(36), longPlain: "n".repeat(50) },
      { prefix: "t" },
    );
    const paths = borderline.map((item) => item.path);
    expect(paths).toContain("t.shortish");
    expect(paths).not.toContain("t.tooLong");
    expect(paths).toContain("t.almostJwt");
    expect(paths).toContain("t.longPlain");

    const limited = summarizeDiagnosticFields(
      { a: 1, b: 2, c: 3, d: 4 },
      { maxEntries: 2 },
    );
    expect(limited).toHaveLength(2);
    expect(summarizeDiagnosticFields({ a: 1, b: 2 }, { maxEntries: 0 })).toEqual([]);

    const nest = (depth: number): unknown => {
      let current: unknown = "leaf";
      for (let i = 0; i < depth; i += 1) {
        current = { child: current };
      }
      return current;
    };
    const deepEnough = summarizeDiagnosticFields(nest(8), { prefix: "root" });
    expect(deepEnough.some((item) => item.value === "leaf")).toBe(true);
    const tooDeep = summarizeDiagnosticFields(nest(9), { prefix: "root" });
    expect(tooDeep.some((item) => item.value === "leaf")).toBe(false);

    const nestArr = (depth: number): unknown => {
      let current: unknown = "leaf";
      for (let i = 0; i < depth; i += 1) {
        current = [current];
      }
      return current;
    };
    expect(summarizeDiagnosticFields(nestArr(8), { prefix: "arr" }).some((item) => item.value === "leaf")).toBe(true);
    expect(summarizeDiagnosticFields(nestArr(9), { prefix: "arr" }).some((item) => item.value === "leaf")).toBe(false);

    const hidden = summarizeDiagnosticFields({ note: "sk-should-hide" }, { prefix: "p" });
    expect(hidden.map((item) => item.path)).not.toContain("p.note");
  });
