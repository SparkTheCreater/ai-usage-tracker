import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";
import { installDocument } from "./dom-mock.js";

const now = new Date("2026-12-01T08:00:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("弹窗展示", () => {
  it("有快照时渲染四家卡片，并根据同步状态点亮指示", async () => {
    const nodes = installDocument(["cards", "updated", "sync", "refresh", "settings"]);
    const snapshot = generateDemoSnapshot(now);
    const sendMessage = vi.fn(async (message: { type: string }) => {
      if (message.type === "GET_SNAPSHOT") {
        return { snapshot, lastSyncOk: true, lastSyncAt: snapshot.generatedAt };
      }
      return {};
    });
    const openOptionsPage = vi.fn();
    vi.stubGlobal("chrome", { runtime: { sendMessage, openOptionsPage } });

    await import("../src/popup/popup.js");
    await vi.waitFor(() => {
      expect(nodes.cards.innerHTML).toContain("DeepSeek");
    });
    expect(nodes.cards.innerHTML).toContain("Kimi");
    expect(nodes.cards.innerHTML).toContain("Cursor");
    expect(nodes.cards.innerHTML).toContain("Grok Bot");
    expect(nodes.updated.textContent).toContain("12/1");
    expect(nodes.sync.classList.contains("ok")).toBe(true);
    expect(nodes.sync.attributes["aria-label"]).toBe("已同步");

    nodes.settings.dispatch("click");
    expect(openOptionsPage).toHaveBeenCalledTimes(1);
  });

  it("没有快照时会自动刷新；刷新失败不编造数字，只保留空骨架", async () => {
    const nodes = installDocument(["cards", "updated", "sync", "refresh", "settings"]);
    const sendMessage = vi.fn(async (message: { type: string }) => {
      if (message.type === "GET_SNAPSHOT") {
        return {};
      }
      throw new Error("refresh failed");
    });
    vi.stubGlobal("chrome", { runtime: { sendMessage, openOptionsPage: vi.fn() } });

    await import("../src/popup/popup.js");
    await vi.waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ type: "REFRESH" });
    });
    nodes.refresh.dispatch("click");
    await vi.waitFor(() => {
      expect(nodes.refresh.disabled).toBe(false);
    });
    expect(nodes.cards.innerHTML).toContain("row");
    expect(nodes.updated.textContent).toBe("");
    expect(nodes.sync.classList.contains("ok")).toBe(false);
  });
});
