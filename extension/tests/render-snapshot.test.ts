import { describe, expect, it } from "vitest";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";
import { renderPopupSnapshot } from "../src/popup/render-snapshot.js";
import { createFakeElement } from "./dom-mock.js";

const now = new Date("2026-12-01T08:00:00.000Z");

function elements() {
  return {
    cardsEl: createFakeElement("cards"),
    updatedEl: createFakeElement("updated"),
    syncEl: createFakeElement("sync"),
  };
}

describe("弹窗快照渲染", () => {
  it("有快照且已同步时渲染七家并点亮指示", () => {
    const els = elements();
    const snapshot = generateDemoSnapshot(now);
    renderPopupSnapshot(els, { snapshot, lastSyncOk: true });
    expect(els.cardsEl.innerHTML).toContain("¥47.32");
    expect(els.cardsEl.innerHTML).toContain("71%");
    expect(els.cardsEl.innerHTML).toContain("Gemini Pro");
    expect(els.cardsEl.innerHTML).toContain("5小时");
    expect(els.updatedEl.textContent).toContain("12/1");
    expect(els.syncEl.classList.contains("ok")).toBe(true);
    expect(els.syncEl.title).toBe("已同步");
    expect(els.syncEl.getAttribute("aria-label")).toBe("已同步");
  });

  it("没有快照或未同步时渲染空骨架，不编造数字", () => {
    const els = elements();
    renderPopupSnapshot(els, { lastSyncOk: false });
    expect(els.cardsEl.innerHTML).toContain("row");
    expect(els.updatedEl.textContent).toBe("");
    expect(els.syncEl.classList.contains("ok")).toBe(false);
    expect(els.syncEl.title).toBe("未同步");
    expect(els.syncEl.getAttribute("aria-label")).toBe("未同步");
  });

  it("按配置的 enabledProviders 过滤弹窗展示的工具类型", () => {
    const els = elements();
    const snapshot = generateDemoSnapshot(now);
    renderPopupSnapshot(els, {
      snapshot,
      lastSyncOk: true,
      enabledProviders: ["deepseek", "cursor"],
    });
    expect(els.cardsEl.innerHTML).toContain("DeepSeek");
    expect(els.cardsEl.innerHTML).toContain("Cursor");
    expect(els.cardsEl.innerHTML).not.toContain("Kimi");
    expect(els.cardsEl.innerHTML).not.toContain("Grok Bot");
    expect(els.cardsEl.innerHTML.match(/class="row"/g)?.length).toBe(2);

    const elsFromSnapshot = elements();
    renderPopupSnapshot(elsFromSnapshot, {
      snapshot: generateDemoSnapshot(now, ["grok-bot"]),
      lastSyncOk: true,
    });
    expect(elsFromSnapshot.cardsEl.innerHTML).toContain("Grok Bot");
    expect(elsFromSnapshot.cardsEl.innerHTML).not.toContain("DeepSeek");
    expect(elsFromSnapshot.cardsEl.innerHTML.match(/class="row"/g)?.length).toBe(1);

    const elsAdded = elements();
    renderPopupSnapshot(elsAdded, {
      snapshot,
      lastSyncOk: true,
      enabledProviders: ["notebooklm", "antigravity"],
    });
    expect(elsAdded.cardsEl.innerHTML).toContain("Antigravity");
    expect(elsAdded.cardsEl.innerHTML).toContain("NotebookLM");
    expect(elsAdded.cardsEl.innerHTML).not.toContain("DeepSeek");
    expect(elsAdded.cardsEl.innerHTML.match(/class="row"/g)?.length).toBe(2);
  });
});
