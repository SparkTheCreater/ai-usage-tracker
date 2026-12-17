import { describe, expect, it } from "vitest";
import {
  buildGeminiWebCard,
  buildGeminiWebMetrics,
  formatGeminiPlanName,
  GEMINI_WEB_FIVE_HOUR_LABEL,
  GEMINI_WEB_WEEKLY_LABEL,
  geminiWebAccountPrefixes,
  geminiWebUsageQueryUrl,
  hasGeminiWebUsage,
  normalizeGeminiAccountIndex,
  parseGeminiWebUsageResponse,
  stripGoogleXssiPrefix,
} from "../../src/index.js";

const now = new Date("2026-12-09T08:00:00.000Z");

describe("Gemini Web 响应解析", () => {
  it("规范化账号序号并构造查询 URL", () => {
    expect(normalizeGeminiAccountIndex("")).toBe("");
    expect(normalizeGeminiAccountIndex("  3 ")).toBe("3");
    expect(normalizeGeminiAccountIndex(0)).toBe("0");
    expect(normalizeGeminiAccountIndex("12")).toBe("");
    expect(normalizeGeminiAccountIndex("abc")).toBe("");
    expect(normalizeGeminiAccountIndex(null)).toBe("");

    expect(geminiWebAccountPrefixes()).toEqual(["", "/u/1", "/u/2", "/u/3"]);
    expect(geminiWebAccountPrefixes("6")).toEqual(["/u/6"]);
    expect(geminiWebAccountPrefixes("bad")).toEqual(["", "/u/1", "/u/2", "/u/3"]);

    const url = geminiWebUsageQueryUrl("/u/2");
    expect(url).toContain(
      "https://gemini.google.com/u/2/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery",
    );
    expect(url).toContain("query_signature=");
    expect(url).toContain("variables=");
  });

  it("剥离 Google XSSI 前缀并解析旧版 viewer.rpcs.getUsageInfo 响应", () => {
    const raw = `)]}'
    [{"data":{"viewer":{"rpcs":{"getUsageInfo":{"subscriptionTier":"TIER1","pools":[
      {"poolType":"GXU_FIVE_HOURLY","percentageUsed":0.24,"gxu":{"windowRefreshesAt":"2026-12-09T10:00:00.000000Z"}},
      {"poolType":"GXU_WEEKLY","percentageUsed":0.01786011,"gxu":{"windowRefreshesAt":"2026-12-12T10:00:00.000000Z"}}
    ]}}}},"errors":[{"message":"Unrelated upsell unavailable"}]}]`;

    expect(stripGoogleXssiPrefix(")]}'\n[]")).toBe("[]");
    const parsed = parseGeminiWebUsageResponse(raw);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") {
      throw new Error("expected ok");
    }
    expect(parsed.usage.subscriptionTier).toBe("TIER1");
    expect(parsed.usage.fiveHour?.usedPercent).toBeCloseTo(24);
    expect(parsed.usage.fiveHour?.resetsAt?.toISOString()).toBe("2026-12-09T10:00:00.000Z");
    expect(parsed.usage.weekly?.usedPercent).toBeCloseTo(1.786011);
    expect(parsed.usage.weekly?.resetsAt?.toISOString()).toBe("2026-12-12T10:00:00.000Z");
    expect(hasGeminiWebUsage(parsed.usage)).toBe(true);
  });

  it("解析新版 if_can_see_usage_limits 嵌套结构，忽略 if_extra_usage_enabled", () => {
    const raw = `)]}'
    [{"data":{"viewer":{
      "status":{"featureGates":{"canSeeUsageLimits":true}},
      "if_can_see_usage_limits":{
        "rpcs":{"getUsageInfo":{"subscriptionTier":"TIER2","pools":[
          {"poolType":"GXU_WEEKLY","percentageUsed":0.0342,"remainingCredits":"9001","gxu":{"windowRefreshesAt":"2026-12-12T10:00:00.000000Z"}},
          {"poolType":"GXU_FIVE_HOURLY","percentageUsed":0,"remainingCredits":"42","gxu":{"windowRefreshesAt":"invalid-time"}}
        ]}},
        "if_extra_usage_enabled":{"rpcs":{"getUsageInfo":{"pools":[
          {"poolType":"GXU_WEEKLY","remainingCredits":"9001"}
        ]}}}
      }}},"path":[]}]`;

    const parsed = parseGeminiWebUsageResponse(raw);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") {
      throw new Error("expected ok");
    }
    expect(parsed.usage.subscriptionTier).toBe("TIER2");
    expect(parsed.usage.fiveHour?.usedPercent).toBe(0);
    expect(parsed.usage.fiveHour?.resetsAt).toBeUndefined();
    expect(parsed.usage.fiveHour?.remainingCredits).toBe("42");
    expect(parsed.usage.weekly?.usedPercent).toBeCloseTo(3.42);
    expect(parsed.usage.weekly?.remainingCredits).toBe("9001");
  });

  it("支持 @defer 分片响应，以及大于 1 的比例封顶到 100%", () => {
    const deferred = [
      { data: { viewer: { status: { featureGates: { canSeeUsageLimits: true } } } }, path: [] },
      {
        data: {
          viewer: {
            if_can_see_usage_limits: {
              rpcs: {
                getUsageInfo: {
                  subscriptionTier: "TIER1",
                  pools: [
                    {
                      poolType: "GXU_FIVE_HOURLY",
                      percentageUsed: 1.15,
                      gxu: { windowRefreshesAt: "2026-12-09T10:00:00.000Z" },
                    },
                  ],
                },
              },
            },
          },
        },
        path: ["viewer"],
      },
    ];
    const parsed = parseGeminiWebUsageResponse(deferred);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") {
      throw new Error("expected ok");
    }
    expect(parsed.usage.fiveHour?.usedPercent).toBe(100);
    expect(parsed.usage.weekly).toBeUndefined();
  });

  it("正确区分无权限（gRPC 7/16）、未登录与结构变更", () => {
    expect(parseGeminiWebUsageResponse([{ data: { viewer: null } }])).toEqual({
      kind: "unauthenticated",
    });

    // 嵌套 getUsageInfo 为 null + gRPC 7
    expect(
      parseGeminiWebUsageResponse([
        {
          data: { viewer: { if_can_see_usage_limits: { rpcs: { getUsageInfo: null } } } },
          errors: [
            {
              path: ["viewer", "if_can_see_usage_limits", "rpcs", "getUsageInfo"],
              extensions: { status: { code: 7 } },
            },
          ],
        },
      ]),
    ).toEqual({ kind: "permission-denied" });

    // 旧版 getUsageInfo 为 null + gRPC 16
    expect(
      parseGeminiWebUsageResponse([
        {
          data: { viewer: { rpcs: { getUsageInfo: null } } },
          errors: [
            {
              path: ["viewer", "rpcs", "getUsageInfo"],
              extensions: { status: { code: 16 } },
            },
          ],
        },
      ]),
    ).toEqual({ kind: "permission-denied" });

    // @defer 分片中 if_can_see_usage_limits 为 null + gRPC 7
    expect(
      parseGeminiWebUsageResponse([
        { data: { viewer: { status: { featureGates: { canSeeUsageLimits: true } } } }, path: [] },
        {
          data: { viewer: { if_can_see_usage_limits: null } },
          errors: [
            {
              path: ["viewer", "if_can_see_usage_limits", "rpcs", "getUsageInfo"],
              extensions: { status: { code: 7 } },
            },
          ],
        },
      ]),
    ).toEqual({ kind: "permission-denied" });

    // 非 7/16 错误码应判定为 invalid
    expect(
      parseGeminiWebUsageResponse([
        {
          data: { viewer: { if_can_see_usage_limits: null } },
          errors: [
            {
              path: ["viewer", "if_can_see_usage_limits", "rpcs", "getUsageInfo"],
              extensions: { status: { code: 13 } },
            },
          ],
        },
      ]),
    ).toEqual({ kind: "invalid" });

    // 路径不匹配的 7/16 错误应判定为 invalid
    expect(
      parseGeminiWebUsageResponse([
        {
          data: { viewer: { if_can_see_usage_limits: { rpcs: { getUsageInfo: null } } } },
          errors: [
            {
              path: ["viewer", "rpcs", "getUsageInfo"],
              extensions: { status: { code: 7 } },
            },
          ],
        },
      ]),
    ).toEqual({ kind: "invalid" });
  });

  it("空窗口、无效结构与非法 JSON 分别返回 no-windows 或 invalid", () => {
    expect(parseGeminiWebUsageResponse("")).toEqual({ kind: "invalid" });
    expect(parseGeminiWebUsageResponse("{not-json")).toEqual({ kind: "invalid" });
    expect(parseGeminiWebUsageResponse({ data: { viewer: {} } })).toEqual({ kind: "invalid" });
    expect(parseGeminiWebUsageResponse([{ data: null }])).toEqual({ kind: "invalid" });
    expect(
      parseGeminiWebUsageResponse([{ data: { viewer: { if_can_see_usage_limits: {} } } }]),
    ).toEqual({ kind: "invalid" });
    expect(
      parseGeminiWebUsageResponse([
        {
          data: {
            viewer: {
              if_extra_usage_enabled: {
                rpcs: { getUsageInfo: { pools: [{ poolType: "GXU_WEEKLY", remainingCredits: "9" }] } },
              },
            },
          },
        },
      ]),
    ).toEqual({ kind: "invalid" });
    expect(
      parseGeminiWebUsageResponse([{ data: { viewer: { rpcs: { getUsageInfo: { pools: "bad" } } } } }]),
    ).toEqual({ kind: "invalid" });

    const noWindows = parseGeminiWebUsageResponse([
      {
        data: {
          viewer: {
            rpcs: {
              getUsageInfo: {
                subscriptionTier: "TIER1",
                pools: [{ poolType: "GXU_FIVE_HOURLY", percentageUsed: -1 }],
              },
            },
          },
        },
      },
    ]);
    expect(noWindows).toEqual({
      kind: "no-windows",
      usage: { fiveHour: undefined, weekly: undefined, subscriptionTier: "TIER1" },
    });
  });

  it("格式化订阅等级并构造卡片指标与重置周期", () => {
    expect(formatGeminiPlanName(undefined)).toBe("Gemini Web");
    expect(formatGeminiPlanName("TIER1")).toBe("Gemini Pro");
    expect(formatGeminiPlanName("tier2")).toBe("Gemini Ultra");
    expect(formatGeminiPlanName("FREE")).toBe("Gemini Web");

    const fiveHourReset = new Date("2026-12-09T10:00:00.000Z");
    const weeklyReset = new Date("2026-12-12T10:00:00.000Z");

    const bothCard = buildGeminiWebCard(
      {
        subscriptionTier: "TIER1",
        fiveHour: { usedPercent: 24, resetsAt: fiveHourReset },
        weekly: { usedPercent: 12, resetsAt: weeklyReset },
      },
      { now, diagnostics: [{ path: "gemini.u_0.status", value: 200 }] },
    );
    expect(bothCard.id).toBe("gemini-web");
    expect(bothCard.title).toBe("Gemini Pro");
    expect(bothCard.status).toBe("ok");
    expect(bothCard.unofficial).toBe(true);
    expect(bothCard.period?.kind).toBe("quota-window");
    expect(bothCard.period?.start).toBe("2026-12-09T05:00:00.000Z");
    expect(bothCard.period?.end).toBe("2026-12-09T10:00:00.000Z");
    expect(bothCard.metrics.map((m) => [m.id, m.label, m.percent])).toEqual([
      ["five-hour-quota", GEMINI_WEB_FIVE_HOUR_LABEL, 24],
      ["weekly-quota", GEMINI_WEB_WEEKLY_LABEL, 12],
      ["reset", "下次重置", undefined],
    ]);

    const weeklyOnlyCard = buildGeminiWebCard(
      {
        weekly: { usedPercent: 5, resetsAt: weeklyReset },
      },
      { now },
    );
    expect(weeklyOnlyCard.title).toBe("Gemini Web");
    expect(weeklyOnlyCard.period?.kind).toBe("weekly-quota");
    expect(weeklyOnlyCard.period?.start).toBe("2026-12-05T10:00:00.000Z");
    expect(weeklyOnlyCard.period?.end).toBe("2026-12-12T10:00:00.000Z");

    const noResetCard = buildGeminiWebCard({ fiveHour: { usedPercent: 10 } }, { now });
    expect(noResetCard.period).toBeUndefined();
    expect(buildGeminiWebMetrics({ fiveHour: { usedPercent: 10 } })).toEqual([
      {
        id: "five-hour-quota",
        label: GEMINI_WEB_FIVE_HOUR_LABEL,
        kind: "progress",
        percent: 10,
        note: undefined,
      },
    ]);

    const emptyCard = buildGeminiWebCard({}, { now, message: "empty" });
    expect(emptyCard.status).toBe("unavailable");
    expect(emptyCard.message).toBe("empty");
  });
});
