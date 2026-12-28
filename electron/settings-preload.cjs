/* eslint-disable @typescript-eslint/no-require-imports -- sandboxed preload scripts must be CommonJS */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  get: () => ipcRenderer.invoke("settings:get"),
  save: (input) => ipcRenderer.invoke("settings:save", input),
});
