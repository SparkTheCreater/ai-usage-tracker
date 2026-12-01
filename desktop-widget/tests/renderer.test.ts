import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";
import { installDocument } from "./dom-mock.js";
import type { WidgetState } from "../src/preload.js";

const now = new Date("2026-12-01T08:00:00.000Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

function state(partial: Partial<WidgetState> = {}): WidgetState {
  return {
    snapshot: generateDemoSnapshot(now),
    config: { opacity: 0.8, alwaysOnTop: true, pinToDesktop: false },
    serverUrl: "http://127.0.0.1:47891",
    ...partial,
  };
}

describe("桌面小组件渲染", () => {
  it("加载状态后渲染四行，并同步透明度与置顶按钮", async () => {
    const nodes = installDocument(["cards", "updated", "sync", "opacity", "pin-top", "pin-desktop", "hide"]);
    const setOpacity = vi.fn(async (value: number) => value);
    const toggleAlwaysOnTop = vi.fn(async () => true);
    const togglePinToDesktop = vi.fn(async () => true);
    const hide = vi.fn(async () => undefined);
    const onSnapshot = vi.fn();
    vi.stubGlobal("window", {
      widget: {
        getState: vi.fn(async () => state()),
        setOpacity,
        toggleAlwaysOnTop,
        togglePinToDesktop,
        hide,
        onSnapshot,
      },
    });

    await import("../src/renderer/renderer.js");
    await vi.waitFor(() => {
      expect(nodes.cards.innerHTML).toContain("DeepSeek");
    });
    expect(nodes.updated.textContent).toContain("12/1");
    expect(nodes.sync.classList.contains("ok")).toBe(true);
    expect(nodes.opacity.value).toBe("80");
    expect(nodes["pin-top"].classList.contains("active")).toBe(true);
    expect(nodes["pin-desktop"].classList.contains("active")).toBe(false);

    nodes.opacity.value = "40";
    nodes.opacity.dispatch("input");
    expect(setOpacity).toHaveBeenCalledWith(0.4);
    nodes["pin-top"].dispatch("click");
    expect(toggleAlwaysOnTop).toHaveBeenCalled();
    nodes["pin-desktop"].dispatch("click");
    expect(togglePinToDesktop).toHaveBeenCalled();
    nodes.hide.dispatch("click");
    expect(hide).toHaveBeenCalled();
  });

  it("读取状态失败时只渲染空骨架，不编造数字", async () => {
    const nodes = installDocument(["cards", "updated", "sync", "opacity", "pin-top", "pin-desktop", "hide"]);
    vi.stubGlobal("window", {
      widget: {
        getState: vi.fn(async () => {
          throw new Error("unavailable");
        }),
        setOpacity: vi.fn(),
        toggleAlwaysOnTop: vi.fn(),
        togglePinToDesktop: vi.fn(),
        hide: vi.fn(),
        onSnapshot: vi.fn(),
      },
    });
    await import("../src/renderer/renderer.js");
    await vi.waitFor(() => {
      expect(nodes.cards.innerHTML).toContain("row");
    });
    expect(nodes.updated.textContent).toBe("");
    expect(nodes.sync.classList.contains("ok")).toBe(false);
    expect(nodes.sync.attributes["aria-label"]).toBe("未同步");
  });
});
