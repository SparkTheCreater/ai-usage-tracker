import { describe, expect, it } from "vitest";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";
import { renderWidgetState } from "../src/renderer/render-state.js";
import { createFakeElement } from "./dom-mock.js";

const now = new Date("2026-12-01T08:00:00.000Z");

function elements() {
  return {
    cardsEl: createFakeElement("cards"),
    updatedEl: createFakeElement("updated"),
    syncEl: createFakeElement("sync"),
    opacityEl: createFakeElement("opacity"),
    pinTopBtn: createFakeElement("pin-top"),
    pinDesktopBtn: createFakeElement("pin-desktop"),
  };
}

describe("小组件状态渲染", () => {
  it("有快照时渲染七行，并同步透明度与置顶按钮", () => {
    const els = elements();
    renderWidgetState(els, {
      snapshot: generateDemoSnapshot(now),
      config: { opacity: 0.8, alwaysOnTop: true, pinToDesktop: false },
      serverUrl: "http://127.0.0.1:47891",
    });
    expect(els.cardsEl.innerHTML).toContain("¥47.32");
    expect(els.cardsEl.innerHTML).toContain("71%");
    expect(els.cardsEl.innerHTML).toContain("Gemini Pro");
    expect(els.cardsEl.innerHTML).toContain("5小时");
    expect(els.cardsEl.innerHTML).toContain("NotebookLM");
    expect(els.cardsEl.innerHTML).toContain("28%");
    expect(els.updatedEl.textContent).toContain("12/1");
    expect(els.syncEl.classList.contains("ok")).toBe(true);
    expect(els.opacityEl.value).toBe("80");
    expect(els.pinTopBtn.classList.contains("active")).toBe(true);
    expect(els.pinDesktopBtn.classList.contains("active")).toBe(false);
  });

  it("没有快照时只渲染空骨架，并把按钮恢复为未置顶", () => {
    const els = elements();
    renderWidgetState(els, {
      snapshot: null,
      config: { opacity: 0.4, alwaysOnTop: false, pinToDesktop: true },
      serverUrl: "",
    });
    expect(els.cardsEl.innerHTML).toContain("row");
    expect(els.updatedEl.textContent).toBe("");
    expect(els.syncEl.classList.contains("ok")).toBe(false);
    expect(els.syncEl.title).toBe("未同步");
    expect(els.opacityEl.value).toBe("40");
    expect(els.pinTopBtn.classList.contains("active")).toBe(false);
    expect(els.pinDesktopBtn.classList.contains("active")).toBe(true);
  });

  it("遵循快照与小组件配置的 enabledProviders 过滤渲染行", () => {
    const elsFromSnapshot = elements();
    renderWidgetState(elsFromSnapshot, {
      snapshot: generateDemoSnapshot(now, ["deepseek", "cursor"]),
      config: { opacity: 0.9, alwaysOnTop: true, pinToDesktop: false },
      serverUrl: "http://127.0.0.1:47891",
    });
    expect(elsFromSnapshot.cardsEl.innerHTML).toContain("DeepSeek");
    expect(elsFromSnapshot.cardsEl.innerHTML).toContain("Cursor");
    expect(elsFromSnapshot.cardsEl.innerHTML).not.toContain("Kimi");
    expect(elsFromSnapshot.cardsEl.innerHTML).not.toContain("Grok Bot");
    expect(elsFromSnapshot.cardsEl.innerHTML.match(/class="row"/g)?.length).toBe(2);

    const elsLocalFilter = elements();
    renderWidgetState(elsLocalFilter, {
      snapshot: generateDemoSnapshot(now, ["deepseek", "cursor"]),
      config: {
        opacity: 0.9,
        alwaysOnTop: true,
        pinToDesktop: false,
        enabledProviders: ["cursor"],
      },
      serverUrl: "http://127.0.0.1:47891",
    });
    expect(elsLocalFilter.cardsEl.innerHTML).toContain("Cursor");
    expect(elsLocalFilter.cardsEl.innerHTML).not.toContain("DeepSeek");
    expect(elsLocalFilter.cardsEl.innerHTML.match(/class="row"/g)?.length).toBe(1);
  });
});
