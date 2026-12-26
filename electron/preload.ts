import { contextBridge, ipcRenderer } from 'electron';

export interface DesktopBridge {
  isElectron: boolean;
  platform: string;
  openDataFolder: () => Promise<string>;
  selectDataFolder: () => Promise<string | null>;
  useExistingDataFolder: () => Promise<{
    canceled: boolean;
    path?: string;
    autoResolvedDataSubdir?: boolean;
    detectedModules?: string[];
  }>;
  relaunchApp: () => Promise<void>;
  selectAudioFiles: () => Promise<string[]>;
  selectAudioFolder: () => Promise<string | null>;
  importAudioFolder: (payload: { bookId: string; targetFolderPath?: string; mode: 'copy' | 'move' }) => Promise<unknown>;
  importAudioFiles: (payload: { bookId: string; targetFolderPath?: string; mode: 'copy' | 'move' }) => Promise<unknown>;
  openCambridgeWindow: (word?: string) => Promise<void>;
  openExternalUrl: (url: string) => Promise<void>;
  storeEncryptedKey: (providerId: string, secretValue: string) => Promise<boolean>;
  getDataDirectoryInfo: () => Promise<{ dataDir: string; mode: string; isPortable: boolean }>;
  invoke: (channel: string, payload?: unknown) => Promise<unknown>;
}

const electronAPI: DesktopBridge = {
  isElectron: true,
  platform: process.platform,
  openDataFolder: () => ipcRenderer.invoke('desktop:openDataFolder') as Promise<string>,
  selectDataFolder: () => ipcRenderer.invoke('desktop:selectDataFolder') as Promise<string | null>,
  useExistingDataFolder: () =>
    ipcRenderer.invoke('desktop:useExistingDataFolder') as Promise<{
      canceled: boolean;
      path?: string;
      autoResolvedDataSubdir?: boolean;
      detectedModules?: string[];
    }>,
  relaunchApp: () => ipcRenderer.invoke('desktop:relaunchApp') as Promise<void>,
  selectAudioFiles: () => ipcRenderer.invoke('desktop:selectAudioFiles') as Promise<string[]>,
  selectAudioFolder: () => ipcRenderer.invoke('desktop:selectAudioFolder') as Promise<string | null>,
  importAudioFolder: (payload) => ipcRenderer.invoke('desktop:importAudioFolder', payload),
  importAudioFiles: (payload) => ipcRenderer.invoke('desktop:importAudioFiles', payload),
  openCambridgeWindow: (word?: string) => ipcRenderer.invoke('desktop:openCambridgeWindow', word) as Promise<void>,
  openExternalUrl: (url: string) => ipcRenderer.invoke('desktop:openExternalUrl', url) as Promise<void>,
  storeEncryptedKey: (providerId: string, secretValue: string) =>
    ipcRenderer.invoke('security:storeKey', { providerId, secretValue }) as Promise<boolean>,
  getDataDirectoryInfo: () =>
    ipcRenderer.invoke('desktop:dataDirInfo') as Promise<{ dataDir: string; mode: string; isPortable: boolean }>,
  invoke: (channel: string, payload?: unknown) => ipcRenderer.invoke(channel, payload),
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI as unknown as Record<string, unknown>);
