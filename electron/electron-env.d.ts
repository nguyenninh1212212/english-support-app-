// Ambient declarations for Electron APIs used in electron/main.ts and electron/preload.ts.
// Allows TypeScript checking without requiring the large Electron binary in web-only containers.
// When packaging desktop builds locally, run `npm i -D electron electron-builder`.

declare module 'electron' {
  export interface BrowserWindowOptions {
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    title?: string;
    backgroundColor?: string;
    autoHideMenuBar?: boolean;
    webPreferences?: {
      preload?: string;
      contextIsolation?: boolean;
      nodeIntegration?: boolean;
      sandbox?: boolean;
      webviewTag?: boolean;
    };
  }

  export class BrowserWindow {
    constructor(options?: BrowserWindowOptions);
    loadURL(url: string): Promise<void>;
    loadFile(filePath: string): Promise<void>;
    on(event: string, listener: (...args: unknown[]) => void): this;
    webContents: {
      on(event: string, listener: (...args: any[]) => void): void;
      setWindowOpenHandler(handler: (details: { url: string }) => { action: 'allow' | 'deny' }): void;
      send(channel: string, ...args: unknown[]): void;
    };
    static getAllWindows(): BrowserWindow[];
  }

  export const app: {
    isPackaged: boolean;
    getPath(name: 'userData' | 'exe' | 'home' | 'temp'): string;
    getAppPath(): string;
    whenReady(): Promise<void>;
    on(event: string, listener: (...args: unknown[]) => void): void;
    quit(): void;
    relaunch(): void;
    exit(code?: number): void;
  };

  export const ipcMain: {
    handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
  };

  export const contextBridge: {
    exposeInMainWorld(apiKey: string, api: Record<string, unknown>): void;
  };

  export const ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  };

  export const dialog: {
    showOpenDialog(options: Record<string, unknown>): Promise<{ canceled: boolean; filePaths: string[] }>;
    showSaveDialog(options: Record<string, unknown>): Promise<{ canceled: boolean; filePath?: string }>;
    showErrorBox(title: string, content: string): void;
  };

  export const shell: {
    openPath(fullPath: string): Promise<string>;
    openExternal(url: string): Promise<void>;
  };

  export const protocol: {
    registerSchemesAsPrivileged(schemes: Array<{ scheme: string; privileges: Record<string, boolean> }>): void;
    handle(scheme: string, handler: (request: Request) => Promise<Response> | Response): void;
  };

  export const safeStorage: {
    isEncryptionAvailable(): boolean;
    encryptString(plainText: string): Buffer;
    decryptString(encrypted: Buffer): string;
  };
}
