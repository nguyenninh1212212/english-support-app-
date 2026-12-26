import { contextBridge, ipcRenderer } from 'electron';
const electronAPI = {
    isElectron: true,
    platform: process.platform,
    openDataFolder: () => ipcRenderer.invoke('desktop:openDataFolder'),
    selectDataFolder: () => ipcRenderer.invoke('desktop:selectDataFolder'),
    selectAudioFiles: () => ipcRenderer.invoke('desktop:selectAudioFiles'),
    selectAudioFolder: () => ipcRenderer.invoke('desktop:selectAudioFolder'),
    openCambridgeWindow: (word) => ipcRenderer.invoke('desktop:openCambridgeWindow', word),
    openExternalUrl: (url) => ipcRenderer.invoke('desktop:openExternalUrl', url),
    storeEncryptedKey: (providerId, secretValue) => ipcRenderer.invoke('security:storeKey', { providerId, secretValue }),
    getDataDirectoryInfo: () => ipcRenderer.invoke('desktop:dataDirInfo'),
    invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
};
contextBridge.exposeInMainWorld('electronAPI', electronAPI);
