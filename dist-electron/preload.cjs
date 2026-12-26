var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// electron/preload.ts
var preload_exports = {};
module.exports = __toCommonJS(preload_exports);
var import_electron = require("electron");
var electronAPI = {
  isElectron: true,
  platform: process.platform,
  openDataFolder: () => import_electron.ipcRenderer.invoke("desktop:openDataFolder"),
  selectDataFolder: () => import_electron.ipcRenderer.invoke("desktop:selectDataFolder"),
  selectAudioFiles: () => import_electron.ipcRenderer.invoke("desktop:selectAudioFiles"),
  selectAudioFolder: () => import_electron.ipcRenderer.invoke("desktop:selectAudioFolder"),
  importAudioFolder: (payload) => import_electron.ipcRenderer.invoke("desktop:importAudioFolder", payload),
  importAudioFiles: (payload) => import_electron.ipcRenderer.invoke("desktop:importAudioFiles", payload),
  openCambridgeWindow: (word) => import_electron.ipcRenderer.invoke("desktop:openCambridgeWindow", word),
  openExternalUrl: (url) => import_electron.ipcRenderer.invoke("desktop:openExternalUrl", url),
  storeEncryptedKey: (providerId, secretValue) => import_electron.ipcRenderer.invoke("security:storeKey", { providerId, secretValue }),
  getDataDirectoryInfo: () => import_electron.ipcRenderer.invoke("desktop:dataDirInfo"),
  invoke: (channel, payload) => import_electron.ipcRenderer.invoke(channel, payload)
};
import_electron.contextBridge.exposeInMainWorld("electronAPI", electronAPI);
