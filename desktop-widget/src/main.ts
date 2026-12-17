import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  ipcMain,
  nativeImage,
  type NativeImage,
} from "electron";
import {
  createWidgetStore,
  clampOpacity,
  migrateLegacyUserData,
  LEGACY_ELECTRON_USER_DATA_NAME,
  type WidgetConfig,
  type WidgetStore,
} from "./persist.js";
import { collectAntigravityLocal } from "./antigravity.js";
import { createSyncServer, type SyncServer } from "./sync-server.js";
import {
  WIDGET_WINDOW_HEIGHT_PX,
  WIDGET_WINDOW_WIDTH_PX,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import type { WidgetState } from "./preload.js";

function resolveDirname(): string {
  return __dirname;
}

function iconPath(name: string): string {
  const candidates = [
    join(resolveDirname(), "icons", name),
    join(resolveDirname(), "..", "icons", name),
    join(resolveDirname(), "..", "..", "extension", "icons", name),
  ];
  return candidates.find((path) => existsSync(path)) || candidates[0]!;
}

function loadIcon(): NativeImage {
  return nativeImage.createFromPath(iconPath("icon32.png"));
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: WidgetStore;
let config: WidgetConfig;
let snapshot: UsageSnapshot | null = null;
let server: SyncServer | null = null;
let lastError: string | undefined;

function publicState(): WidgetState {
  return {
    snapshot,
    config: {
      opacity: config.opacity,
      alwaysOnTop: config.alwaysOnTop,
      pinToDesktop: config.pinToDesktop,
    },
    serverUrl: server?.url || "",
    lastError,
  };
}

function broadcast(): void {
  mainWindow?.webContents.send("widget:state", publicState());
}

async function persistConfig(): Promise<void> {
  await store.saveConfig(config);
}

function applyWindowMode(win: BrowserWindow): void {
  if (config.pinToDesktop) {
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(true);
    config.alwaysOnTop = false;
  } else {
    win.setAlwaysOnTop(config.alwaysOnTop, "floating");
    win.setSkipTaskbar(false);
  }
  win.setOpacity(clampOpacity(config.opacity));
}

function createWindow(): BrowserWindow {
  const bounds = config.windowBounds;
  const win = new BrowserWindow({
    width: WIDGET_WINDOW_WIDTH_PX,
    height: WIDGET_WINDOW_HEIGHT_PX,
    x: bounds?.x,
    y: bounds?.y,
    minWidth: WIDGET_WINDOW_WIDTH_PX,
    minHeight: WIDGET_WINDOW_HEIGHT_PX,
    maxWidth: WIDGET_WINDOW_WIDTH_PX,
    maxHeight: WIDGET_WINDOW_HEIGHT_PX,
    frame: false,
    transparent: true,
    resizable: false,
    show: false,
    backgroundColor: "#00000000",
    icon: loadIcon(),
    webPreferences: {
      preload: join(resolveDirname(), "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  void win.loadFile(join(resolveDirname(), "renderer", "index.html"));
  applyWindowMode(win);
  win.once("ready-to-show", () => win.show());
  win.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("moved", () => {
    config.windowBounds = win.getBounds();
    void persistConfig();
  });
  win.on("resized", () => {
    config.windowBounds = win.getBounds();
    void persistConfig();
  });
  return win;
}

function rebuildTrayMenu(): void {
  if (!tray) {
    return;
  }
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "显示小组件",
        click: () => {
          mainWindow!.show();
          mainWindow!.focus();
        },
      },
      {
        label: "隐藏小组件",
        click: () => mainWindow!.hide(),
      },
      { type: "separator" },
      {
        label: "复制同步 Token",
        click: () => clipboard.writeText(config.syncToken),
      },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function createTray(): void {
  tray = new Tray(loadIcon());
  tray.setToolTip("AI 用量追踪");
  tray.on("click", () => {
    if (mainWindow!.isVisible()) {
      mainWindow!.hide();
    } else {
      mainWindow!.show();
      mainWindow!.focus();
    }
  });
  rebuildTrayMenu();
}

function registerIpc(): void {
  ipcMain.handle("widget:get-state", () => publicState());
  ipcMain.handle("widget:set-opacity", async (_event, value: number) => {
    config.opacity = clampOpacity(Number(value));
    mainWindow?.setOpacity(config.opacity);
    await persistConfig();
    broadcast();
    return config.opacity;
  });
  ipcMain.handle("widget:toggle-always-on-top", async () => {
    config.pinToDesktop = false;
    config.alwaysOnTop = !config.alwaysOnTop;
    if (mainWindow) {
      applyWindowMode(mainWindow);
    }
    await persistConfig();
    broadcast();
    return config.alwaysOnTop;
  });
  ipcMain.handle("widget:toggle-pin-to-desktop", async () => {
    config.pinToDesktop = !config.pinToDesktop;
    if (config.pinToDesktop) {
      config.alwaysOnTop = false;
    }
    if (mainWindow) {
      applyWindowMode(mainWindow);
    }
    await persistConfig();
    broadcast();
    return config.pinToDesktop;
  });
  ipcMain.handle("widget:hide", () => {
    mainWindow?.hide();
  });
}

let isQuitting = false;
const APP_NAME = "ai-usage-tracker";
const APP_USER_MODEL_ID = "com.ai-usage-tracker.widget";

function applyAppIdentity(): void {
  app.setName(APP_NAME);
  if (process.platform === "win32") {
    app.setAppUserModelId(APP_USER_MODEL_ID);
  }
}

applyAppIdentity();

async function start(): Promise<void> {
  const userDataDir = app.getPath("userData");
  await migrateLegacyUserData(userDataDir, join(app.getPath("appData"), LEGACY_ELECTRON_USER_DATA_NAME));
  store = createWidgetStore(userDataDir);
  config = await store.loadConfig();
  snapshot = await store.loadSnapshot();
  registerIpc();

  try {
    server = await createSyncServer({
      token: config.syncToken,
      getSnapshot: () => snapshot,
      onSnapshot: async (incoming) => {
        snapshot = incoming;
        lastError = undefined;
        await store.saveSnapshot(incoming);
        broadcast();
      },
      getAntigravityCard: () => collectAntigravityLocal(),
    });
  } catch (error) {
    lastError =
      error instanceof Error
        ? `无法监听本机 47891 端口：${error.message}`
        : "无法启动本机同步服务";
  }

  mainWindow = createWindow();
  createTray();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
  void app.whenReady().then(() => start());
}

app.on("before-quit", () => {
  isQuitting = true;
  void server?.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
