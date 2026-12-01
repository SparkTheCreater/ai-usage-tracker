import { describe, expect, it } from "vitest";
import { MOONSHOT_NOT_CONFIGURED_MESSAGE } from "../src/index.js";

describe("Kimi / Moonshot 开放平台引导文案", () => {
  it("未配置时引导登录开放平台控制台，不再提及网页会员", () => {
    expect(MOONSHOT_NOT_CONFIGURED_MESSAGE).toContain("platform.kimi.com");
    expect(MOONSHOT_NOT_CONFIGURED_MESSAGE).toContain("platform.moonshot.cn");
    expect(MOONSHOT_NOT_CONFIGURED_MESSAGE).not.toContain("网页会员");
    expect(MOONSHOT_NOT_CONFIGURED_MESSAGE).not.toContain("登录 kimi.com");
  });
});
