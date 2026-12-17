import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeWidgetWindowHeight, generateDemoSnapshot, WIDGET_WINDOW_WIDTH_PX } from "@ai-usage-tracker/shared";

const {
  createSyncServer,
  app,
  ipcHandlers,
  appListeners,
  lastWindow,
  lastWindowOptions,
  lastTray,
  Menu,
  clipboard,
  nativeImage,
  BrowserWindow,
} = vi.hoisted(() => {
  const ipcHandlers: Record<string, (...args: unknown[]) => unknown> = {};
  const appListeners: Record<string, Array<(...args: unknown[]) => unknown>> = {};
  const lastWindow: { current: FakeWindow | null } = { current: null };
  const lastWindowOptions: { current: Record<string, unknown> | null } = { current: null };
  const lastTray: { current: FakeTray | null } = { current: null };
  const nativeImage = { createFromPath: vi.fn(() => ({ id: "icon" })) };

  class FakeWindow {
    webContents = { send: vi.fn() };
    loadFile = vi.fn(async () => undefined);
    setAlwaysOnTop = vi.fn();
    setSkipTaskbar = vi.fn();
    setOpacity = vi.fn();
    setMinimumSize = vi.fn();
    setMaximumSize = vi.fn();
    setSize = vi.fn();
    show = vi.fn();
    hide = vi.fn();
    focus = vi.fn();
    isVisible = vi.fn(() => true);
    getBounds = vi.fn(() => ({ x: 10, y: 20, width: 30, height: 40 }));
    listeners: Record<string, Array<(...args: unknown[]) => unknown>> = {};
    once = vi.fn((event: string, fn: (...args: unknown[]) => unknown) => {
      if (event === "ready-to-show") {
        fn();
      }
    });
    on = vi.fn((event: string, fn: (...args: unknown[]) => unknown) => {
      this.listeners[event] ??= [];
      this.listeners[event].push(fn);
    });
  }

  class FakeTray {
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    listeners: Record<string, Array<(...args: unknown[]) => unknown>> = {};
    on = vi.fn((event: string, fn: (...args: unknown[]) => unknown) => {
      this.listeners[event] ??= [];
      this.listeners[event].push(fn);
    });
  }

  const Menu = { buildFromTemplate: vi.fn((template: unknown) => template) };
  const clipboard = { writeText: vi.fn() };
  const app = {
    setName: vi.fn(),
    setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    quit: vi.fn(),
    whenReady: vi.fn(async () => undefined),
    getPath: vi.fn((name: string) => join(tmpdir(), "ai-usage-unset", name)),
    on: vi.fn((event: string, fn: (...args: unknown[]) => unknown) => {
      appListeners[event] ??= [];
      appListeners[event].push(fn);
    }),
  };

  return {
    createSyncServer: vi.fn(),
    app,
    ipcHandlers,
    appListeners,
    lastWindow,
    lastWindowOptions,
    lastTray,
    Menu,
    clipboard,
    nativeImage,
    BrowserWindow: FakeWindow,
    FakeTray,
  };
});

const { existsSyncMock } = vi.hoisted(() => ({ existsSyncMock: vi.fn() }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  existsSyncMock.mockImplementation(actual.existsSync);
  return {
    ...actual,
    existsSync: ((...args: Parameters<typeof actual.existsSync>) => existsSyncMock(...args)) as typeof actual.existsSync,
  };
});

vi.mock("electron", () => {
  class MockTray {
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    listeners: Record<string, Array<(...args: unknown[]) => unknown>> = {};
    on = vi.fn((event: string, fn: (...args: unknown[]) => unknown) => {
      this.listeners[event] ??= [];
      this.listeners[event].push(fn);
    });
    constructor() {
      lastTray.current = this as never;
    }
  }
  return {
    app,
    BrowserWindow: class extends BrowserWindow {
      constructor(options: unknown) {
        super();
        lastWindow.current = this as never;
        lastWindowOptions.current = options as Record<string, unknown>;
      }
    },
    Menu,
    Tray: MockTray,
    clipboard,
    ipcMain: {
      handle: vi.fn((name: string, fn: (...args: unknown[]) => unknown) => {
        ipcHandlers[name] = fn;
      }),
    },
    nativeImage,
  };
});

vi.mock("../src/sync-server.js", () => ({
  createSyncServer: (...args: unknown[]) => createSyncServer(...args),
}));

const { collectAntigravityLocalMock } = vi.hoisted(() => ({
  collectAntigravityLocalMock: vi.fn(async () => ({
    id: "antigravity",
    title: "Antigravity",
    status: "ok",
    metrics: [],
  })),
}));

vi.mock("../src/antigravity.js", () => ({
  collectAntigravityLocal: (...args: unknown[]) => collectAntigravityLocalMock(...args),
}));

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  vi.resetModules();
  vi.clearAllMocks();
  lastWindow.current = null;
  lastWindowOptions.current = null;
  for (const key of Object.keys(ipcHandlers)) {
    delete ipcHandlers[key];
  }
  for (const key of Object.keys(appListeners)) {
    delete appListeners[key];
  }
});

async function boot(options: { serverError?: boolean } = {}) {
  const userDataDir = await mkdtemp(join(tmpdir(), "ai-usage-main-"));
  const appDataDir = await mkdtemp(join(tmpdir(), "ai-usage-app-"));
  app.getPath.mockImplementation((name: string) => (name === "appData" ? appDataDir : userDataDir));
  if (options.serverError) {
    createSyncServer.mockRejectedValue(new Error("EADDRINUSE"));
  } else {
    createSyncServer.mockResolvedValue({
      host: "127.0.0.1",
      port: 47891,
      url: "http://127.0.0.1:47891",
      close: vi.fn(async () => undefined),
    });
  }
  await import("../src/main.js");
  await vi.waitFor(() => {
    expect(ipcHandlers["widget:get-state"]).toBeTypeOf("function");
  });
  return { userDataDir };
}

describe("桌面主进程", () => {
  it("启动后可通过 IPC 读取状态、改透明度、置顶和钉到桌面", async () => {
    await boot();
    expect(app.setName).toHaveBeenCalledWith("ai-usage-tracker");
    expect(lastWindow.current).toBeTruthy();
    expect(lastWindowOptions.current).toMatchObject({
      frame: false,
      transparent: true,
      resizable: false,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    expect(lastWindow.current?.setAlwaysOnTop).toHaveBeenCalledWith(true, "floating");
    expect(lastWindow.current?.setSkipTaskbar).toHaveBeenCalledWith(false);
    expect(lastWindow.current?.show).toHaveBeenCalled();
    expect(lastTray.current?.setToolTip).toHaveBeenCalledWith("AI 用量追踪");

    const state = await ipcHandlers["widget:get-state"]();
    expect(state).toMatchObject({
      snapshot: null,
      serverUrl: "http://127.0.0.1:47891",
      config: expect.objectContaining({ alwaysOnTop: true }),
    });

    const opacity = await ipcHandlers["widget:set-opacity"]({}, 0.5);
    expect(opacity).toBe(0.5);
    expect(lastWindow.current?.setOpacity).toHaveBeenCalledWith(0.5);

    const onTop = await ipcHandlers["widget:toggle-always-on-top"]();
    expect(onTop).toBe(false);
    const pinned = await ipcHandlers["widget:toggle-pin-to-desktop"]();
    expect(pinned).toBe(true);
    expect(lastWindow.current?.setAlwaysOnTop).toHaveBeenCalledWith(false);
    expect(lastWindow.current?.setSkipTaskbar).toHaveBeenCalledWith(true);
    const pinnedState = await ipcHandlers["widget:get-state"]();
    expect(pinnedState.config.alwaysOnTop).toBe(false);
    expect(pinnedState.config.pinToDesktop).toBe(true);
    await ipcHandlers["widget:hide"]();
    expect(lastWindow.current?.hide).toHaveBeenCalled();

    const closeEvent = { preventDefault: vi.fn() };
    lastWindow.current?.listeners.close?.[0]?.(closeEvent);
    expect(closeEvent.preventDefault).toHaveBeenCalled();
    expect(lastWindow.current?.hide).toHaveBeenCalled();

    lastWindow.current?.listeners.moved?.[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 100));
    lastWindow.current?.listeners.resized?.[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 100));

    lastTray.current?.listeners.click?.[0]?.();
    expect(lastWindow.current?.hide).toHaveBeenCalled();
    lastWindow.current?.isVisible.mockReturnValue(false);
    lastTray.current?.listeners.click?.[0]?.();
    expect(lastWindow.current?.show).toHaveBeenCalled();

    const template = lastTray.current?.setContextMenu.mock.calls.at(-1)?.[0] as Array<{
      label?: string;
      click?: () => void;
    }>;
    template.find((item) => item.label === "显示小组件")?.click?.();
    template.find((item) => item.label === "隐藏小组件")?.click?.();
    template.find((item) => item.label === "复制同步 Token")?.click?.();
    expect(clipboard.writeText).toHaveBeenCalled();

    appListeners["second-instance"]?.[0]?.();
    appListeners["window-all-closed"]?.[0]?.();
    expect(app.quit).toHaveBeenCalled();

    const serverOptions = createSyncServer.mock.calls[0]?.[0] as {
      getAntigravityCard?: () => Promise<unknown>;
    };
    await expect(serverOptions.getAntigravityCard?.()).resolves.toMatchObject({ id: "antigravity" });
    expect(collectAntigravityLocalMock).toHaveBeenCalled();

    const server = await createSyncServer.mock.results[0]?.value;
    template.find((item) => item.label === "退出")?.click?.();
    expect(app.quit).toHaveBeenCalled();
    const closeAfterQuit = { preventDefault: vi.fn() };
    lastWindow.current?.listeners.close?.[0]?.(closeAfterQuit);
    expect(closeAfterQuit.preventDefault).not.toHaveBeenCalled();
    appListeners["before-quit"]?.[0]?.();
    expect(server.close).toHaveBeenCalled();
  });

  it("同步服务启动失败时把错误写入状态，不中断窗口", async () => {
    await boot({ serverError: true });
    const state = await ipcHandlers["widget:get-state"]();
    expect(state.serverUrl).toBe("");
    expect(state.lastError).toContain("无法监听本机 47891 端口");
    expect(state.lastError).toContain("EADDRINUSE");
    expect(lastWindow.current).toBeTruthy();
  });

  it("无窗口时 IPC 操作不能抛错，推送快照会写入状态", async () => {
    const userDataDir = await mkdtemp(join(tmpdir(), "ai-usage-main-"));
    const appDataDir = await mkdtemp(join(tmpdir(), "ai-usage-app-"));
    app.getPath.mockImplementation((name: string) => (name === "appData" ? appDataDir : userDataDir));
    let resolveServer!: (value: unknown) => void;
    const close = vi.fn(async () => undefined);
    let capturedOnSnapshot: ((snapshot: unknown) => Promise<void>) | undefined;
    createSyncServer.mockImplementation(async (options: { onSnapshot: (snapshot: unknown) => Promise<void> }) => {
      capturedOnSnapshot = options.onSnapshot;
      return await new Promise((resolve) => {
        resolveServer = resolve;
      });
    });
    const pending = import("../src/main.js");
    await vi.waitFor(() => {
      expect(ipcHandlers["widget:get-state"]).toBeTypeOf("function");
    });
    expect(lastWindow.current).toBeNull();
    await expect(ipcHandlers["widget:set-opacity"]({}, 0.6)).resolves.toBe(0.6);
    expect(ipcHandlers["widget:hide"]()).toBeUndefined();
    await expect(ipcHandlers["widget:toggle-pin-to-desktop"]()).resolves.toBe(true);
    const pinnedBeforeWindow = await ipcHandlers["widget:get-state"]();
    expect(pinnedBeforeWindow.config.pinToDesktop).toBe(true);
    expect(pinnedBeforeWindow.config.alwaysOnTop).toBe(false);
    await expect(ipcHandlers["widget:toggle-always-on-top"]()).resolves.toBeTypeOf("boolean");
    resolveServer({
      host: "127.0.0.1",
      port: 47891,
      url: "http://127.0.0.1:47891",
      close,
    });
    await pending;
    await vi.waitFor(() => {
      expect(lastWindow.current).toBeTruthy();
    });
    const snapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"));
    await capturedOnSnapshot?.(snapshot);
    const state = await ipcHandlers["widget:get-state"]();
    expect(state.snapshot?.generatedAt).toBe(snapshot.generatedAt);
    expect(lastWindow.current?.webContents.send).toHaveBeenCalledWith(
      "widget:state",
      expect.objectContaining({ snapshot: expect.objectContaining({ generatedAt: snapshot.generatedAt }) }),
    );
  });

  it("同步服务抛出非 Error 时使用通用错误文案；抢不到单实例锁则直接退出", async () => {
    const userDataDir = await mkdtemp(join(tmpdir(), "ai-usage-main-"));
    const appDataDir = await mkdtemp(join(tmpdir(), "ai-usage-app-"));
    app.getPath.mockImplementation((name: string) => (name === "appData" ? appDataDir : userDataDir));
    createSyncServer.mockRejectedValue("boom");
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(ipcHandlers["widget:get-state"]).toBeTypeOf("function");
    });
    const state = await ipcHandlers["widget:get-state"]();
    expect(state.serverUrl).toBe("");
    expect(state.lastError).toBe("无法启动本机同步服务");
    expect(lastWindow.current).toBeTruthy();

    vi.resetModules();
    for (const key of Object.keys(ipcHandlers)) {
      delete ipcHandlers[key];
    }
    lastWindow.current = null;
    app.requestSingleInstanceLock.mockReturnValueOnce(false);
    createSyncServer.mockClear();
    await import("../src/main.js");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(app.quit).toHaveBeenCalled();
    expect(lastWindow.current).toBeNull();
    expect(ipcHandlers["widget:get-state"]).toBeUndefined();
  });

  it("在 Windows 上设置 AppUserModelId，找不到图标时回退到第一候选路径", async () => {
    existsSyncMock.mockReturnValue(false);
    const original = process.platform;
    Object.defineProperty(process, "platform", { configurable: true, value: "win32" });
    try {
      await boot();
      expect(app.setAppUserModelId).toHaveBeenCalledWith("com.ai-usage-tracker.widget");
      const icon = nativeImage.createFromPath.mock.calls[0]?.[0] as string;
      expect(icon.endsWith(join("src", "icons", "icon32.png"))).toBe(true);
      expect(icon.includes(join("..", "icons"))).toBe(false);
    } finally {
      Object.defineProperty(process, "platform", { configurable: true, value: original });
    }
  });

  it("支持通过 IPC、托盘菜单与同步快照动态筛选展示的 AI 工具并调整窗口高度", async () => {
    const userDataDir = await mkdtemp(join(tmpdir(), "ai-usage-main-"));
    const appDataDir = await mkdtemp(join(tmpdir(), "ai-usage-app-"));
    app.getPath.mockImplementation((name: string) => (name === "appData" ? appDataDir : userDataDir));
    let capturedOnSnapshot: ((snapshot: unknown) => Promise<void>) | undefined;
    createSyncServer.mockImplementation(async (options: { onSnapshot: (snapshot: unknown) => Promise<void> }) => {
      capturedOnSnapshot = options.onSnapshot;
      return {
        host: "127.0.0.1",
        port: 47891,
        url: "http://127.0.0.1:47891",
        close: vi.fn(async () => undefined),
      };
    });

    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(lastWindow.current).toBeTruthy();
    });

    const filteredSnapshot = generateDemoSnapshot(new Date("2026-12-01T08:00:00.000Z"), [
      "deepseek",
      "cursor",
    ]);
    await capturedOnSnapshot?.(filteredSnapshot);
    const twoHeight = computeWidgetWindowHeight(["deepseek", "cursor"]);
    expect(lastWindow.current?.setSize).toHaveBeenCalledWith(WIDGET_WINDOW_WIDTH_PX, twoHeight);

    type TrayMenuItem = {
      label?: string;
      checked?: boolean;
      enabled?: boolean;
      click?: () => void;
      submenu?: TrayMenuItem[];
    };
    const getSubmenu = () => {
      const template = lastTray.current?.setContextMenu.mock.calls.at(-1)?.[0] as TrayMenuItem[];
      return template.find((item) => item.label === "展示的 AI 工具")?.submenu || [];
    };

    const initialSubmenu = getSubmenu();
    expect(initialSubmenu.find((item) => item.label === "DeepSeek")?.checked).toBe(true);
    expect(initialSubmenu.find((item) => item.label === "Cursor 订阅")?.checked).toBe(true);
    expect(initialSubmenu.find((item) => item.label === "Grok Bot（已在插件中关闭）")?.enabled).toBe(false);
    expect(initialSubmenu.find((item) => item.label === "Antigravity（已在插件中关闭）")?.enabled).toBe(false);
    expect(initialSubmenu.find((item) => item.label === "Gemini Web（已在插件中关闭）")?.enabled).toBe(false);
    expect(initialSubmenu.find((item) => item.label === "NotebookLM（已在插件中关闭）")?.enabled).toBe(false);
    expect(initialSubmenu.find((item) => item.label === "跟随插件设置")?.enabled).toBe(false);

    // 取消勾选 DeepSeek，只保留 Cursor
    initialSubmenu.find((item) => item.label === "DeepSeek")?.click?.();
    await vi.waitFor(async () => {
      const st = await ipcHandlers["widget:get-state"]();
      expect(st.config.enabledProviders).toEqual(["cursor"]);
    });
    expect(lastWindow.current?.setSize).toHaveBeenCalledWith(
      WIDGET_WINDOW_WIDTH_PX,
      computeWidgetWindowHeight(["cursor"]),
    );

    const singleSubmenu = getSubmenu();
    expect(singleSubmenu.find((item) => item.label === "Cursor 订阅")?.enabled).toBe(false);
    expect(singleSubmenu.find((item) => item.label === "跟随插件设置")?.enabled).toBe(true);

    // 点击最后一项不会清空
    singleSubmenu.find((item) => item.label === "Cursor 订阅")?.click?.();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect((await ipcHandlers["widget:get-state"]()).config.enabledProviders).toEqual(["cursor"]);

    // 勾选回 DeepSeek
    singleSubmenu.find((item) => item.label === "DeepSeek")?.click?.();
    await vi.waitFor(async () => {
      const st = await ipcHandlers["widget:get-state"]();
      expect(st.config.enabledProviders).toEqual(["deepseek", "cursor"]);
    });

    // 点击「跟随插件设置」清除本地覆写
    getSubmenu().find((item) => item.label === "跟随插件设置")?.click?.();
    await vi.waitFor(async () => {
      const st = await ipcHandlers["widget:get-state"]();
      expect(st.config.enabledProviders).toBeUndefined();
    });

    // 通过 IPC 设置与清空
    await expect(ipcHandlers["widget:set-enabled-providers"]({}, ["deepseek"])).resolves.toEqual([
      "deepseek",
    ]);
    await expect(ipcHandlers["widget:set-enabled-providers"]({}, null)).resolves.toBeUndefined();
  });
});
