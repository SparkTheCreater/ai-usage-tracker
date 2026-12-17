import { access, copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  parseOptionalEnabledProviders,
  sanitizeUsageSnapshot,
  type ProviderId,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import { generateSyncToken } from "./token.js";

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WidgetConfig {
  syncToken: string;
  opacity: number;
  alwaysOnTop: boolean;
  pinToDesktop: boolean;
  enabledProviders?: ProviderId[];
  windowBounds?: WindowBounds;
}

export const DEFAULT_WIDGET_CONFIG: Omit<WidgetConfig, "syncToken"> = {
  opacity: 0.96,
  alwaysOnTop: true,
  pinToDesktop: false,
};

export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_WIDGET_CONFIG.opacity;
  }
  return Math.min(1, Math.max(0.4, value));
}

async function readJson(path: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

let tempFileCounter = 0;

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  tempFileCounter += 1;
  const tempPath = `${path}.${process.pid}.${tempFileCounter}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(tempPath, path);
}

export const WIDGET_CONFIG_FILE = "config.json";
export const WIDGET_SNAPSHOT_FILE = "usage-snapshot.json";
export const LEGACY_ELECTRON_USER_DATA_NAME = "Electron";

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export interface MigrateLegacyUserDataResult {
  migrated: boolean;
  copied: string[];
}

/**
 * 将 unpackaged Electron 默认目录（.../Electron）中的配置迁移到新的 userData。
 * 仅在新目录尚无 config.json、且旧目录存在 config.json 时复制；不删除旧文件。
 */
export async function migrateLegacyUserData(
  userDataDir: string,
  legacyUserDataDir: string,
): Promise<MigrateLegacyUserDataResult> {
  if (!userDataDir || !legacyUserDataDir || userDataDir === legacyUserDataDir) {
    return { migrated: false, copied: [] };
  }

  const destConfig = join(userDataDir, WIDGET_CONFIG_FILE);
  const sourceConfig = join(legacyUserDataDir, WIDGET_CONFIG_FILE);
  if (await pathExists(destConfig) || !(await pathExists(sourceConfig))) {
    return { migrated: false, copied: [] };
  }

  await mkdir(userDataDir, { recursive: true });
  const copied: string[] = [];
  for (const name of [WIDGET_CONFIG_FILE, WIDGET_SNAPSHOT_FILE] as const) {
    const from = join(legacyUserDataDir, name);
    const to = join(userDataDir, name);
    if (!(await pathExists(from)) || (await pathExists(to))) {
      continue;
    }
    await copyFile(from, to);
    copied.push(name);
  }
  return { migrated: true, copied };
}

function readSyncToken(source: Record<string, unknown>, fallbackToken?: string): string {
  return typeof source.syncToken === "string" && source.syncToken.trim()
    ? source.syncToken.trim()
    : fallbackToken || generateSyncToken();
}

function readWindowBounds(bounds: unknown): WindowBounds | undefined {
  if (!(bounds && typeof bounds === "object")) {
    return undefined;
  }
  const item = bounds as Record<string, unknown>;
  const x = Number(item.x);
  const y = Number(item.y);
  const width = Number(item.width);
  const height = Number(item.height);
  if ([x, y, width, height].every((value) => Number.isFinite(value))) {
    return { x, y, width, height };
  }
  return undefined;
}

export function normalizeConfig(raw: unknown, fallbackToken?: string): WidgetConfig {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const enabledProviders = parseOptionalEnabledProviders(source.enabledProviders);
  return {
    syncToken: readSyncToken(source, fallbackToken),
    opacity: clampOpacity(Number(source.opacity)),
    alwaysOnTop: source.alwaysOnTop !== false && source.pinToDesktop !== true,
    pinToDesktop: source.pinToDesktop === true,
    ...(enabledProviders ? { enabledProviders } : {}),
    windowBounds: readWindowBounds(source.windowBounds),
  };
}

export function createWidgetStore(userDataDir: string) {
  const configPath = join(userDataDir, WIDGET_CONFIG_FILE);
  const snapshotPath = join(userDataDir, WIDGET_SNAPSHOT_FILE);
  let configWrite = Promise.resolve();
  let snapshotWrite = Promise.resolve();

  const enqueueConfigWrite = (task: () => Promise<void>): Promise<void> => {
    const next = configWrite.then(task);
    configWrite = next.catch(() => undefined);
    return next;
  };

  const enqueueSnapshotWrite = (task: () => Promise<void>): Promise<void> => {
    const next = snapshotWrite.then(task);
    snapshotWrite = next.catch(() => undefined);
    return next;
  };

  return {
    configPath,
    snapshotPath,
    async loadConfig(): Promise<WidgetConfig> {
      const raw = await readJson(configPath);
      const config = normalizeConfig(raw);
      if (!raw) {
        await enqueueConfigWrite(() => writeJsonAtomic(configPath, config));
      }
      return config;
    },
    async saveConfig(config: WidgetConfig): Promise<void> {
      await enqueueConfigWrite(() => writeJsonAtomic(configPath, config));
    },
    async loadSnapshot(): Promise<UsageSnapshot | null> {
      try {
        const raw = await readJson(snapshotPath);
        return sanitizeUsageSnapshot(raw);
      } catch {
        // 损坏或旧格式文件不应中断启动，交给界面渲染四行骨架。
        return null;
      }
    },
    async saveSnapshot(snapshot: UsageSnapshot): Promise<void> {
      const sanitized = sanitizeUsageSnapshot(snapshot);
      if (!sanitized) {
        throw new Error("快照校验失败，拒绝写入本地缓存");
      }
      await enqueueSnapshotWrite(() => writeJsonAtomic(snapshotPath, sanitized));
    },
  };
}

export type WidgetStore = ReturnType<typeof createWidgetStore>;
