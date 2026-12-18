import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";
import {
  clampOpacity,
  createWidgetStore,
  migrateLegacyUserData,
  normalizeConfig,
  WIDGET_CONFIG_FILE,
  WIDGET_SNAPSHOT_FILE,
} from "../src/persist.js";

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
    expect(loaded?.cards).toHaveLength(8);
    expect(loaded?.cards.map((card) => card.id)).toEqual(
      expect.arrayContaining(["antigravity", "gemini-web", "notebooklm", "muse"]),
    );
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

describe("旧版 Electron userData 迁移", () => {
  it("新目录没有 config 且旧目录有时，会复制配置和快照且保留原文件", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-usage-migrate-"));
    const legacyDir = join(root, "Electron");
    const userDataDir = join(root, "ai-usage-tracker");
    const token = "d".repeat(64);
    await mkdir(legacyDir, { recursive: true });
    await writeFile(
      join(legacyDir, WIDGET_CONFIG_FILE),
      `${JSON.stringify({ syncToken: token, opacity: 0.9, alwaysOnTop: true, pinToDesktop: false }, null, 2)}\n`,
      "utf8",
    );
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    await writeFile(join(legacyDir, WIDGET_SNAPSHOT_FILE), `${JSON.stringify(snapshot)}\n`, "utf8");

    const result = await migrateLegacyUserData(userDataDir, legacyDir);
    expect(result.migrated).toBe(true);
    expect(result.copied).toEqual([WIDGET_CONFIG_FILE, WIDGET_SNAPSHOT_FILE]);

    const migratedConfig = JSON.parse(await readFile(join(userDataDir, WIDGET_CONFIG_FILE), "utf8"));
    expect(migratedConfig.syncToken === token).toBe(true);
    const migratedSnapshot = JSON.parse(await readFile(join(userDataDir, WIDGET_SNAPSHOT_FILE), "utf8"));
    expect(migratedSnapshot.generatedAt).toBe(snapshot.generatedAt);

    const legacyConfig = JSON.parse(await readFile(join(legacyDir, WIDGET_CONFIG_FILE), "utf8"));
    expect(legacyConfig.syncToken === token).toBe(true);
    expect(await readFile(join(legacyDir, WIDGET_SNAPSHOT_FILE), "utf8")).toContain(snapshot.generatedAt);
  });

  it("新目录已有 config.json 时不会覆盖，也不删除旧文件", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-usage-migrate-"));
    const legacyDir = join(root, "Electron");
    const userDataDir = join(root, "ai-usage-tracker");
    await mkdir(legacyDir, { recursive: true });
    await mkdir(userDataDir, { recursive: true });
    const legacyToken = "e".repeat(64);
    const existingToken = "f".repeat(64);
    await writeFile(join(legacyDir, WIDGET_CONFIG_FILE), JSON.stringify({ syncToken: legacyToken }), "utf8");
    await writeFile(join(userDataDir, WIDGET_CONFIG_FILE), JSON.stringify({ syncToken: existingToken }), "utf8");

    const result = await migrateLegacyUserData(userDataDir, legacyDir);
    expect(result.migrated).toBe(false);
    expect(result.copied).toEqual([]);
    const kept = JSON.parse(await readFile(join(userDataDir, WIDGET_CONFIG_FILE), "utf8"));
    expect(kept.syncToken === existingToken).toBe(true);
    const original = JSON.parse(await readFile(join(legacyDir, WIDGET_CONFIG_FILE), "utf8"));
    expect(original.syncToken === legacyToken).toBe(true);
  });

  it("旧目录没有 config.json 时不进行迁移", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-usage-migrate-"));
    const result = await migrateLegacyUserData(join(root, "new"), join(root, "missing"));
    expect(result).toEqual({ migrated: false, copied: [] });
  });
});


  it("规范化窗口位置，非法 bounds 会被丢弃", () => {
    const valid = normalizeConfig({
      windowBounds: { x: 1, y: 2, width: 3, height: 4 },
      pinToDesktop: true,
    }, "token");
    expect(valid.windowBounds).toEqual({ x: 1, y: 2, width: 3, height: 4 });
    expect(valid.alwaysOnTop).toBe(false);

    const invalid = normalizeConfig({ windowBounds: { x: 1, y: "nope" } }, "token");
    expect(invalid.windowBounds).toBeUndefined();
  });

  it("新旧目录相同或为空时不迁移", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-usage-same-"));
    await expect(migrateLegacyUserData(dir, dir)).resolves.toEqual({ migrated: false, copied: [] });
    await expect(migrateLegacyUserData("", dir)).resolves.toEqual({ migrated: false, copied: [] });
  });

  it("仅复制已有的旧文件，且不会覆盖新目录中已存在的快照", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-usage-migrate-partial-"));
    const legacyDir = join(root, "Electron");
    const userDataDir = join(root, "nested", "ai-usage-tracker");
    await mkdir(legacyDir, { recursive: true });
    await mkdir(userDataDir, { recursive: true });
    await writeFile(join(legacyDir, WIDGET_CONFIG_FILE), JSON.stringify({ syncToken: "a".repeat(64) }), "utf8");
    const existingSnapshot = generateDemoSnapshot(new Date("2026-11-01T08:00:00.000Z"));
    await writeFile(join(userDataDir, WIDGET_SNAPSHOT_FILE), `${JSON.stringify(existingSnapshot)}\n`, "utf8");

    const result = await migrateLegacyUserData(userDataDir, legacyDir);
    expect(result.migrated).toBe(true);
    expect(result.copied).toEqual([WIDGET_CONFIG_FILE]);
    const kept = JSON.parse(await readFile(join(userDataDir, WIDGET_SNAPSHOT_FILE), "utf8"));
    expect(kept.generatedAt).toBe(existingSnapshot.generatedAt);
  });

  it("新目录已有配置时，即使旧目录还有快照也不会抄过来", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-usage-migrate-keep-"));
    const legacyDir = join(root, "Electron");
    const userDataDir = join(root, "ai-usage-tracker");
    await mkdir(legacyDir, { recursive: true });
    await mkdir(userDataDir, { recursive: true });
    await writeFile(join(legacyDir, WIDGET_CONFIG_FILE), JSON.stringify({ syncToken: "e".repeat(64) }), "utf8");
    await writeFile(join(legacyDir, WIDGET_SNAPSHOT_FILE), JSON.stringify(generateDemoSnapshot(new Date())), "utf8");
    await writeFile(join(userDataDir, WIDGET_CONFIG_FILE), JSON.stringify({ syncToken: "f".repeat(64) }), "utf8");

    const result = await migrateLegacyUserData(userDataDir, legacyDir);
    expect(result.migrated).toBe(false);
    expect(result.copied).toEqual([]);
    await expect(readFile(join(userDataDir, WIDGET_SNAPSHOT_FILE), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("空目录名即使旧目录有配置也不迁移，并可以迁入多层新目录", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-usage-migrate-empty-"));
    const legacyDir = join(root, "Electron");
    await mkdir(legacyDir, { recursive: true });
    await writeFile(join(legacyDir, WIDGET_CONFIG_FILE), JSON.stringify({ syncToken: "b".repeat(64) }), "utf8");

    const previousCwd = process.cwd();
    const sandbox = await mkdtemp(join(tmpdir(), "ai-usage-cwd-"));
    try {
      process.chdir(sandbox);
      await writeFile(join(sandbox, WIDGET_CONFIG_FILE), JSON.stringify({ syncToken: "c".repeat(64) }), "utf8");
      await expect(migrateLegacyUserData("", legacyDir)).resolves.toEqual({ migrated: false, copied: [] });
      const emptyLegacyDest = join(root, "should-not-fill");
      await expect(migrateLegacyUserData(emptyLegacyDest, "")).resolves.toEqual({ migrated: false, copied: [] });
      await expect(readFile(join(emptyLegacyDest, WIDGET_CONFIG_FILE), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      process.chdir(previousCwd);
    }

    const nested = join(root, "a", "b", "c");
    const nestedResult = await migrateLegacyUserData(nested, legacyDir);
    expect(nestedResult.migrated).toBe(true);
    expect(nestedResult.copied).toEqual([WIDGET_CONFIG_FILE]);
  });

describe("配置规范化边界", () => {
  it("非法配置源回退默认值，空 Token 会重新生成", () => {
    const fromNull = normalizeConfig(null, "token-null");
    expect(fromNull.syncToken).toBe("token-null");
    expect(fromNull.alwaysOnTop).toBe(true);
    expect(fromNull.pinToDesktop).toBe(false);

    const generated = normalizeConfig(undefined, "");
    expect(generated.syncToken).toMatch(/^[a-f0-9]{64}$/);

    const pinned = normalizeConfig({ alwaysOnTop: true, pinToDesktop: true }, "tok");
    expect(pinned.alwaysOnTop).toBe(false);
    expect(pinned.pinToDesktop).toBe(true);

    const unpinned = normalizeConfig({ alwaysOnTop: false, pinToDesktop: false }, "tok");
    expect(unpinned.alwaysOnTop).toBe(false);

    expect(normalizeConfig({ windowBounds: null }, "tok").windowBounds).toBeUndefined();
    expect(normalizeConfig({ windowBounds: 5 }, "tok").windowBounds).toBeUndefined();

    expect(normalizeConfig({}, "tok").enabledProviders).toBeUndefined();
    expect(normalizeConfig({ enabledProviders: [] }, "tok").enabledProviders).toBeUndefined();
    expect(normalizeConfig({ enabledProviders: ["bad"] }, "tok").enabledProviders).toBeUndefined();
    expect(
      normalizeConfig({ enabledProviders: ["cursor", "deepseek", "cursor"] }, "tok").enabledProviders,
    ).toEqual(["deepseek", "cursor"]);
    expect(
      normalizeConfig({ enabledProviders: ["notebooklm", "antigravity", "gemini-web"] }, "tok")
        .enabledProviders,
    ).toEqual(["antigravity", "gemini-web", "notebooklm"]);
  });

  it("并发保存配置时按顺序原子写入，不因临时文件冲突失败", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-usage-concurrent-"));
    const store = createWidgetStore(dir);
    const base = await store.loadConfig();
    await Promise.all([
      store.saveConfig({ ...base, enabledProviders: ["deepseek"] }),
      store.saveConfig({ ...base, enabledProviders: ["cursor"] }),
      store.saveConfig({ ...base, enabledProviders: ["deepseek", "cursor"] }),
    ]);
    const saved = await store.loadConfig();
    expect(saved.enabledProviders).toEqual(["deepseek", "cursor"]);
  });
});
