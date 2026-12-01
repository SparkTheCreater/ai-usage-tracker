import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateDemoSnapshot } from "@ai-usage-tracker/shared";

const {
  createSyncServer,
  app,
  ipcHandlers,
  appListeners,
  lastWindow,
  lastTray,
  Menu,
  clipboard,
  BrowserWindow,
} = vi.hoisted(() => {
  const ipcHandlers: Record<string, (...args: unknown[]) => unknown> = {};
  const appListeners: Record<string, Array<(...args: unknown[]) => unknown>> = {};
  const lastWindow: { current: FakeWindow | null } = { current: null };
  const lastTray: { current: FakeTray | null } = { current: null };

  class FakeWindow {
    webContents = { send: vi.fn() };
    loadFile = vi.fn(async () => undefined);
    setAlwaysOnTop = vi.fn();
    setSkipTaskbar = vi.fn();
    setOpacity = vi.fn();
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
    lastTray,
    Menu,
    clipboard,
    BrowserWindow: FakeWindow,
    FakeTray,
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
        void options;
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
    nativeImage: {
      createFromPath: vi.fn(() => ({ id: "icon" })),
    },
  };
});

vi.mock("../src/sync-server.js", () => ({
  createSyncServer: (...args: unknown[]) => createSyncServer(...args),
}));

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  vi.resetModules();
  vi.clearAllMocks();
  lastWindow.current = null;
  lastTray.current = null;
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
    expect(lastWindow.current?.setAlwaysOnTop).toHaveBeenCalled();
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
    expect(typeof onTop).toBe("boolean");
    const pinned = await ipcHandlers["widget:toggle-pin-to-desktop"]();
    expect(pinned).toBe(true);
    expect(lastWindow.current?.setSkipTaskbar).toHaveBeenCalledWith(true);
    await ipcHandlers["widget:hide"]();
    expect(lastWindow.current?.hide).toHaveBeenCalled();

    const closeEvent = { preventDefault: vi.fn() };
    lastWindow.current?.listeners.close?.[0]?.(closeEvent);
    expect(closeEvent.preventDefault).toHaveBeenCalled();
    expect(lastWindow.current?.hide).toHaveBeenCalled();

    lastWindow.current?.listeners.moved?.[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 50));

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

    const server = await createSyncServer.mock.results[0]?.value;
    appListeners["before-quit"]?.[0]?.();
    expect(server.close).toHaveBeenCalled();
    const closeAfterQuit = { preventDefault: vi.fn() };
    lastWindow.current?.listeners.close?.[0]?.(closeAfterQuit);
    expect(closeAfterQuit.preventDefault).not.toHaveBeenCalled();
    template.find((item) => item.label === "退出")?.click?.();
  });

  it("同步服务启动失败时把错误写入状态，不中断窗口", async () => {
    await boot({ serverError: true });
    const state = await ipcHandlers["widget:get-state"]();
    expect(state.serverUrl).toBe("");
    expect(state.lastError).toContain("无法监听本机 47891 端口");
    expect(state.lastError).toContain("EADDRINUSE");
    expect(lastWindow.current).toBeTruthy();
  });
});
