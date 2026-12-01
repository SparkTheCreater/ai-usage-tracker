import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { UsageSnapshot } from "@ai-usage-tracker/shared";
import type { WidgetConfig } from "./persist.js";

export interface WidgetState {
  snapshot: UsageSnapshot | null;
  config: Pick<WidgetConfig, "opacity" | "alwaysOnTop" | "pinToDesktop">;
  serverUrl: string;
  lastError?: string;
}

export interface WidgetApi {
  getState(): Promise<WidgetState>;
  setOpacity(value: number): Promise<number>;
  toggleAlwaysOnTop(): Promise<boolean>;
  togglePinToDesktop(): Promise<boolean>;
  hide(): Promise<void>;
  onSnapshot(listener: (state: WidgetState) => void): () => void;
}

const api: WidgetApi = {
  getState: () => ipcRenderer.invoke("widget:get-state"),
  setOpacity: (value) => ipcRenderer.invoke("widget:set-opacity", value),
  toggleAlwaysOnTop: () => ipcRenderer.invoke("widget:toggle-always-on-top"),
  togglePinToDesktop: () => ipcRenderer.invoke("widget:toggle-pin-to-desktop"),
  hide: () => ipcRenderer.invoke("widget:hide"),
  onSnapshot: (listener) => {
    const wrapped = (_event: IpcRendererEvent, state: WidgetState) => listener(state);
    ipcRenderer.on("widget:state", wrapped);
    return () => {
      ipcRenderer.removeListener("widget:state", wrapped);
    };
  },
};

contextBridge.exposeInMainWorld("widget", api);
