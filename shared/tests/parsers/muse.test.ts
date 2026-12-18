import { describe, expect, it } from "vitest";
import {
  buildMuseCard,
  DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID,
  extractMuseChunkUrls,
  extractMuseSubscriptionActionId,
  parseMuseSubscriptionResponse,
} from "../../src/parsers/muse.js";

describe("Muse 响应解析与卡片构建", () => {
  it("解析多行 React Flight 正常响应（含周限额与额外额度）并转换北京时间", () => {
    const body = [
      '0:{"a":"$@1","f":"","b":"test-build"}',
      '1:{"success":true,"subscription":{"tier":{"name":"Muse 免费版"},"usageRowLabel":"免费版","usage":{"state":"METERED","percentUsed":2,"resetsAt":1798119671,"quotaStatus":"SUFFICIENT"},"statusSubtitle":"周限额重置时间：12月24日","topupBalance":40000000,"topupTotal":40000000,"topupRowLabel":"额外的使用额度","topupRowValueLabel":"已使用 0%（剩余 10 亿个词元）"}}',
    ].join("\n");

    const parsed = parseMuseSubscriptionResponse(body);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;

    expect(parsed.usage.tierName).toBe("Muse 免费版");
    expect(parsed.usage.percentUsed).toBe(2);
    expect(parsed.usage.topupPercentUsed).toBe(0);
    expect(parsed.usage.topupRowValueLabel).toBe("已使用 0%（剩余 10 亿个词元）");
    expect(parsed.usage.resetsAt?.toISOString()).toBe("2026-12-24T13:41:11.000Z");

    const now = new Date("2026-12-18T02:00:00.000Z");
    const card = buildMuseCard(parsed.usage, { now });
    expect(card.id).toBe("muse");
    expect(card.title).toBe("Muse 免费版");
    expect(card.status).toBe("ok");
    expect(card.unofficial).toBe(true);
    expect(card.period?.kind).toBe("weekly-quota");
    expect(card.period?.timeZone).toBe("Asia/Shanghai");
    expect(card.period?.end).toBe("2026-12-24T13:41:11.000Z");
    expect(card.period?.label).toBe("重置 2026年12月24日 21:41");

    const weekly = card.metrics.find((m) => m.id === "weekly-quota");
    expect(weekly).toEqual(expect.objectContaining({ kind: "progress", percent: 2 }));

    const topup = card.metrics.find((m) => m.id === "topup-quota");
    expect(topup).toEqual(
      expect.objectContaining({
        kind: "progress",
        percent: 0,
        text: "已使用 0%（剩余 10 亿个词元）",
      }),
    );

    const reset = card.metrics.find((m) => m.id === "reset");
    expect(reset?.text).toBe("2026年12月24日 21:41");
  });

  it("支持不含额外额度、0% 与 100% 边界情况", () => {
    const zeroBody = JSON.stringify({
      success: true,
      subscription: {
        tier: { name: "Muse Pro" },
        usage: { state: "METERED", percentUsed: 0, resetsAt: 1798119671 },
      },
    });
    const zeroParsed = parseMuseSubscriptionResponse(zeroBody);
    expect(zeroParsed.kind).toBe("ok");
    if (zeroParsed.kind === "ok") {
      expect(zeroParsed.usage.percentUsed).toBe(0);
      expect(zeroParsed.usage.topupPercentUsed).toBeUndefined();
      const card = buildMuseCard(zeroParsed.usage);
      expect(card.metrics.find((m) => m.id === "weekly-quota")?.percent).toBe(0);
      expect(card.metrics.find((m) => m.id === "topup-quota")).toBeUndefined();
    }

    const fullBody = [
      '0:{"a":"$@1"}',
      '1:{"success":true,"subscription":{"usage":{"percentUsed":100,"resetsAt":1798119671},"topupBalance":10000000,"topupTotal":40000000,"topupRowLabel":"额外的使用额度","topupRowValueLabel":"已使用 75%（剩余 2.5 亿个词元）"}}',
    ].join("\n");
    const fullParsed = parseMuseSubscriptionResponse(fullBody);
    expect(fullParsed.kind).toBe("ok");
    if (fullParsed.kind === "ok") {
      expect(fullParsed.usage.percentUsed).toBe(100);
      expect(fullParsed.usage.topupPercentUsed).toBe(75);
      const card = buildMuseCard(fullParsed.usage);
      expect(card.title).toBe("Muse");
      expect(card.metrics.find((m) => m.id === "weekly-quota")?.percent).toBe(100);
      expect(card.metrics.find((m) => m.id === "topup-quota")?.percent).toBe(75);
    }
  });

  it("处理未登录、地区受限、错误帧与非法响应", () => {
    expect(parseMuseSubscriptionResponse("")).toEqual({ kind: "invalid", reason: "empty_response" });
    expect(parseMuseSubscriptionResponse("<!DOCTYPE html><html><body>Sign in</body></html>").kind).toBe(
      "unauthenticated",
    );
    expect(
      parseMuseSubscriptionResponse("<!DOCTYPE html><html><body>Not available in your region</body></html>").kind,
    ).toBe("unavailable");
    expect(
      parseMuseSubscriptionResponse('1:{"success":false,"error":"Unauthorized"}').kind,
    ).toBe("unauthenticated");
    expect(
      parseMuseSubscriptionResponse('1:{"success":true,"subscription":null}').kind,
    ).toBe("unauthenticated");
    expect(
      parseMuseSubscriptionResponse('0:{"a":"$@1"}\n1:E{"digest":"123","message":"Server Action not found"}').kind,
    ).toBe("invalid");
    expect(
      parseMuseSubscriptionResponse('1:{"success":true,"subscription":{"tier":{"name":"Muse"}}}').kind,
    ).toBe("unavailable");
  });

  it("从 HTML 提取 chunk URL 并从脚本中动态发现 fetchSubscriptionAction ID", () => {
    const html = `
      <script src="/_next/static/chunks/webpack-abc.js"></script>
      <script src="/_next/static/chunks/app/layout-123.js"></script>
      <script src="https://muse.ai/_next/static/chunks/app/page-456.js"></script>
      <script src="/_next/static/chunks/app/layout-123.js"></script>
    `;
    const urls = extractMuseChunkUrls(html);
    expect(urls).toEqual([
      "https://muse.ai/_next/static/chunks/app/layout-123.js",
      "https://muse.ai/_next/static/chunks/app/page-456.js",
      "https://muse.ai/_next/static/chunks/webpack-abc.js",
    ]);

    const newId = "99aabbccddeeff00112233445566778899aabbcc";
    const chunk = `const fn=(0,r.createServerReference)("${newId}",r.callServer,void 0,r.findSourceMapURL,"fetchSubscriptionAction");`;
    expect(extractMuseSubscriptionActionId(chunk)).toBe(newId);
    expect(extractMuseSubscriptionActionId("console.log('unrelated')")).toBeNull();
    expect(DEFAULT_MUSE_SUBSCRIPTION_ACTION_ID).toMatch(/^[0-9a-f]{40,42}$/);
  });
});
