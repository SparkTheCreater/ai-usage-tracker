import { afterEach, describe, expect, it, vi } from "vitest";

const exposeInMainWorld = vi.fn();
const invoke = vi.fn(async () => "ok");
const on = vi.fn();
const removeListener = vi.fn();

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld },
  ipcRenderer: { invoke, on, removeListener },
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

describe("预加载桥", () => {
  it("把小组件 API 暴露到窗口，并转发 IPC", async () => {
    await import("../src/preload.js");
    expect(exposeInMainWorld).toHaveBeenCalledWith("widget", expect.any(Object));
    const api = exposeInMainWorld.mock.calls[0]?.[1] as {
      getState: () => Promise<unknown>;
      setOpacity: (value: number) => Promise<unknown>;
      setEnabledProviders: (providers: string[] | null) => Promise<unknown>;
      toggleAlwaysOnTop: () => Promise<unknown>;
      togglePinToDesktop: () => Promise<unknown>;
      hide: () => Promise<unknown>;
      onSnapshot: (listener: (state: unknown) => void) => () => void;
    };
    await api.getState();
    await api.setOpacity(0.5);
    await api.setEnabledProviders(["deepseek", "cursor"]);
    await api.toggleAlwaysOnTop();
    await api.togglePinToDesktop();
    await api.hide();
    expect(invoke).toHaveBeenCalledWith("widget:get-state");
    expect(invoke).toHaveBeenCalledWith("widget:set-opacity", 0.5);
    expect(invoke).toHaveBeenCalledWith("widget:set-enabled-providers", ["deepseek", "cursor"]);
    expect(invoke).toHaveBeenCalledWith("widget:toggle-always-on-top");
    expect(invoke).toHaveBeenCalledWith("widget:toggle-pin-to-desktop");
    expect(invoke).toHaveBeenCalledWith("widget:hide");

    const listener = vi.fn();
    const unsubscribe = api.onSnapshot(listener);
    expect(on).toHaveBeenCalledWith("widget:state", expect.any(Function));
    const wrapped = on.mock.calls[0]?.[1] as (event: unknown, state: unknown) => void;
    wrapped({}, { snapshot: null });
    expect(listener).toHaveBeenCalledWith({ snapshot: null });
    unsubscribe();
    expect(removeListener).toHaveBeenCalledWith("widget:state", wrapped);
  });
});
