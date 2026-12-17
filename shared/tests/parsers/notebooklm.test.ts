import { describe, expect, it } from "vitest";
import {
  buildNotebookLMBatchExecuteBody,
  buildNotebookLMBatchExecuteUrl,
  buildNotebookLMCard,
  buildNotebookLMMetrics,
  formatNotebookLMTitle,
  hasNotebookLMUsage,
  isNotebookLMHost,
  NOTEBOOKLM_GUIDANCE,
  NOTEBOOKLM_RPC_IDS,
  parseBatchExecutePayload,
  parseNotebookLMAccountLimits,
  parseNotebookLMComputeMeteringEnabled,
  parseNotebookLMNotebookCount,
  parseNotebookLMPageTokens,
  parseNotebookLMQuotaSummary,
} from "../../src/index.js";

function wrapChunkedBatchExecute(rpcId: string, innerData: unknown): string {
  const frame = JSON.stringify([["wrb.fr", rpcId, JSON.stringify(innerData), null, null, null, "generic"]]);
  return `)]}'\n\n${frame.length}\n${frame}\n`;
}

describe("NotebookLM 域名与页面 Token 解析", () => {
  it("识别 notebook.google.com 与 notebooklm.google.com，拒绝其他域名", () => {
    expect(isNotebookLMHost("notebook.google.com")).toBe(true);
    expect(isNotebookLMHost("NOTEBOOKLM.GOOGLE.COM")).toBe(true);
    expect(isNotebookLMHost("https://notebook.google.com/")).toBe(true);
    expect(isNotebookLMHost("https://notebooklm.google.com/notebook/abc")).toBe(true);
    expect(isNotebookLMHost("https://accounts.google.com/ServiceLogin")).toBe(false);
    expect(isNotebookLMHost("")).toBe(false);
    expect(isNotebookLMHost("not a url")).toBe(false);
  });

  it("从 WIZ_global_data 提取 SNlM0e、cfb2h 和 FdrFJe", () => {
    const html = `
      <script>
        window.WIZ_global_data = {
          "SNlM0e":"AJv123:456789",
          "cfb2h":"boq_labs-tailwind-frontend_20261201.01_p0",
          "FdrFJe":"-9876543210"
        };
      </script>
    `;
    expect(parseNotebookLMPageTokens(html)).toEqual({
      csrfToken: "AJv123:456789",
      buildLabel: "boq_labs-tailwind-frontend_20261201.01_p0",
      sessionId: "-9876543210",
    });
  });

  it("缺少 SNlM0e 或空 HTML 时返回 undefined，且支持缺失可选字段", () => {
    expect(parseNotebookLMPageTokens("")).toBeUndefined();
    expect(parseNotebookLMPageTokens(`{"cfb2h":"only-bl"}`)).toBeUndefined();
    expect(parseNotebookLMPageTokens(`{"SNlM0e":"   "}`)).toBeUndefined();
    expect(parseNotebookLMPageTokens(`{"SNlM0e":"tok-only"}`)).toEqual({
      csrfToken: "tok-only",
      buildLabel: undefined,
      sessionId: undefined,
    });
  });

  it("构造 batchexecute 请求 URL 与表单体", () => {
    const url = buildNotebookLMBatchExecuteUrl(
      "https://notebook.google.com/",
      NOTEBOOKLM_RPC_IDS.LIST_QUOTA_SUMMARY,
      { csrfToken: "csrf-1", buildLabel: "bl-1", sessionId: "sid-1" },
      123456,
    );
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://notebook.google.com");
    expect(parsed.pathname).toBe("/_/LabsTailwindUi/data/batchexecute");
    expect(parsed.searchParams.get("rpcids")).toBe("EylDcb");
    expect(parsed.searchParams.get("bl")).toBe("bl-1");
    expect(parsed.searchParams.get("f.sid")).toBe("sid-1");
    expect(parsed.searchParams.get("rt")).toBe("c");
    expect(parsed.searchParams.get("_reqid")).toBe("123456");

    const minimalUrl = new URL(
      buildNotebookLMBatchExecuteUrl("https://notebooklm.google.com", "SatQRc", { csrfToken: "csrf-2" }),
    );
    expect(minimalUrl.searchParams.has("bl")).toBe(false);
    expect(minimalUrl.searchParams.has("f.sid")).toBe(false);

    const body = buildNotebookLMBatchExecuteBody("EylDcb", [null], "csrf-1");
    expect(body.get("at")).toBe("csrf-1");
    expect(JSON.parse(body.get("f.req") || "")).toEqual([[["EylDcb", "[null]", null, "generic"]]]);
  });
});

describe("batchexecute 响应解析", () => {
  it("解析标准 rt=c 分块响应与流式占位后的最终帧", () => {
    const chunked = wrapChunkedBatchExecute("EylDcb", [1, [[null, null, null, null, 1, [1700000000, 0], 12.5, 87.5]]]);
    const parsed = parseBatchExecutePayload(chunked, "EylDcb");
    expect(parsed.ok).toBe(true);
    expect(parsed.data).toEqual([1, [[null, null, null, null, 1, [1700000000, 0], 12.5, 87.5]]]);

    const multiFrame = [
      ")]}'",
      JSON.stringify([["wrb.fr", "wXbhsf", null, null, null, null, "generic"]]),
      JSON.stringify([["wrb.fr", "wXbhsf", "[[[\"Notebook 1\"]]]", null, null, null, "generic"]]),
    ].join("\n");
    expect(parseBatchExecutePayload(multiFrame, "wXbhsf")).toEqual({
      ok: true,
      data: [[["Notebook 1"]]],
    });
  });

  it("支持直接 JSON 对象载荷并识别 er / 状态码错误 / 方法漂移 / 非法 JSON", () => {
    const directPayload = `)]}'\n[["wrb.fr","SatQRc",[true],null,null,null,"generic"]]`;
    expect(parseBatchExecutePayload(directPayload, "SatQRc")).toEqual({ ok: true, data: [true] });

    const erFrame = `)]}'\n[["er","wXbhsf","Authentication failed",null,null]]`;
    expect(parseBatchExecutePayload(erFrame, "wXbhsf")).toEqual({
      ok: false,
      error: "Authentication failed",
    });

    const erUnnamed = `)]}'\n[["er","wXbhsf",123]]`;
    expect(parseBatchExecutePayload(erUnnamed, "wXbhsf")).toEqual({
      ok: false,
      error: "RPC error",
    });

    const deniedFrame = `)]}'\n[["wrb.fr","wXbhsf",null,null,null,[7],"generic"]]`;
    expect(parseBatchExecutePayload(deniedFrame, "wXbhsf")).toEqual({
      ok: false,
      error: "RPC error 7",
    });

    const badInner = `)]}'\n[["wrb.fr","EylDcb","{bad-json",null,null,null,"generic"]]`;
    expect(parseBatchExecutePayload(badInner, "EylDcb")).toEqual({
      ok: false,
      error: "无法解析 RPC 载荷",
    });

    const drifted = wrapChunkedBatchExecute("ZZdrift", [1]);
    expect(parseBatchExecutePayload(drifted, "EylDcb")).toEqual({
      ok: false,
      error: "未找到 EylDcb 响应帧",
    });

    expect(parseBatchExecutePayload("", "EylDcb").ok).toBe(false);
    expect(parseBatchExecutePayload("not-json", "EylDcb").ok).toBe(false);
    expect(parseBatchExecutePayload(`)]}'\n123\n"scalar"`, "EylDcb").ok).toBe(false);
    expect(parseBatchExecutePayload(`)]}'\n[["other","EylDcb","[1]"]]`, "EylDcb").ok).toBe(false);
  });
});

describe("NotebookLM 算力额度与账号容量解析", () => {
  it("解析 GetAccount 的 computeMeteringEnabled 标记", () => {
    expect(
      parseNotebookLMComputeMeteringEnabled([[null, null, null, null, [null, null, null, null, null, null, true]]]),
    ).toBe(true);
    expect(
      parseNotebookLMComputeMeteringEnabled([[null, null, null, null, [null, null, null, null, null, null, false]]]),
    ).toBe(false);
    expect(parseNotebookLMComputeMeteringEnabled(null)).toBeUndefined();
    expect(parseNotebookLMComputeMeteringEnabled([null])).toBeUndefined();
    expect(parseNotebookLMComputeMeteringEnabled([[null, null, null, null, null]])).toBeUndefined();
  });

  it("按 window code 识别 5 小时窗口与周窗口，不受数组顺序影响", () => {
    const parsed = parseNotebookLMQuotaSummary([
      1,
      [
        [null, null, null, null, 2, [1700604800, 0], 14.2, 85.8],
        [null, null, null, null, 1, [1700000000, 500_000_000], 35.75, 64.25],
        [null, null, null, null, 99, [1700000000, 0], 5, 95],
      ],
    ]);
    expect(parsed.status).toBe(1);
    expect(parsed.fiveHour).toEqual({
      code: 1,
      kind: "five-hour",
      usedPercent: 35.75,
      remainingPercent: 64.25,
      resetAt: new Date(1700000000500),
    });
    expect(parsed.weekly).toEqual({
      code: 2,
      kind: "weekly",
      usedPercent: 14.2,
      remainingPercent: 85.8,
      resetAt: new Date(1700604800000),
    });
  });

  it("处理 proto3 零值省略（used 或 remaining 省略为 null）以及 SKIPPED / FAILED 状态", () => {
    const elided = parseNotebookLMQuotaSummary([
      1,
      [
        [null, null, null, null, 1, "2026-12-01T10:00:00.000Z", null, 100],
        [null, null, null, null, 2, [0, 0], 100, null],
        [null, null, null, null, 1, null, null, null],
        "not-an-array",
        [null, null, null, null, null, null, 10, 90],
      ],
    ]);
    expect(elided.fiveHour).toEqual({
      code: 1,
      kind: "five-hour",
      usedPercent: 0,
      remainingPercent: 100,
      resetAt: new Date("2026-12-01T10:00:00.000Z"),
    });
    expect(elided.weekly).toEqual({
      code: 2,
      kind: "weekly",
      usedPercent: 100,
      remainingPercent: 0,
      resetAt: undefined,
    });

    expect(parseNotebookLMQuotaSummary([2, [[null, null, null, null, 1, [1700000000, 0], 10, 90]]])).toEqual({
      status: 2,
    });
    expect(parseNotebookLMQuotaSummary([3, []])).toEqual({ status: 3 });
    expect(parseNotebookLMQuotaSummary({})).toEqual({});
  });

  it("解析账号容量上限、层级与笔记本数量", () => {
    expect(parseNotebookLMAccountLimits([[null, [6, 500, 300, 500000, 2]]])).toEqual({
      notebookLimit: 500,
      sourceLimit: 300,
      tierCode: 2,
      tierName: "Pro",
    });
    expect(parseNotebookLMAccountLimits([[null, [6, 100, 50, 500000, 1]]])).toEqual({
      notebookLimit: 100,
      sourceLimit: 50,
      tierCode: 1,
      tierName: "Standard",
    });
    expect(parseNotebookLMAccountLimits([[null, [6, 200, 100, 500000, 4]]]).tierName).toBe("Plus");
    expect(parseNotebookLMAccountLimits([[null, [6, 500, 600, 500000, 6]]]).tierName).toBe("Ultra");
    expect(parseNotebookLMAccountLimits([[null, [6, 500, 300, 500000, 5]]]).tierName).toBe("Enterprise");
    expect(parseNotebookLMAccountLimits([["en"], null, null])).toEqual({});
    expect(parseNotebookLMAccountLimits(null)).toEqual({});

    expect(parseNotebookLMNotebookCount([[["nb1"], ["nb2"]]])).toBe(2);
    expect(parseNotebookLMNotebookCount([[]])).toBe(0);
    expect(parseNotebookLMNotebookCount(null)).toBeUndefined();
  });

  it("构建 NotebookLM 卡片：优先算力双窗口，周额度用尽时切到周重置，无算力时回退笔记本容量", () => {
    const now = new Date("2026-12-01T08:00:00.000Z");
    const fiveHourReset = new Date("2026-12-01T11:00:00.000Z");
    const weeklyReset = new Date("2026-12-05T08:00:00.000Z");

    const normalCard = buildNotebookLMCard(
      {
        tierName: "Pro",
        fiveHour: { code: 1, kind: "five-hour", usedPercent: 25, remainingPercent: 75, resetAt: fiveHourReset },
        weekly: { code: 2, kind: "weekly", usedPercent: 8, remainingPercent: 92, resetAt: weeklyReset },
      },
      { now },
    );
    expect(normalCard.status).toBe("ok");
    expect(normalCard.title).toBe("NotebookLM Pro");
    expect(normalCard.unofficial).toBe(true);
    expect(normalCard.period?.kind).toBe("rolling-quota");
    expect(normalCard.period?.end).toBe(fiveHourReset.toISOString());
    expect(normalCard.metrics.map((m) => [m.id, m.percent])).toEqual([
      ["rolling-quota", 25],
      ["weekly-quota", 8],
      ["reset", undefined],
    ]);

    const exhaustedWeekly = buildNotebookLMCard(
      {
        fiveHour: { code: 1, kind: "five-hour", usedPercent: 50, remainingPercent: 50, resetAt: fiveHourReset },
        weekly: { code: 2, kind: "weekly", usedPercent: 100, remainingPercent: 0, resetAt: weeklyReset },
      },
      { now },
    );
    expect(exhaustedWeekly.period?.kind).toBe("weekly-quota");
    expect(exhaustedWeekly.period?.end).toBe(weeklyReset.toISOString());

    const weeklyOnly = buildNotebookLMCard(
      {
        weekly: { code: 2, kind: "weekly", usedPercent: 40, remainingPercent: 60, resetAt: weeklyReset },
      },
      { now },
    );
    expect(weeklyOnly.period?.kind).toBe("weekly-quota");

    const fallbackCard = buildNotebookLMCard(
      {
        tierName: "Standard",
        notebookCount: 12,
        notebookLimit: 100,
      },
      { now },
    );
    expect(fallbackCard.status).toBe("ok");
    expect(fallbackCard.title).toBe("NotebookLM");
    expect(fallbackCard.metrics).toEqual([
      {
        id: "notebooks",
        label: "笔记本数",
        kind: "progress",
        percent: 12,
        note: "12 / 100",
      },
    ]);

    const emptyCard = buildNotebookLMCard({}, { now });
    expect(emptyCard.status).toBe("unavailable");
    expect(emptyCard.message).toBe(NOTEBOOKLM_GUIDANCE);
    expect(emptyCard.unofficial).toBe(true);

    expect(hasNotebookLMUsage({})).toBe(false);
    expect(hasNotebookLMUsage({ notebookCount: 3, notebookLimit: 100 })).toBe(true);
    expect(formatNotebookLMTitle("NotebookLM Plus")).toBe("NotebookLM Plus");
    expect(formatNotebookLMTitle(undefined)).toBe("NotebookLM");
    expect(buildNotebookLMMetrics({})).toEqual([]);
  });
});
