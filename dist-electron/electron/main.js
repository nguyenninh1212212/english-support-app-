import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { FileStorageService } from '../server/storage-service';
// Register custom local-media protocol for safe offline audio/video/image playback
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
function resolveDataDirectory() {
    // 1. Electron Builder Windows Portable sets PORTABLE_EXECUTABLE_DIR automatically
    const portableExecDir = process.env.PORTABLE_EXECUTABLE_DIR;
    if (portableExecDir) {
        return {
            dataDir: path.join(portableExecDir, 'data'),
            mode: 'portable',
            isPortable: true,
        };
    }
    // 2. Sibling "data/" folder next to the executable (unzipped portable archive)
    const exeDir = path.dirname(app.getPath('exe'));
    const siblingDataDir = path.join(exeDir, 'data');
    if (app.isPackaged && fs.existsSync(siblingDataDir)) {
        return { dataDir: siblingDataDir, mode: 'portable', isPortable: true };
    }
    // 3. Check custom directory pointer saved in userData
    const pointerPath = path.join(app.getPath('userData'), 'data-location.json');
    if (fs.existsSync(pointerPath)) {
        try {
            const pointer = JSON.parse(fs.readFileSync(pointerPath, 'utf-8'));
            if (pointer.customDataDirectory && fs.existsSync(pointer.customDataDirectory)) {
                return { dataDir: pointer.customDataDirectory, mode: 'custom', isPortable: false };
            }
        }
        catch {
            // fall through to default writable userData directory
        }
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
let mainWindow = null;
let cambridgeWindow = null;
let storage;
let dataInfo;
function createMainWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 1024,
        minHeight: 680,
        title: 'AI Learning Studio',
        backgroundColor: '#F6F7F9',
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webviewTag: false,
        },
    });
    // Isolate external links: never open untrusted pages inside the app window
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        try {
            const parsed = new URL(url);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                void shell.openExternal(url);
            }
        }
        catch {
            // ignore invalid URL
        }
        return { action: 'deny' };
    });
    const isDev = process.env.NODE_ENV === 'development';
    if (isDev) {
        void mainWindow.loadURL('http://localhost:3000');
    }
    else {
        void mainWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
    }
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}
function openCambridgeDesktopWindow(word) {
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
function registerSafeMediaProtocol() {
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
            if (!fs.existsSync(target))
                return new Response('Not Found', { status: 404 });
            const data = fs.readFileSync(target);
            return new Response(data, { status: 200 });
        }
        catch {
            return new Response('Forbidden', { status: 403 });
        }
    });
}
function registerIpcHandlers() {
    ipcMain.handle('desktop:dataDirInfo', () => dataInfo);
    ipcMain.handle('desktop:openDataFolder', async () => {
        await shell.openPath(storage.dataDir);
        return storage.dataDir;
    });
    ipcMain.handle('desktop:selectDataFolder', async () => {
        const result = await dialog.showOpenDialog({
            title: 'Chọn thư mục dữ liệu AI Learning Studio',
            properties: ['openDirectory', 'createDirectory'],
        });
        if (result.canceled || !result.filePaths[0])
            return null;
        const selected = result.filePaths[0];
        const pointerPath = path.join(app.getPath('userData'), 'data-location.json');
        fs.writeFileSync(pointerPath, JSON.stringify({ customDataDirectory: selected }, null, 2), 'utf-8');
        return selected;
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
    ipcMain.handle('desktop:openCambridgeWindow', (_evt, word) => {
        openCambridgeDesktopWindow(typeof word === 'string' ? word : undefined);
    });
    ipcMain.handle('desktop:openExternalUrl', async (_evt, url) => {
        if (typeof url !== 'string')
            return;
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            await shell.openExternal(url);
        }
    });
    // Encrypt provider API keys using OS keychain (DPAPI on Windows, Secret Service on Ubuntu)
    ipcMain.handle('security:storeKey', (_evt, payload) => {
        const { providerId, secretValue } = (payload || {});
        if (!providerId || typeof secretValue !== 'string')
            return false;
        const secretFile = storage.resolveSafe('config', '.os-keys.json');
        const current = storage.readJson(secretFile, {});
        if (!secretValue.trim()) {
            delete current[providerId];
        }
        else if (safeStorage.isEncryptionAvailable()) {
            current[providerId] = safeStorage.encryptString(secretValue.trim()).toString('base64');
        }
        else {
            storage.vault.setKey(providerId, secretValue.trim());
            return true;
        }
        fs.writeFileSync(secretFile, JSON.stringify(current, null, 2), { mode: 0o600 });
        return true;
    });
}
void app.whenReady().then(() => {
    dataInfo = resolveDataDirectory();
    storage = new FileStorageService({
        dataDir: dataInfo.dataDir,
        mode: dataInfo.mode,
        isElectron: true,
        assetsRoot: path.join(app.getAppPath(), 'src', 'assets', 'images'),
    });
    registerSafeMediaProtocol();
    registerIpcHandlers();
    createMainWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0)
            createMainWindow();
    });
});
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin')
        app.quit();
});
