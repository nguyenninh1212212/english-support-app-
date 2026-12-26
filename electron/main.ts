import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, shell } from 'electron';
import fs from 'fs';
import type http from 'http';
import type { AddressInfo } from 'net';
import path from 'path';
import { createStudioApp } from '../server/create-app';
import { FileStorageService } from '../server/storage-service';

// Register custom local-media protocol as a fallback for offline file:// playback
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

interface PortablePointer {
  customDataDirectory?: string;
}

function resolveDataDirectory(): { dataDir: string; mode: 'portable' | 'custom' | 'userData'; isPortable: boolean } {
  // 1. Always honor an explicitly chosen existing/custom data directory first
  // (works for both Setup .exe and Portable .exe, and survives app reinstall)
  const pointerPath = path.join(app.getPath('userData'), 'data-location.json');
  if (fs.existsSync(pointerPath)) {
    try {
      const pointer = JSON.parse(fs.readFileSync(pointerPath, 'utf-8')) as PortablePointer;
      if (pointer.customDataDirectory && fs.existsSync(pointer.customDataDirectory)) {
        return { dataDir: pointer.customDataDirectory, mode: 'custom', isPortable: false };
      }
    } catch {
      // fall through to default directories
    }
  }

  // 2. Electron Builder Windows Portable sets PORTABLE_EXECUTABLE_DIR automatically
  const portableExecDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableExecDir) {
    return {
      dataDir: path.join(portableExecDir, 'data'),
      mode: 'portable',
      isPortable: true,
    };
  }

  // 3. Sibling "data/" folder next to the executable (unzipped portable archive)
  const exeDir = path.dirname(app.getPath('exe'));
  const siblingDataDir = path.join(exeDir, 'data');
  if (app.isPackaged && fs.existsSync(siblingDataDir)) {
    return { dataDir: siblingDataDir, mode: 'portable', isPortable: true };
  }

  // 4. Default writable directory for installed Windows/Ubuntu builds (never inside app.asar)
  if (app.isPackaged) {
    return {
      dataDir: path.join(app.getPath('userData'), 'data'),
      mode: 'userData',
      isPortable: false,
    };
  }

  // 5. Development mode uses project root ./data
  return {
    dataDir: path.join(process.cwd(), 'data'),
    mode: 'portable',
    isPortable: true,
  };
}

function resolveAssetsRoot(): string {
  const candidates = [
    path.join(app.getAppPath(), 'dist', 'src', 'assets', 'images'),
    path.join(app.getAppPath(), 'src', 'assets', 'images'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[1];
}

let mainWindow: BrowserWindow | null = null;
let cambridgeWindow: BrowserWindow | null = null;
let localServer: http.Server | null = null;
let storage: FileStorageService;
let dataInfo: { dataDir: string; mode: 'portable' | 'custom' | 'userData'; isPortable: boolean };

function startEmbeddedServer(staticDir: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const expressApp = createStudioApp({ storage, staticDir });
    const server = expressApp.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo | null;
      if (!addr) {
        reject(new Error('Could not determine embedded server port'));
        return;
      }
      localServer = server;
      const url = `http://127.0.0.1:${addr.port}`;
      storage.logEvent('info', `Embedded desktop server running at ${url} (dataDir=${storage.dataDir})`);
      resolve(url);
    });
    server.on('error', reject);
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderFallbackErrorPage(win: BrowserWindow, title: string, detail: string): void {
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
  <style>body{font-family:system-ui,-apple-system,sans-serif;background:#F6F7F9;color:#0F172A;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}
  .card{background:#fff;border:1px solid #E2E8F0;border-radius:12px;max-width:560px;padding:24px;box-shadow:0 4px 16px rgba(15,23,42,.06)}
  h1{font-size:18px;margin:0 0 8px}p{font-size:13px;line-height:1.5;color:#475569;margin:0 0 12px}
  pre{background:#F1F5F9;border-radius:8px;padding:12px;font-size:12px;overflow:auto;color:#0F172A}</style></head>
  <body><div class="card"><h1>${escapeHtml(title)}</h1><p>Không thể tải giao diện ứng dụng. Hãy kiểm tra lại bản đóng gói hoặc mở thư mục log.</p><pre>${escapeHtml(detail)}</pre></div></body></html>`;
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function createMainWindow(startUrl: string): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'AI Learning Studio',
    backgroundColor: '#F6F7F9',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });

  mainWindow.webContents.on('did-fail-load', (_evt, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // ignore aborted sub-loads
    const msg = `did-fail-load (${errorCode}): ${errorDescription} -> ${validatedURL}`;
    storage.logEvent('error', msg);
    if (mainWindow && !validatedURL.startsWith('data:')) {
      renderFallbackErrorPage(mainWindow, 'Lỗi tải giao diện AI Learning Studio', msg);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_evt, details) => {
    storage.logEvent('error', `Renderer exited: ${details.reason} (code ${details.exitCode})`);
  });

  // Isolate external links: never open untrusted pages inside the app window
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url);
      }
    } catch {
      // ignore invalid URL
    }
    return { action: 'deny' };
  });

  void mainWindow.loadURL(startUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function openCambridgeDesktopWindow(word?: string): void {
  const safeWord = (word || '').trim();
  const targetUrl = safeWord
    ? `https://dictionary.cambridge.org/dictionary/english/${encodeURIComponent(safeWord)}`
    : 'https://dictionary.cambridge.org/';

  if (cambridgeWindow) {
    void cambridgeWindow.loadURL(targetUrl);
    return;
  }

  cambridgeWindow = new BrowserWindow({
    width: 1024,
    height: 760,
    title: 'Cambridge Dictionary',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // No preload script exposed to external dictionary webpage for strict isolation
    },
  });

  void cambridgeWindow.loadURL(targetUrl);
  cambridgeWindow.on('closed', () => {
    cambridgeWindow = null;
  });
}

function registerSafeMediaProtocol(): void {
  protocol.handle('local-media', async (request) => {
    const parsed = new URL(request.url);
    const scope = parsed.hostname;
    const relPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    if (!['listening', 'flashcards', 'documents', 'media'].includes(scope)) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      const base = storage.resolveSafe(scope);
      const target = storage.resolveWithin(base, relPath);
      if (!fs.existsSync(target)) return new Response('Not Found', { status: 404 });
      const data = fs.readFileSync(target);
      return new Response(data, { status: 200 });
    } catch {
      return new Response('Forbidden', { status: 403 });
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('desktop:dataDirInfo', () => dataInfo);

  ipcMain.handle('desktop:openDataFolder', async () => {
    await shell.openPath(storage.dataDir);
    return storage.dataDir;
  });

  ipcMain.handle('desktop:selectDataFolder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Chọn hoặc tạo thư mục dữ liệu mới cho AI Learning Studio',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const selected = result.filePaths[0];
    const pointerPath = path.join(app.getPath('userData'), 'data-location.json');
    fs.writeFileSync(pointerPath, JSON.stringify({ customDataDirectory: selected }, null, 2), 'utf-8');
    return selected;
  });

  ipcMain.handle('desktop:useExistingDataFolder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Chọn thư mục dữ liệu có sẵn (chứa listening, flashcards, notes...)',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true };
    }

    const KNOWN_MODULES = ['listening', 'flashcards', 'reading', 'notes', 'documents', 'dictionary', 'chats', 'settings'];
    const detectModules = (dir: string) =>
      KNOWN_MODULES.filter((mod) => fs.existsSync(path.join(dir, mod)));

    let resolved = path.resolve(result.filePaths[0]);
    let detectedModules = detectModules(resolved);
    let autoResolvedDataSubdir = false;

    // If user picked the parent folder containing a "data/" subfolder, auto-point inside "data/"
    if (detectedModules.length === 0) {
      const nestedData = path.join(resolved, 'data');
      if (fs.existsSync(nestedData) && fs.statSync(nestedData).isDirectory()) {
        const nestedModules = detectModules(nestedData);
        if (nestedModules.length > 0) {
          resolved = nestedData;
          detectedModules = nestedModules;
          autoResolvedDataSubdir = true;
        }
      }
    }

    const pointerPath = path.join(app.getPath('userData'), 'data-location.json');
    fs.writeFileSync(pointerPath, JSON.stringify({ customDataDirectory: resolved }, null, 2), 'utf-8');
    return {
      canceled: false,
      path: resolved,
      autoResolvedDataSubdir,
      detectedModules,
    };
  });

  ipcMain.handle('desktop:relaunchApp', () => {
    app.relaunch();
    app.exit(0);
  });

  ipcMain.handle('desktop:selectAudioFiles', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Chọn tệp audio Listening',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac'] }],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('desktop:selectAudioFolder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Chọn thư mục chứa tệp audio',
      properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });

  ipcMain.handle('desktop:importAudioFolder', async (_evt, payload: unknown) => {
    const { bookId, targetFolderPath, mode } = (payload || {}) as {
      bookId?: string;
      targetFolderPath?: string;
      mode?: 'copy' | 'move';
    };
    if (!bookId) throw new Error('Thiếu mã sách Listening.');
    const transferMode = mode === 'move' ? 'move' : 'copy';
    const picked = await dialog.showOpenDialog({
      title: transferMode === 'move' ? 'Chọn thư mục để DI CHUYỂN (Cut) vào sách' : 'Chọn thư mục để SAO CHÉP (Copy) vào sách',
      properties: ['openDirectory'],
    });
    if (picked.canceled || !picked.filePaths[0]) {
      return { canceled: true };
    }
    const res = await storage.importListeningFromLocalFolder(
      bookId,
      picked.filePaths[0],
      targetFolderPath || '',
      transferMode
    );
    return { canceled: false, mode: transferMode, ...res };
  });

  ipcMain.handle('desktop:importAudioFiles', async (_evt, payload: unknown) => {
    const { bookId, targetFolderPath, mode } = (payload || {}) as {
      bookId?: string;
      targetFolderPath?: string;
      mode?: 'copy' | 'move';
    };
    if (!bookId) throw new Error('Thiếu mã sách Listening.');
    const transferMode = mode === 'move' ? 'move' : 'copy';
    const picked = await dialog.showOpenDialog({
      title: transferMode === 'move' ? 'Chọn nhiều tệp để DI CHUYỂN (Cut) vào sách' : 'Chọn nhiều tệp để SAO CHÉP (Copy) vào sách',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Audio Files', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'webm', 'aac'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true };
    }
    const res = await storage.importListeningFromLocalFiles(
      bookId,
      picked.filePaths,
      targetFolderPath || '',
      transferMode
    );
    return { canceled: false, mode: transferMode, ...res };
  });

  ipcMain.handle('desktop:openCambridgeWindow', (_evt, word: unknown) => {
    openCambridgeDesktopWindow(typeof word === 'string' ? word : undefined);
  });

  ipcMain.handle('desktop:openExternalUrl', async (_evt, url: unknown) => {
    if (typeof url !== 'string') return;
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      await shell.openExternal(url);
    }
  });

  // Encrypt provider API keys using OS keychain (DPAPI on Windows, Secret Service on Ubuntu)
  ipcMain.handle('security:storeKey', (_evt, payload: unknown) => {
    const { providerId, secretValue } = (payload || {}) as { providerId?: string; secretValue?: string };
    if (!providerId || typeof secretValue !== 'string') return false;
    const secretFile = storage.resolveSafe('config', '.os-keys.json');
    const current = storage.readJson<Record<string, string>>(secretFile, {});
    if (!secretValue.trim()) {
      delete current[providerId];
    } else if (safeStorage.isEncryptionAvailable()) {
      current[providerId] = safeStorage.encryptString(secretValue.trim()).toString('base64');
    } else {
      storage.vault.setKey(providerId, secretValue.trim());
      return true;
    }
    fs.writeFileSync(secretFile, JSON.stringify(current, null, 2), { mode: 0o600 });
    return true;
  });
}

void app.whenReady().then(async () => {
  dataInfo = resolveDataDirectory();
  storage = new FileStorageService({
    dataDir: dataInfo.dataDir,
    mode: dataInfo.mode,
    isElectron: true,
    assetsRoot: resolveAssetsRoot(),
  });

  registerSafeMediaProtocol();
  registerIpcHandlers();

  const isDev = !app.isPackaged && process.env.NODE_ENV === 'development';
  if (isDev) {
    createMainWindow('http://localhost:3000');
  } else {
    const distDir = path.join(app.getAppPath(), 'dist');
    try {
      const url = await startEmbeddedServer(distDir);
      createMainWindow(url);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      storage.logEvent('error', `Failed to start embedded server: ${message}`);
      dialog.showErrorBox('AI Learning Studio - Lỗi khởi động', message);
      app.quit();
    }
  }

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (isDev) {
        createMainWindow('http://localhost:3000');
      } else if (localServer) {
        const addr = localServer.address() as AddressInfo | null;
        if (addr) createMainWindow(`http://127.0.0.1:${addr.port}`);
      } else {
        const url = await startEmbeddedServer(path.join(app.getAppPath(), 'dist'));
        createMainWindow(url);
      }
    }
  });
});

app.on('before-quit', () => {
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // ignore close error
    }
    localServer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
