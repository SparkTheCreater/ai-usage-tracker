import { describe, expect, it } from "vitest";
import {
  MOONSHOT_GUIDE_MESSAGE,
  MOONSHOT_OPTIONAL_MESSAGE,
  adjustMoonshotCardWithoutKey,
  makeCard,
  parseKimiMembership,
  resolveKimiMembershipEnabled,
} from "../src/index.js";

describe("Kimi 免 Key 与默认会员检测", () => {
  it("未迁移的旧设置默认开启网页会员检测", () => {
    expect(resolveKimiMembershipEnabled({ kimiMembershipEnabled: false })).toEqual({
      enabled: true,
      shouldPersistMigration: true,
    });
    expect(
      resolveKimiMembershipEnabled({
        kimiMembershipEnabled: false,
        kimiMembershipMigrated: true,
      }),
    ).toEqual({ enabled: false, shouldPersistMigration: false });
    expect(resolveKimiMembershipEnabled({})).toEqual({
      enabled: true,
      shouldPersistMigration: true,
    });
  });

  it("开放平台未配置且会员已取到数据时，只给出温和的可选提示", () => {
    const moonshot = makeCard("moonshot", {
      status: "not-configured",
      message: MOONSHOT_GUIDE_MESSAGE,
    });
    const membership = makeCard("kimi-membership", { status: "ok", unofficial: true });
    const adjusted = adjustMoonshotCardWithoutKey(moonshot, membership);
    expect(adjusted.status).toBe("not-configured");
    expect(adjusted.message).toBe(MOONSHOT_OPTIONAL_MESSAGE);
  });

  it("两者都没有时给出清晰引导，而不是把开放平台当成接口错误", () => {
    const moonshot = makeCard("moonshot", { status: "not-configured" });
    const membership = makeCard("kimi-membership", { status: "unavailable" });
    expect(adjustMoonshotCardWithoutKey(moonshot, membership).message).toBe(MOONSHOT_GUIDE_MESSAGE);
  });

  it("网页会员解析包含重置时间", () => {
    const stats = parseKimiMembership({
      subscription_balance: { amount_used_ratio: 0.4 },
      reset_time: "2026-12-15T00:00:00+08:00",
    });
    expect(stats.amountUsedPercent).toBeCloseTo(40);
    expect(stats.resetTime?.toISOString()).toBe("2026-12-14T16:00:00.000Z");
  });
});
