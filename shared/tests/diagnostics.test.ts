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
