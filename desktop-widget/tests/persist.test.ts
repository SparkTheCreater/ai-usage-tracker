import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";
import { clampOpacity, createWidgetStore, normalizeConfig } from "../src/persist.js";

describe("本地持久化", () => {
  it("首次加载会生成并写入同步 Token", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-usage-"));
    const store = createWidgetStore(dir);
    const config = await store.loadConfig();
    expect(config.syncToken).toMatch(/^[a-f0-9]{64}$/);
    expect(config.alwaysOnTop).toBe(true);
    const saved = JSON.parse(await readFile(store.configPath, "utf8"));
    expect(saved.syncToken).toBe(config.syncToken);
  });

  it("可以保存并再次读出用量快照", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-usage-"));
    const store = createWidgetStore(dir);
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    await store.saveSnapshot(snapshot);
    const loaded = await store.loadSnapshot();
    expect(loaded?.generatedAt).toBe(snapshot.generatedAt);
    expect(loaded?.cards).toHaveLength(4);
  });

  it("拒绝把非法快照写入本地缓存", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-usage-"));
    const store = createWidgetStore(dir);
    await expect(
      store.saveSnapshot({ hello: true } as never),
    ).rejects.toThrow(/校验失败/);
    expect(await store.loadSnapshot()).toBeNull();
  });

  it("损坏或无法解析的缓存快照应回退为空，而不抛出", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-usage-"));
    const store = createWidgetStore(dir);
    await writeFile(store.snapshotPath, "{not-json", "utf8");
    await expect(store.loadSnapshot()).resolves.toBeNull();
  });

  it("规范化透明度与窗口模式", () => {
    expect(clampOpacity(0.2)).toBe(0.4);
    expect(clampOpacity(1.4)).toBe(1);
    const config = normalizeConfig({ opacity: 0.8, pinToDesktop: true, alwaysOnTop: true }, "abc");
    expect(config.opacity).toBe(0.8);
    expect(config.pinToDesktop).toBe(true);
    expect(config.syncToken).toBe("abc");
  });
});
