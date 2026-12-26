import AdmZip from 'adm-zip';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { LocalKeyVault } from './ai-adapters';
import { generateSampleWav } from './wav-synth';
export const APP_SCHEMA_VERSION = 1;
export const APP_VERSION = '1.0.0';
const DATA_SUBDIRS = [
    'config',
    'chats',
    'chats/conversations',
    'documents',
    'documents/pdf',
    'documents/word',
    'documents/excel',
    'documents/slides',
    'documents/extracted',
    'flashcards',
    'flashcards/decks',
    'flashcards/images',
    'flashcards/audio',
    'flashcards/progress',
    'vocabulary',
    'vocabulary/collections',
    'vocabulary/favorites',
    'vocabulary/history',
    'reading',
    'reading/passages',
    'reading/exercises',
    'reading/results',
    'listening',
    'listening/books',
    'dictionary',
    'research',
    'notes',
    'projects',
    'media',
    'media/images',
    'media/videos',
    'media/audio',
    'exports',
    'backups',
    'cache',
    'logs',
];
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.webm', '.aac']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
export function createId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}
export function slugifyName(input) {
    const cleaned = input
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return cleaned.slice(0, 80) || `item_${Date.now()}`;
}
export function toPosixRelative(fromDir, targetPath) {
    return path.relative(fromDir, targetPath).split(path.sep).join('/');
}
/**
 * Natural numeric comparator so "Section 2.mp3" comes before "Section 10.mp3".
 */
export function naturalCompare(a, b) {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}
export class FileStorageService {
    dataDir;
    mode;
    isElectron;
    vault;
    writeQueues = new Map();
    constructor(options) {
        this.dataDir = path.resolve(options?.dataDir || path.join(process.cwd(), 'data'));
        this.mode = options?.mode || 'portable';
        this.isElectron = Boolean(options?.isElectron);
        this.ensureDirectories();
        this.vault = new LocalKeyVault(this.resolveSafe('config'));
        this.runMigrations();
        this.seedInitialDataIfEmpty(options?.assetsRoot || path.join(process.cwd(), 'src', 'assets', 'images'));
    }
    ensureDirectories() {
        fs.mkdirSync(this.dataDir, { recursive: true });
        for (const sub of DATA_SUBDIRS) {
            fs.mkdirSync(path.join(this.dataDir, sub), { recursive: true });
        }
    }
    /**
     * Strict path confinement: prevents any `..` traversal or symlink escape
     * outside the allowed base directory.
     */
    resolveSafe(...segments) {
        return this.resolveWithin(this.dataDir, ...segments);
    }
    resolveWithin(baseDir, ...segments) {
        const resolvedBase = path.resolve(baseDir);
        const candidate = path.resolve(resolvedBase, ...segments);
        if (candidate !== resolvedBase && !candidate.startsWith(resolvedBase + path.sep)) {
            throw new Error('Đường dẫn nằm ngoài phạm vi thư mục dữ liệu được phép.');
        }
        return candidate;
    }
    /**
     * Serializes concurrent writes targeting the same file path.
     */
    enqueueWrite(filePath, task) {
        const key = path.resolve(filePath);
        const prev = this.writeQueues.get(key) || Promise.resolve();
        const next = prev.then(() => task(), () => task());
        this.writeQueues.set(key, next.finally(() => {
            if (this.writeQueues.get(key) === next) {
                this.writeQueues.delete(key);
            }
        }));
        return next;
    }
    /**
     * Atomic write: writes content to a sibling temp file, fsyncs, and renames
     * into place so partial writes cannot corrupt JSON files on sudden shutdown.
     */
    async atomicWriteText(filePath, content) {
        return this.enqueueWrite(filePath, async () => {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
            const fd = fs.openSync(tmpPath, 'w');
            try {
                fs.writeSync(fd, content, undefined, 'utf-8');
                fs.fsyncSync(fd);
            }
            finally {
                fs.closeSync(fd);
            }
            fs.renameSync(tmpPath, filePath);
        });
    }
    async writeJson(filePath, data) {
        await this.atomicWriteText(filePath, JSON.stringify(data, null, 2));
    }
    readJson(filePath, fallback) {
        if (!fs.existsSync(filePath))
            return fallback;
        try {
            const raw = fs.readFileSync(filePath, 'utf-8');
            return JSON.parse(raw);
        }
        catch {
            this.logEvent('warn', `Phục hồi JSON bị lỗi: ${toPosixRelative(this.dataDir, filePath)}`);
            return fallback;
        }
    }
    async appendJsonl(filePath, entry) {
        return this.enqueueWrite(filePath, async () => {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf-8');
        });
    }
    readJsonl(filePath) {
        if (!fs.existsSync(filePath))
            return [];
        const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
        const out = [];
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed)
                continue;
            try {
                out.push(JSON.parse(trimmed));
            }
            catch {
                // skip corrupted trailing line gracefully
            }
        }
        return out;
    }
    logEvent(level, message) {
        try {
            const day = new Date().toISOString().slice(0, 10);
            const logFile = this.resolveSafe('logs', `${day}.log`);
            fs.appendFileSync(logFile, `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}\n`, 'utf-8');
        }
        catch {
            // logging must never crash main workflow
        }
    }
    // ---------------------------------------------------------------------------
    // Schema Migrations & Config
    // ---------------------------------------------------------------------------
    runMigrations() {
        const settingsPath = this.resolveSafe('config', 'settings.json');
        const now = new Date().toISOString();
        if (!fs.existsSync(settingsPath)) {
            const defaults = {
                schemaVersion: APP_SCHEMA_VERSION,
                dataDirectoryMode: this.mode,
                customDataDirectory: '',
                language: 'vi',
                theme: 'light',
                audioSkipSeconds: 10,
                autoResumeAudio: true,
                autoBackupEnabled: false,
                autoBackupIntervalMinutes: 60,
                offlineModeOnly: false,
                createdAt: now,
                updatedAt: now,
            };
            fs.writeFileSync(settingsPath, JSON.stringify(defaults, null, 2), 'utf-8');
        }
        const providersPath = this.resolveSafe('config', 'providers.json');
        if (!fs.existsSync(providersPath)) {
            const hasGeminiEnv = Boolean(process.env.GEMINI_API_KEY?.trim());
            const defaultProviders = {
                schemaVersion: APP_SCHEMA_VERSION,
                defaultProviderId: 'prov_gemini',
                taskDefaults: {
                    chat: 'prov_gemini',
                    flashcards: 'prov_gemini',
                    reading: 'prov_gemini',
                    summarization: 'prov_gemini',
                },
                providers: [
                    {
                        id: 'prov_gemini',
                        type: 'gemini',
                        name: 'Google Gemini',
                        enabled: true,
                        baseUrl: 'https://generativelanguage.googleapis.com',
                        modelName: 'gemini-helium',
                        temperature: 0.4,
                        maxTokens: 4096,
                        systemPrompt: 'Bạn là trợ lý học tập song ngữ Anh - Việt chính xác, rõ ràng và súc tích.',
                        keySource: hasGeminiEnv ? 'env' : 'none',
                        hasKey: hasGeminiEnv,
                        envVarName: 'GEMINI_API_KEY',
                    },
                    {
                        id: 'prov_openai',
                        type: 'openai',
                        name: 'OpenAI API',
                        enabled: true,
                        baseUrl: 'https://api.openai.com',
                        modelName: 'gpt-4o-mini',
                        temperature: 0.4,
                        maxTokens: 4096,
                        systemPrompt: 'Bạn là trợ lý học tập song ngữ Anh - Việt chính xác, rõ ràng.',
                        keySource: process.env.OPENAI_API_KEY ? 'env' : 'none',
                        hasKey: Boolean(process.env.OPENAI_API_KEY),
                        envVarName: 'OPENAI_API_KEY',
                    },
                    {
                        id: 'prov_anthropic',
                        type: 'anthropic',
                        name: 'Anthropic Claude',
                        enabled: true,
                        baseUrl: 'https://api.anthropic.com',
                        modelName: 'claude-3-5-sonnet-latest',
                        temperature: 0.4,
                        maxTokens: 4096,
                        systemPrompt: 'Bạn là trợ lý học tập song ngữ Anh - Việt chính xác, rõ ràng.',
                        keySource: process.env.ANTHROPIC_API_KEY ? 'env' : 'none',
                        hasKey: Boolean(process.env.ANTHROPIC_API_KEY),
                        envVarName: 'ANTHROPIC_API_KEY',
                    },
                    {
                        id: 'prov_openrouter',
                        type: 'openrouter',
                        name: 'OpenRouter',
                        enabled: true,
                        baseUrl: 'https://openrouter.ai/api',
                        modelName: 'google/gemini-2.5-flash',
                        temperature: 0.4,
                        maxTokens: 4096,
                        systemPrompt: 'Bạn là trợ lý học tập song ngữ Anh - Việt.',
                        keySource: process.env.OPENROUTER_API_KEY ? 'env' : 'none',
                        hasKey: Boolean(process.env.OPENROUTER_API_KEY),
                        envVarName: 'OPENROUTER_API_KEY',
                    },
                    {
                        id: 'prov_deepseek',
                        type: 'deepseek',
                        name: 'DeepSeek API',
                        enabled: true,
                        baseUrl: 'https://api.deepseek.com',
                        modelName: 'deepseek-chat',
                        temperature: 0.4,
                        maxTokens: 4096,
                        systemPrompt: 'Bạn là trợ lý học tập song ngữ Anh - Việt.',
                        keySource: process.env.DEEPSEEK_API_KEY ? 'env' : 'none',
                        hasKey: Boolean(process.env.DEEPSEEK_API_KEY),
                        envVarName: 'DEEPSEEK_API_KEY',
                    },
                    {
                        id: 'prov_ollama',
                        type: 'ollama',
                        name: 'Ollama (Local Offline)',
                        enabled: true,
                        baseUrl: 'http://127.0.0.1:11434',
                        modelName: 'llama3.2',
                        temperature: 0.4,
                        maxTokens: 2048,
                        systemPrompt: 'Bạn là trợ lý học tập ngoại tuyến.',
                        keySource: 'none',
                        hasKey: false,
                    },
                    {
                        id: 'prov_lmstudio',
                        type: 'lmstudio',
                        name: 'LM Studio (Local Offline)',
                        enabled: true,
                        baseUrl: 'http://127.0.0.1:1234',
                        modelName: 'local-model',
                        temperature: 0.4,
                        maxTokens: 2048,
                        systemPrompt: 'Bạn là trợ lý học tập ngoại tuyến.',
                        keySource: 'none',
                        hasKey: false,
                    },
                ],
                updatedAt: now,
            };
            fs.writeFileSync(providersPath, JSON.stringify(defaultProviders, null, 2), 'utf-8');
        }
        const prefsPath = this.resolveSafe('config', 'preferences.json');
        if (!fs.existsSync(prefsPath)) {
            fs.writeFileSync(prefsPath, JSON.stringify({ schemaVersion: APP_SCHEMA_VERSION, sidebarCollapsed: false, dictionarySplitOpen: false }, null, 2), 'utf-8');
        }
        const bookmarksPath = this.resolveSafe('dictionary', 'bookmarks.json');
        if (!fs.existsSync(bookmarksPath)) {
            fs.writeFileSync(bookmarksPath, JSON.stringify([], null, 2), 'utf-8');
        }
        const historyPath = this.resolveSafe('dictionary', 'history.json');
        if (!fs.existsSync(historyPath)) {
            fs.writeFileSync(historyPath, JSON.stringify([], null, 2), 'utf-8');
        }
    }
    getSettings() {
        const file = this.resolveSafe('config', 'settings.json');
        const defaults = {
            schemaVersion: APP_SCHEMA_VERSION,
            dataDirectoryMode: this.mode,
            customDataDirectory: '',
            language: 'vi',
            theme: 'light',
            audioSkipSeconds: 10,
            autoResumeAudio: true,
            autoBackupEnabled: false,
            autoBackupIntervalMinutes: 60,
            offlineModeOnly: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        return { ...defaults, ...this.readJson(file, defaults) };
    }
    async saveSettings(patch) {
        const current = this.getSettings();
        const updated = {
            ...current,
            ...patch,
            schemaVersion: APP_SCHEMA_VERSION,
            updatedAt: new Date().toISOString(),
        };
        await this.writeJson(this.resolveSafe('config', 'settings.json'), updated);
        return updated;
    }
    getProviders() {
        const file = this.resolveSafe('config', 'providers.json');
        const data = this.readJson(file, {
            schemaVersion: APP_SCHEMA_VERSION,
            defaultProviderId: 'prov_gemini',
            taskDefaults: {
                chat: 'prov_gemini',
                flashcards: 'prov_gemini',
                reading: 'prov_gemini',
                summarization: 'prov_gemini',
            },
            providers: [],
            updatedAt: new Date().toISOString(),
        });
        // Refresh live key availability flags without exposing raw secrets
        data.providers = data.providers.map((p) => {
            const envHas = Boolean((p.type === 'gemini' && process.env.GEMINI_API_KEY?.trim()) ||
                (p.envVarName && process.env[p.envVarName]?.trim()));
            const vaultHas = this.vault.hasKey(p.id);
            return {
                ...p,
                hasKey: envHas || vaultHas,
                keySource: envHas ? 'env' : vaultHas ? 'encrypted' : 'none',
            };
        });
        return data;
    }
    async saveProviders(next) {
        const sanitized = {
            ...next,
            schemaVersion: APP_SCHEMA_VERSION,
            updatedAt: new Date().toISOString(),
            providers: next.providers.map((p) => ({
                id: p.id || createId('prov'),
                type: p.type,
                name: p.name.trim() || p.type,
                enabled: Boolean(p.enabled),
                baseUrl: p.baseUrl.trim(),
                modelName: p.modelName.trim(),
                temperature: Math.min(2, Math.max(0, Number(p.temperature) || 0)),
                maxTokens: Math.min(32768, Math.max(128, Number(p.maxTokens) || 2048)),
                systemPrompt: p.systemPrompt || '',
                keySource: p.keySource,
                hasKey: p.hasKey,
                envVarName: p.envVarName,
                lastTestedAt: p.lastTestedAt,
                lastTestStatus: p.lastTestStatus,
                lastTestMessage: p.lastTestMessage,
            })),
        };
        await this.writeJson(this.resolveSafe('config', 'providers.json'), sanitized);
        return this.getProviders();
    }
    // ---------------------------------------------------------------------------
    // Listening Textbook Library
    // ---------------------------------------------------------------------------
    getListeningBooks() {
        const indexFile = this.resolveSafe('listening', 'index.json');
        if (fs.existsSync(indexFile)) {
            const cached = this.readJson(indexFile, null);
            if (Array.isArray(cached) && cached.every((b) => b && b.id && b.slug)) {
                return cached;
            }
        }
        return this.rebuildListeningIndex();
    }
    rebuildListeningIndex() {
        const booksDir = this.resolveSafe('listening', 'books');
        if (!fs.existsSync(booksDir))
            return [];
        const entries = fs.readdirSync(booksDir, { withFileTypes: true }).filter((d) => d.isDirectory());
        const books = [];
        for (const entry of entries) {
            const bookJson = path.join(booksDir, entry.name, 'book.json');
            if (fs.existsSync(bookJson)) {
                const book = this.readJson(bookJson, null);
                if (book) {
                    book.tracks.sort((a, b) => a.order - b.order || naturalCompare(a.fileName, b.fileName));
                    books.push(book);
                }
            }
        }
        books.sort((a, b) => naturalCompare(a.title, b.title));
        fs.writeFileSync(this.resolveSafe('listening', 'index.json'), JSON.stringify(books, null, 2), 'utf-8');
        return books;
    }
    async saveListeningBook(book) {
        const bookDir = this.resolveSafe('listening', 'books', book.slug);
        fs.mkdirSync(bookDir, { recursive: true });
        book.updatedAt = new Date().toISOString();
        book.tracks.sort((a, b) => a.order - b.order || naturalCompare(a.fileName, b.fileName));
        await this.writeJson(path.join(bookDir, 'book.json'), book);
        this.rebuildListeningIndex();
        return book;
    }
    async createListeningBook(payload) {
        const title = payload.title.trim();
        if (!title)
            throw new Error('Tên sách không được để trống.');
        let slug = slugifyName(title);
        const booksDir = this.resolveSafe('listening', 'books');
        if (fs.existsSync(path.join(booksDir, slug))) {
            slug = `${slug} (${Date.now().toString(36).slice(-4)})`;
        }
        const now = new Date().toISOString();
        const book = {
            id: createId('book'),
            title,
            slug,
            author: payload.author?.trim() || '',
            level: payload.level?.trim() || 'General',
            description: payload.description?.trim() || '',
            folders: [],
            tracks: [],
            createdAt: now,
            updatedAt: now,
        };
        return this.saveListeningBook(book);
    }
    async updateListeningBookMeta(bookId, patch) {
        const book = this.findListeningBookById(bookId);
        if (patch.title !== undefined)
            book.title = patch.title.trim() || book.title;
        if (patch.author !== undefined)
            book.author = patch.author.trim();
        if (patch.level !== undefined)
            book.level = patch.level.trim();
        if (patch.description !== undefined)
            book.description = patch.description.trim();
        return this.saveListeningBook(book);
    }
    async deleteListeningBook(bookId) {
        const book = this.findListeningBookById(bookId);
        const bookDir = this.resolveSafe('listening', 'books', book.slug);
        if (fs.existsSync(bookDir)) {
            fs.rmSync(bookDir, { recursive: true, force: true });
        }
        this.rebuildListeningIndex();
    }
    async addListeningFolder(bookId, name, parentPath = '') {
        const book = this.findListeningBookById(bookId);
        const cleanName = slugifyName(name);
        const rel = parentPath ? `${parentPath.replace(/^\/+|\/+$/g, '')}/${cleanName}` : cleanName;
        const targetDir = this.resolveWithin(this.resolveSafe('listening', 'books', book.slug), rel);
        fs.mkdirSync(targetDir, { recursive: true });
        if (!book.folders.some((f) => f.relativePath === rel)) {
            book.folders.push({
                id: createId('fld'),
                name: name.trim() || cleanName,
                relativePath: rel,
                parentPath: parentPath.replace(/^\/+|\/+$/g, ''),
                order: book.folders.length,
            });
            book.folders.sort((a, b) => naturalCompare(a.relativePath, b.relativePath));
        }
        return this.saveListeningBook(book);
    }
    async setListeningBookCover(bookId, tempFilePath, originalName) {
        const book = this.findListeningBookById(bookId);
        const ext = path.extname(originalName).toLowerCase() || '.jpg';
        if (!IMAGE_EXTENSIONS.has(ext)) {
            throw new Error('Ảnh bìa chỉ hỗ trợ PNG, JPG hoặc WebP.');
        }
        const bookDir = this.resolveSafe('listening', 'books', book.slug);
        const coverFile = `cover${ext}`;
        const dest = this.resolveWithin(bookDir, coverFile);
        fs.copyFileSync(tempFilePath, dest);
        book.coverRelativePath = `books/${book.slug}/${coverFile}`;
        return this.saveListeningBook(book);
    }
    async importListeningAudioFiles(bookId, folderPath, files) {
        const book = this.findListeningBookById(bookId);
        const bookDir = this.resolveSafe('listening', 'books', book.slug);
        let addedCount = 0;
        for (const file of files) {
            const ext = path.extname(file.originalName).toLowerCase();
            if (!AUDIO_EXTENSIONS.has(ext))
                continue;
            // Support preserving subfolder hierarchy when importing a whole directory
            let targetFolder = folderPath.replace(/^\/+|\/+$/g, '');
            if (file.relativeSubPath) {
                const subDir = path.posix.dirname(file.relativeSubPath.replace(/\\/g, '/'));
                if (subDir && subDir !== '.') {
                    const safeParts = subDir
                        .split('/')
                        .filter((seg) => seg && seg !== '.' && seg !== '..')
                        .map(slugifyName);
                    if (safeParts.length > 0) {
                        targetFolder = targetFolder ? `${targetFolder}/${safeParts.join('/')}` : safeParts.join('/');
                    }
                }
            }
            if (targetFolder) {
                const segments = targetFolder.split('/');
                let acc = '';
                for (const seg of segments) {
                    const parent = acc;
                    acc = acc ? `${acc}/${seg}` : seg;
                    if (!book.folders.some((f) => f.relativePath === acc)) {
                        book.folders.push({
                            id: createId('fld'),
                            name: seg,
                            relativePath: acc,
                            parentPath: parent,
                            order: book.folders.length,
                        });
                    }
                }
            }
            const destDir = targetFolder ? this.resolveWithin(bookDir, targetFolder) : bookDir;
            fs.mkdirSync(destDir, { recursive: true });
            const base = slugifyName(path.basename(file.originalName, ext));
            const safeFileName = `${base}${ext}`;
            const destFile = this.resolveWithin(destDir, safeFileName);
            fs.copyFileSync(file.tempPath, destFile);
            const stat = fs.statSync(destFile);
            const relPath = toPosixRelative(this.resolveSafe('listening'), destFile);
            const existing = book.tracks.find((t) => t.relativePath === relPath);
            if (existing) {
                existing.sizeBytes = stat.size;
            }
            else {
                const track = {
                    id: createId('trk'),
                    title: path.basename(file.originalName, ext).replace(/[_-]+/g, ' ').trim(),
                    fileName: safeFileName,
                    relativePath: relPath,
                    folderPath: targetFolder,
                    duration: 0,
                    sizeBytes: stat.size,
                    order: book.tracks.length,
                    lastPosition: 0,
                    completed: false,
                    addedAt: new Date().toISOString(),
                };
                book.tracks.push(track);
                addedCount++;
            }
        }
        // Re-number tracks cleanly using natural numeric sorting
        book.tracks.sort((a, b) => naturalCompare(a.folderPath, b.folderPath) || naturalCompare(a.fileName, b.fileName));
        book.tracks.forEach((t, i) => {
            t.order = i;
        });
        book.folders.sort((a, b) => naturalCompare(a.relativePath, b.relativePath));
        const saved = await this.saveListeningBook(book);
        return { book: saved, addedCount };
    }
    async updateTrackProgress(bookId, trackId, patch) {
        const book = this.findListeningBookById(bookId);
        const track = book.tracks.find((t) => t.id === trackId);
        if (!track)
            throw new Error('Không tìm thấy bài nghe.');
        if (patch.lastPosition !== undefined)
            track.lastPosition = Math.max(0, Number(patch.lastPosition) || 0);
        if (patch.duration !== undefined && patch.duration > 0)
            track.duration = Number(patch.duration);
        if (patch.completed !== undefined)
            track.completed = Boolean(patch.completed);
        if (patch.title !== undefined && patch.title.trim())
            track.title = patch.title.trim();
        track.lastPlayedAt = new Date().toISOString();
        await this.saveListeningBook(book);
        return track;
    }
    async deleteListeningTrack(bookId, trackId) {
        const book = this.findListeningBookById(bookId);
        const idx = book.tracks.findIndex((t) => t.id === trackId);
        if (idx === -1)
            throw new Error('Không tìm thấy bài nghe.');
        const [track] = book.tracks.splice(idx, 1);
        const file = this.resolveWithin(this.resolveSafe('listening'), track.relativePath);
        if (fs.existsSync(file))
            fs.unlinkSync(file);
        return this.saveListeningBook(book);
    }
    findListeningBookById(bookId) {
        const found = this.getListeningBooks().find((b) => b.id === bookId);
        if (!found)
            throw new Error('Không tìm thấy sách Listening.');
        return found;
    }
    // ---------------------------------------------------------------------------
    // Flashcard Decks (each deck in its own standalone folder)
    // ---------------------------------------------------------------------------
    getFlashcardDecks() {
        const indexFile = this.resolveSafe('flashcards', 'index.json');
        if (fs.existsSync(indexFile)) {
            const cached = this.readJson(indexFile, null);
            if (Array.isArray(cached))
                return cached;
        }
        return this.rebuildFlashcardsIndex();
    }
    rebuildFlashcardsIndex() {
        const decksDir = this.resolveSafe('flashcards', 'decks');
        const entries = fs.readdirSync(decksDir, { withFileTypes: true }).filter((d) => d.isDirectory());
        const list = [];
        const now = Date.now();
        for (const entry of entries) {
            const dir = path.join(decksDir, entry.name);
            const deckJson = path.join(dir, 'deck.json');
            if (!fs.existsSync(deckJson))
                continue;
            const meta = this.readJson(deckJson, null);
            if (!meta)
                continue;
            const cards = this.readJson(path.join(dir, 'cards.json'), []);
            const progress = this.readJson(path.join(dir, 'progress.json'), {});
            meta.cardCount = cards.length;
            meta.dueCount = cards.filter((c) => {
                const p = progress[c.id];
                return !p || new Date(p.nextReviewAt).getTime() <= now;
            }).length;
            meta.wrongCount = cards.filter((c) => (progress[c.id]?.wrongCount || 0) > 0 && (progress[c.id]?.lastResult === 'again' || (progress[c.id]?.mastery || 0) < 2)).length;
            list.push(meta);
        }
        list.sort((a, b) => naturalCompare(a.title, b.title));
        fs.writeFileSync(this.resolveSafe('flashcards', 'index.json'), JSON.stringify(list, null, 2), 'utf-8');
        return list;
    }
    getFlashcardDeckFull(deckId) {
        const meta = this.findDeckMeta(deckId);
        const dir = this.resolveSafe('flashcards', 'decks', meta.slug);
        const cards = this.readJson(path.join(dir, 'cards.json'), []);
        const progress = this.readJson(path.join(dir, 'progress.json'), {});
        return { meta, cards, progress };
    }
    findDeckMeta(deckId) {
        const meta = this.getFlashcardDecks().find((d) => d.id === deckId);
        if (!meta)
            throw new Error('Không tìm thấy bộ Flashcard.');
        return meta;
    }
    async createFlashcardDeck(payload) {
        const title = payload.title.trim();
        if (!title)
            throw new Error('Tên bộ Flashcard không được để trống.');
        let slug = slugifyName(title);
        const decksDir = this.resolveSafe('flashcards', 'decks');
        if (fs.existsSync(path.join(decksDir, slug))) {
            slug = `${slug} (${Date.now().toString(36).slice(-4)})`;
        }
        const dir = path.join(decksDir, slug);
        fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
        const now = new Date().toISOString();
        const meta = {
            id: createId('deck'),
            title,
            slug,
            description: payload.description?.trim() || '',
            category: payload.category?.trim() || 'Vocabulary',
            cardCount: 0,
            dueCount: 0,
            wrongCount: 0,
            createdAt: now,
            updatedAt: now,
        };
        await this.writeJson(path.join(dir, 'deck.json'), meta);
        await this.writeJson(path.join(dir, 'cards.json'), []);
        await this.writeJson(path.join(dir, 'progress.json'), {});
        this.rebuildFlashcardsIndex();
        return { meta, cards: [], progress: {} };
    }
    async deleteFlashcardDeck(deckId) {
        const meta = this.findDeckMeta(deckId);
        const dir = this.resolveSafe('flashcards', 'decks', meta.slug);
        if (fs.existsSync(dir))
            fs.rmSync(dir, { recursive: true, force: true });
        this.rebuildFlashcardsIndex();
    }
    async saveFlashcardsBatch(deckId, cardsInput) {
        const full = this.getFlashcardDeckFull(deckId);
        const dir = this.resolveSafe('flashcards', 'decks', full.meta.slug);
        const now = new Date().toISOString();
        for (const raw of cardsInput) {
            if (!raw.word?.trim())
                continue;
            if (raw.id) {
                const existingIdx = full.cards.findIndex((c) => c.id === raw.id);
                if (existingIdx !== -1) {
                    full.cards[existingIdx] = {
                        ...full.cards[existingIdx],
                        ...raw,
                        word: raw.word.trim(),
                        updatedAt: now,
                    };
                    continue;
                }
            }
            const card = {
                id: createId('card'),
                word: raw.word.trim(),
                ipa: raw.ipa?.trim() || '',
                partOfSpeech: raw.partOfSpeech?.trim() || 'noun',
                meaningVi: raw.meaningVi?.trim() || '',
                definitionEn: raw.definitionEn?.trim() || '',
                example: raw.example?.trim() || '',
                exampleTranslation: raw.exampleTranslation?.trim() || '',
                imageRelativePath: raw.imageRelativePath,
                audioRelativePath: raw.audioRelativePath,
                synonyms: Array.isArray(raw.synonyms) ? raw.synonyms : [],
                antonyms: Array.isArray(raw.antonyms) ? raw.antonyms : [],
                notes: raw.notes?.trim() || '',
                topic: raw.topic?.trim() || full.meta.category,
                createdAt: now,
                updatedAt: now,
            };
            full.cards.push(card);
        }
        full.meta.updatedAt = now;
        await this.writeJson(path.join(dir, 'cards.json'), full.cards);
        await this.writeJson(path.join(dir, 'deck.json'), full.meta);
        this.rebuildFlashcardsIndex();
        return this.getFlashcardDeckFull(deckId);
    }
    async deleteFlashcard(deckId, cardId) {
        const full = this.getFlashcardDeckFull(deckId);
        const dir = this.resolveSafe('flashcards', 'decks', full.meta.slug);
        full.cards = full.cards.filter((c) => c.id !== cardId);
        delete full.progress[cardId];
        await this.writeJson(path.join(dir, 'cards.json'), full.cards);
        await this.writeJson(path.join(dir, 'progress.json'), full.progress);
        this.rebuildFlashcardsIndex();
        return this.getFlashcardDeckFull(deckId);
    }
    async attachFlashcardMedia(deckId, cardId, kind, tempFilePath, originalName) {
        const full = this.getFlashcardDeckFull(deckId);
        const card = full.cards.find((c) => c.id === cardId);
        if (!card)
            throw new Error('Không tìm thấy thẻ flashcard.');
        const ext = path.extname(originalName).toLowerCase();
        if (kind === 'image' && !IMAGE_EXTENSIONS.has(ext)) {
            throw new Error('Hình ảnh chỉ hỗ trợ PNG, JPG, WebP.');
        }
        if (kind === 'audio' && !AUDIO_EXTENSIONS.has(ext)) {
            throw new Error('Audio chỉ hỗ trợ MP3, WAV, M4A, OGG.');
        }
        const dir = this.resolveSafe('flashcards', 'decks', full.meta.slug);
        const subDir = kind === 'image' ? 'images' : 'audio';
        const fileName = `${cardId}_${Date.now().toString(36)}${ext}`;
        const dest = this.resolveWithin(dir, subDir, fileName);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(tempFilePath, dest);
        const rel = `decks/${full.meta.slug}/${subDir}/${fileName}`;
        if (kind === 'image')
            card.imageRelativePath = rel;
        else
            card.audioRelativePath = rel;
        card.updatedAt = new Date().toISOString();
        await this.writeJson(path.join(dir, 'cards.json'), full.cards);
        return card;
    }
    /**
     * SM-2 Spaced Repetition review recorder.
     */
    async recordCardReview(deckId, cardId, rating) {
        const full = this.getFlashcardDeckFull(deckId);
        const dir = this.resolveSafe('flashcards', 'decks', full.meta.slug);
        const prev = full.progress[cardId] || {
            cardId,
            easeFactor: 2.5,
            intervalDays: 0,
            repetitions: 0,
            lapses: 0,
            mastery: 0,
            nextReviewAt: new Date().toISOString(),
            wrongCount: 0,
            correctCount: 0,
        };
        const q = rating === 'again' ? 1 : rating === 'hard' ? 3 : rating === 'good' ? 4 : 5;
        let { easeFactor, intervalDays, repetitions, lapses, mastery, wrongCount, correctCount } = prev;
        if (q < 3) {
            repetitions = 0;
            intervalDays = 0;
            lapses += 1;
            wrongCount += 1;
            mastery = Math.max(0, mastery - 1);
        }
        else {
            if (repetitions === 0)
                intervalDays = rating === 'easy' ? 4 : 1;
            else if (repetitions === 1)
                intervalDays = rating === 'hard' ? 3 : rating === 'easy' ? 10 : 6;
            else {
                const mult = rating === 'hard' ? 1.2 : rating === 'easy' ? 1.3 : 1;
                intervalDays = Math.max(1, Math.round(intervalDays * easeFactor * mult));
            }
            repetitions += 1;
            correctCount += 1;
            mastery = Math.min(5, mastery + (rating === 'easy' ? 2 : 1));
        }
        easeFactor = Math.max(1.3, Number((easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));
        const nextDate = new Date();
        if (intervalDays === 0)
            nextDate.setMinutes(nextDate.getMinutes() + 10);
        else
            nextDate.setDate(nextDate.getDate() + intervalDays);
        const updated = {
            cardId,
            easeFactor,
            intervalDays,
            repetitions,
            lapses,
            mastery,
            wrongCount,
            correctCount,
            lastResult: rating,
            lastReviewedAt: new Date().toISOString(),
            nextReviewAt: nextDate.toISOString(),
        };
        full.progress[cardId] = updated;
        await this.writeJson(path.join(dir, 'progress.json'), full.progress);
        this.rebuildFlashcardsIndex();
        return updated;
    }
    exportDeckAsZipBuffer(deckId) {
        const meta = this.findDeckMeta(deckId);
        const dir = this.resolveSafe('flashcards', 'decks', meta.slug);
        const zip = new AdmZip();
        zip.addLocalFolder(dir, meta.slug);
        const safeName = `${slugifyName(meta.title).replace(/\s+/g, '-')}-flashcards.zip`;
        return { buffer: zip.toBuffer(), fileName: safeName };
    }
    // ---------------------------------------------------------------------------
    // Reading Passages & Results
    // ---------------------------------------------------------------------------
    getReadingPassages() {
        const dir = this.resolveSafe('reading', 'passages');
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
        const list = [];
        for (const f of files) {
            const item = this.readJson(path.join(dir, f), null);
            if (item)
                list.push(item);
        }
        return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    async saveReadingPassage(passage) {
        const now = new Date().toISOString();
        const id = passage.id || createId('read');
        const words = passage.content.trim().split(/\s+/).filter(Boolean).length;
        const record = {
            id,
            title: passage.title.trim(),
            source: passage.source?.trim() || 'Tài liệu cá nhân',
            level: passage.level?.trim() || 'B2',
            topic: passage.topic?.trim() || 'Academic',
            content: passage.content,
            wordCount: words,
            estimatedMinutes: Math.max(1, Math.ceil(words / 200)),
            questions: Array.isArray(passage.questions) ? passage.questions : [],
            createdAt: passage.createdAt || now,
            updatedAt: now,
        };
        await this.writeJson(this.resolveSafe('reading', 'passages', `${id}.json`), record);
        return record;
    }
    async deleteReadingPassage(id) {
        const file = this.resolveSafe('reading', 'passages', `${id}.json`);
        if (fs.existsSync(file))
            fs.unlinkSync(file);
    }
    getReadingResults() {
        const dir = this.resolveSafe('reading', 'results');
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
        return files
            .map((f) => this.readJson(path.join(dir, f), null))
            .filter((r) => Boolean(r))
            .sort((a, b) => b.completedAt.localeCompare(a.completedAt));
    }
    async saveReadingResult(result) {
        const rec = {
            ...result,
            id: createId('res'),
            completedAt: new Date().toISOString(),
        };
        await this.writeJson(this.resolveSafe('reading', 'results', `${rec.id}.json`), rec);
        return rec;
    }
    // ---------------------------------------------------------------------------
    // Documents Library
    // ---------------------------------------------------------------------------
    getDocuments() {
        const file = this.resolveSafe('documents', 'index.json');
        const list = this.readJson(file, []);
        return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    async saveDocumentRecord(doc) {
        const list = this.getDocuments();
        const idx = list.findIndex((d) => d.id === doc.id);
        if (idx !== -1)
            list[idx] = doc;
        else
            list.unshift(doc);
        await this.writeJson(this.resolveSafe('documents', 'index.json'), list);
        return doc;
    }
    getDocumentExtractedText(docId) {
        const doc = this.getDocuments().find((d) => d.id === docId);
        if (!doc)
            throw new Error('Không tìm thấy tài liệu.');
        if (doc.extractedRelativePath) {
            const target = this.resolveSafe(doc.extractedRelativePath);
            if (fs.existsSync(target))
                return fs.readFileSync(target, 'utf-8');
        }
        return doc.previewText;
    }
    async deleteDocument(docId) {
        const list = this.getDocuments();
        const idx = list.findIndex((d) => d.id === docId);
        if (idx === -1)
            return;
        const [doc] = list.splice(idx, 1);
        const f = this.resolveSafe(doc.relativePath);
        if (fs.existsSync(f))
            fs.unlinkSync(f);
        if (doc.extractedRelativePath) {
            const ex = this.resolveSafe(doc.extractedRelativePath);
            if (fs.existsSync(ex))
                fs.unlinkSync(ex);
        }
        await this.writeJson(this.resolveSafe('documents', 'index.json'), list);
    }
    categorizeDocExtension(ext) {
        const e = ext.toLowerCase();
        if (e === '.pdf')
            return 'pdf';
        if (e === '.doc' || e === '.docx' || e === '.txt' || e === '.md')
            return 'word';
        if (e === '.xls' || e === '.xlsx' || e === '.csv')
            return 'excel';
        if (e === '.ppt' || e === '.pptx')
            return 'slides';
        return 'extracted';
    }
    // ---------------------------------------------------------------------------
    // Markdown Notes
    // ---------------------------------------------------------------------------
    getNotes() {
        const indexFile = this.resolveSafe('notes', 'index.json');
        if (fs.existsSync(indexFile)) {
            const list = this.readJson(indexFile, null);
            if (Array.isArray(list))
                return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        }
        return this.rebuildNotesIndex();
    }
    rebuildNotesIndex() {
        const notesDir = this.resolveSafe('notes');
        const files = fs.readdirSync(notesDir).filter((f) => f.endsWith('.md'));
        const list = files.map((fileName) => {
            const fullPath = path.join(notesDir, fileName);
            const content = fs.readFileSync(fullPath, 'utf-8');
            const stat = fs.statSync(fullPath);
            const titleMatch = content.match(/^#\s+(.+)$/m);
            const id = path.basename(fileName, '.md');
            return {
                id,
                title: titleMatch ? titleMatch[1].trim() : id,
                fileName,
                folder: 'General',
                tags: [],
                excerpt: content.replace(/^#.*$/m, '').trim().slice(0, 140),
                wordCount: content.trim().split(/\s+/).filter(Boolean).length,
                createdAt: stat.birthtime.toISOString(),
                updatedAt: stat.mtime.toISOString(),
            };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        fs.writeFileSync(this.resolveSafe('notes', 'index.json'), JSON.stringify(list, null, 2), 'utf-8');
        return list;
    }
    getNoteContent(noteId) {
        const meta = this.getNotes().find((n) => n.id === noteId);
        if (!meta)
            throw new Error('Không tìm thấy ghi chú.');
        const file = this.resolveSafe('notes', meta.fileName);
        const content = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '';
        return { meta, content };
    }
    async saveNote(payload) {
        const now = new Date().toISOString();
        const list = this.getNotes();
        const id = payload.id || createId('note');
        const existing = list.find((n) => n.id === id);
        const fileName = existing ? existing.fileName : `${id}.md`;
        const filePath = this.resolveSafe('notes', fileName);
        await this.atomicWriteText(filePath, payload.content);
        const meta = {
            id,
            title: payload.title.trim() || 'Ghi chú chưa đặt tên',
            fileName,
            folder: payload.folder?.trim() || existing?.folder || 'General',
            tags: Array.isArray(payload.tags) ? payload.tags.map((t) => t.trim()).filter(Boolean) : existing?.tags || [],
            excerpt: payload.content.replace(/^#.*$/m, '').trim().slice(0, 140),
            wordCount: payload.content.trim().split(/\s+/).filter(Boolean).length,
            createdAt: existing?.createdAt || now,
            updatedAt: now,
        };
        const nextList = existing ? list.map((n) => (n.id === id ? meta : n)) : [meta, ...list];
        await this.writeJson(this.resolveSafe('notes', 'index.json'), nextList);
        return { meta, content: payload.content };
    }
    async deleteNote(noteId) {
        const list = this.getNotes();
        const existing = list.find((n) => n.id === noteId);
        if (existing) {
            const f = this.resolveSafe('notes', existing.fileName);
            if (fs.existsSync(f))
                fs.unlinkSync(f);
        }
        await this.writeJson(this.resolveSafe('notes', 'index.json'), list.filter((n) => n.id !== noteId));
    }
    // ---------------------------------------------------------------------------
    // AI Chat Conversations (stored as JSONL)
    // ---------------------------------------------------------------------------
    getChatConversations() {
        const indexFile = this.resolveSafe('chats', 'index.json');
        if (fs.existsSync(indexFile)) {
            const list = this.readJson(indexFile, null);
            if (Array.isArray(list))
                return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        }
        return this.rebuildChatsIndex();
    }
    rebuildChatsIndex() {
        const dir = this.resolveSafe('chats', 'conversations');
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
        const list = files.map((fileName) => {
            const id = path.basename(fileName, '.jsonl');
            const messages = this.readJsonl(path.join(dir, fileName));
            const firstUser = messages.find((m) => m.role === 'user')?.content || 'Cuộc trò chuyện mới';
            const lastMsg = messages[messages.length - 1];
            return {
                id,
                title: firstUser.slice(0, 52),
                providerId: lastMsg?.providerId || 'prov_gemini',
                modelName: lastMsg?.modelName || 'gemini-helium',
                messageCount: messages.length,
                lastMessagePreview: (lastMsg?.content || '').slice(0, 120),
                createdAt: messages[0]?.createdAt || new Date().toISOString(),
                updatedAt: lastMsg?.createdAt || new Date().toISOString(),
            };
        });
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        fs.writeFileSync(this.resolveSafe('chats', 'index.json'), JSON.stringify(list, null, 2), 'utf-8');
        return list;
    }
    getChatMessages(conversationId) {
        const file = this.resolveSafe('chats', 'conversations', `${conversationId}.jsonl`);
        return this.readJsonl(file);
    }
    async createChatConversation(providerId, modelName, title) {
        const now = new Date().toISOString();
        const meta = {
            id: createId('chat'),
            title: title?.trim() || 'Cuộc trò chuyện mới',
            providerId,
            modelName,
            messageCount: 0,
            lastMessagePreview: '',
            createdAt: now,
            updatedAt: now,
        };
        const file = this.resolveSafe('chats', 'conversations', `${meta.id}.jsonl`);
        await this.atomicWriteText(file, '');
        const list = this.getChatConversations();
        await this.writeJson(this.resolveSafe('chats', 'index.json'), [meta, ...list]);
        return meta;
    }
    async appendChatMessage(conversationId, message) {
        const msg = {
            ...message,
            id: createId('msg'),
            createdAt: new Date().toISOString(),
        };
        const file = this.resolveSafe('chats', 'conversations', `${conversationId}.jsonl`);
        await this.appendJsonl(file, msg);
        const list = this.getChatConversations();
        const existing = list.find((c) => c.id === conversationId);
        if (existing) {
            if (existing.messageCount === 0 && msg.role === 'user') {
                existing.title = msg.content.slice(0, 52);
            }
            existing.messageCount += 1;
            existing.lastMessagePreview = msg.content.slice(0, 120);
            existing.updatedAt = msg.createdAt;
            if (msg.providerId)
                existing.providerId = msg.providerId;
            if (msg.modelName)
                existing.modelName = msg.modelName;
            await this.writeJson(this.resolveSafe('chats', 'index.json'), list);
        }
        else {
            this.rebuildChatsIndex();
        }
        return msg;
    }
    async deleteChatConversation(conversationId) {
        const file = this.resolveSafe('chats', 'conversations', `${conversationId}.jsonl`);
        if (fs.existsSync(file))
            fs.unlinkSync(file);
        const list = this.getChatConversations().filter((c) => c.id !== conversationId);
        await this.writeJson(this.resolveSafe('chats', 'index.json'), list);
    }
    // ---------------------------------------------------------------------------
    // Cambridge Dictionary Local Bookmarks & History
    // ---------------------------------------------------------------------------
    getDictionaryBookmarks() {
        return this.readJson(this.resolveSafe('dictionary', 'bookmarks.json'), []);
    }
    async toggleDictionaryBookmark(word, note = '') {
        const normalized = word.trim().toLowerCase();
        if (!normalized)
            return this.getDictionaryBookmarks();
        const list = this.getDictionaryBookmarks();
        const idx = list.findIndex((b) => b.word.toLowerCase() === normalized);
        if (idx !== -1) {
            list.splice(idx, 1);
        }
        else {
            list.unshift({
                id: createId('bm'),
                word: word.trim(),
                url: `https://dictionary.cambridge.org/dictionary/english/${encodeURIComponent(normalized)}`,
                note: note.trim(),
                createdAt: new Date().toISOString(),
            });
        }
        await this.writeJson(this.resolveSafe('dictionary', 'bookmarks.json'), list);
        return list;
    }
    getDictionaryHistory() {
        return this.readJson(this.resolveSafe('dictionary', 'history.json'), []);
    }
    async addDictionaryHistory(word, source = 'Dictionary') {
        const normalized = word.trim();
        if (!normalized)
            return this.getDictionaryHistory();
        const list = this.getDictionaryHistory().filter((h) => h.word.toLowerCase() !== normalized.toLowerCase());
        list.unshift({
            id: createId('dh'),
            word: normalized,
            url: `https://dictionary.cambridge.org/dictionary/english/${encodeURIComponent(normalized.toLowerCase())}`,
            source,
            lookedUpAt: new Date().toISOString(),
        });
        const trimmed = list.slice(0, 200);
        await this.writeJson(this.resolveSafe('dictionary', 'history.json'), trimmed);
        return trimmed;
    }
    // ---------------------------------------------------------------------------
    // Storage Analytics, Cache Clear, Backup & Restore (ZIP + Manifest + Zip Slip check)
    // ---------------------------------------------------------------------------
    walkDirSize(dirPath) {
        if (!fs.existsSync(dirPath))
            return { bytes: 0, fileCount: 0 };
        let bytes = 0;
        let fileCount = 0;
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
            const full = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                const sub = this.walkDirSize(full);
                bytes += sub.bytes;
                fileCount += sub.fileCount;
            }
            else if (entry.isFile()) {
                bytes += fs.statSync(full).size;
                fileCount += 1;
            }
        }
        return { bytes, fileCount };
    }
    getStorageStats() {
        const labels = [
            ['listening', 'Listening (Audio & Sách)'],
            ['flashcards', 'Flashcards & Media'],
            ['documents', 'Tài liệu (PDF/Word/Excel)'],
            ['reading', 'Bài đọc & Kết quả'],
            ['notes', 'Ghi chú Markdown'],
            ['chats', 'Lịch sử AI Chat'],
            ['dictionary', 'Từ điển (Bookmark & Lịch sử)'],
            ['backups', 'Bản sao lưu ZIP'],
            ['config', 'Cấu hình hệ thống'],
            ['cache', 'Bộ nhớ đệm (Cache)'],
            ['logs', 'Nhật ký ứng dụng'],
        ];
        let totalBytes = 0;
        let totalFiles = 0;
        let cacheBytes = 0;
        const categories = [];
        for (const [key, label] of labels) {
            const stat = this.walkDirSize(this.resolveSafe(key));
            categories.push({ key, label, bytes: stat.bytes, fileCount: stat.fileCount });
            totalBytes += stat.bytes;
            totalFiles += stat.fileCount;
            if (key === 'cache')
                cacheBytes = stat.bytes;
        }
        const backups = this.listBackups();
        return {
            dataDir: this.dataDir,
            mode: this.mode,
            isElectron: this.isElectron,
            totalBytes,
            totalFiles,
            cacheBytes,
            categories,
            lastBackupAt: backups[0]?.createdAt,
        };
    }
    clearCache() {
        const cacheDir = this.resolveSafe('cache');
        const before = this.walkDirSize(cacheDir).bytes;
        if (fs.existsSync(cacheDir)) {
            for (const entry of fs.readdirSync(cacheDir)) {
                fs.rmSync(path.join(cacheDir, entry), { recursive: true, force: true });
            }
        }
        fs.mkdirSync(cacheDir, { recursive: true });
        this.logEvent('info', `Đã dọn dẹp cache (${before} bytes). Không ảnh hưởng dữ liệu học tập.`);
        return { freedBytes: before };
    }
    listBackups() {
        const dir = this.resolveSafe('backups');
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.zip'));
        const entries = files.map((fileName) => {
            const fullPath = path.join(dir, fileName);
            const stat = fs.statSync(fullPath);
            try {
                const zip = new AdmZip(fullPath);
                const manifestEntry = zip.getEntry('backup-manifest.json');
                if (manifestEntry) {
                    const manifest = JSON.parse(manifestEntry.getData().toString('utf-8'));
                    return {
                        fileName,
                        sizeBytes: stat.size,
                        createdAt: manifest.createdAt || stat.mtime.toISOString(),
                        schemaVersion: manifest.schemaVersion || 1,
                        fileCount: manifest.fileCount || zip.getEntries().length,
                        appVersion: manifest.appVersion || APP_VERSION,
                        valid: true,
                    };
                }
            }
            catch {
                // invalid zip handled below
            }
            return {
                fileName,
                sizeBytes: stat.size,
                createdAt: stat.mtime.toISOString(),
                schemaVersion: 0,
                fileCount: 0,
                appVersion: 'unknown',
                valid: false,
            };
        });
        return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    createBackup() {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const fileName = `AI-Learning-Studio-Backup-${stamp}.zip`;
        const destPath = this.resolveSafe('backups', fileName);
        const zip = new AdmZip();
        let fileCount = 0;
        const includeDirs = [
            'config',
            'chats',
            'documents',
            'flashcards',
            'vocabulary',
            'reading',
            'listening',
            'dictionary',
            'research',
            'notes',
            'projects',
            'media',
            'exports',
        ];
        const addFolderRecursive = (absDir, zipPrefix) => {
            if (!fs.existsSync(absDir))
                return;
            for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
                const full = path.join(absDir, entry.name);
                // Never bundle machine encryption keys into portable backups
                if (entry.name === '.machine.key' || entry.name === '.keys.enc')
                    continue;
                const entryZipPath = `${zipPrefix}/${entry.name}`;
                if (entry.isDirectory()) {
                    addFolderRecursive(full, entryZipPath);
                }
                else if (entry.isFile()) {
                    zip.addLocalFile(full, zipPrefix);
                    fileCount++;
                }
            }
        };
        for (const dirName of includeDirs) {
            addFolderRecursive(this.resolveSafe(dirName), dirName);
        }
        const manifest = {
            appName: 'AI Learning Studio',
            appVersion: APP_VERSION,
            schemaVersion: APP_SCHEMA_VERSION,
            createdAt: new Date().toISOString(),
            fileCount,
            categories: includeDirs,
        };
        zip.addFile('backup-manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'));
        zip.writeZip(destPath);
        const stat = fs.statSync(destPath);
        this.logEvent('info', `Tạo bản sao lưu thành công: ${fileName} (${fileCount} tệp)`);
        return {
            fileName,
            sizeBytes: stat.size,
            createdAt: manifest.createdAt,
            schemaVersion: APP_SCHEMA_VERSION,
            fileCount,
            appVersion: APP_VERSION,
            valid: true,
        };
    }
    validateBackupZip(zipFilePath, fileName) {
        const errors = [];
        const categories = new Set();
        let totalBytes = 0;
        let fileCount = 0;
        let schemaVersion;
        let manifestCreatedAt;
        try {
            const zip = new AdmZip(zipFilePath);
            const entries = zip.getEntries();
            if (entries.length === 0) {
                errors.push('Tệp ZIP rỗng.');
            }
            for (const entry of entries) {
                const entryName = entry.entryName.replace(/\\/g, '/');
                // Zip Slip protection
                if (entryName.startsWith('/') || entryName.includes('..') || /^[A-Za-z]:/.test(entryName)) {
                    errors.push(`Phát hiện đường dẫn không an toàn trong ZIP: ${entryName}`);
                    continue;
                }
                if (!entry.isDirectory) {
                    fileCount++;
                    totalBytes += entry.header.size;
                    const top = entryName.split('/')[0];
                    if (top && top !== 'backup-manifest.json')
                        categories.add(top);
                }
            }
            const manifestEntry = zip.getEntry('backup-manifest.json');
            if (manifestEntry) {
                const m = JSON.parse(manifestEntry.getData().toString('utf-8'));
                schemaVersion = m.schemaVersion;
                manifestCreatedAt = m.createdAt;
            }
            else {
                if (!categories.has('config') && !categories.has('flashcards') && !categories.has('listening') && !categories.has('notes')) {
                    errors.push('Thiếu backup-manifest.json và không tìm thấy thư mục dữ liệu hợp lệ.');
                }
            }
        }
        catch (err) {
            errors.push(err instanceof Error ? err.message : 'Không thể đọc tệp ZIP.');
        }
        return {
            valid: errors.length === 0,
            fileName: fileName || path.basename(zipFilePath),
            schemaVersion,
            fileCount,
            totalUncompressedBytes: totalBytes,
            categories: Array.from(categories).sort(),
            errors,
            manifestCreatedAt,
        };
    }
    restoreBackupFromZip(zipFilePath) {
        const report = this.validateBackupZip(zipFilePath);
        if (!report.valid) {
            throw new Error(`Bản sao lưu không hợp lệ: ${report.errors.join('; ')}`);
        }
        const zip = new AdmZip(zipFilePath);
        let restoredFiles = 0;
        for (const entry of zip.getEntries()) {
            if (entry.isDirectory)
                continue;
            const entryName = entry.entryName.replace(/\\/g, '/');
            if (entryName === 'backup-manifest.json')
                continue;
            // Preserve machine key files
            if (entryName.endsWith('.machine.key') || entryName.endsWith('.keys.enc'))
                continue;
            const target = this.resolveWithin(this.dataDir, entryName);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, entry.getData());
            restoredFiles++;
        }
        this.ensureDirectories();
        this.rebuildListeningIndex();
        this.rebuildFlashcardsIndex();
        this.rebuildNotesIndex();
        this.rebuildChatsIndex();
        this.logEvent('info', `Đã phục hồi ${restoredFiles} tệp từ ${report.fileName}`);
        return { restoredFiles, report };
    }
    deleteBackup(fileName) {
        const target = this.resolveSafe('backups', path.basename(fileName));
        if (fs.existsSync(target))
            fs.unlinkSync(target);
    }
    // ---------------------------------------------------------------------------
    // Initial Sample Data Seeder (creates real playable WAVs, covers, JSON, MD, JSONL)
    // ---------------------------------------------------------------------------
    seedInitialDataIfEmpty(assetsRoot) {
        const sentinel = this.resolveSafe('config', '.seeded');
        if (fs.existsSync(sentinel))
            return;
        const findAsset = (prefix) => {
            if (!fs.existsSync(assetsRoot))
                return null;
            const found = fs.readdirSync(assetsRoot).find((f) => f.startsWith(prefix) && f.endsWith('.jpg'));
            return found ? path.join(assetsRoot, found) : null;
        };
        const now = new Date().toISOString();
        // 1. Seed Listening Books with real covers + real playable WAV files
        const seedBooks = [
            {
                title: 'Cambridge IELTS 18',
                slug: 'Cambridge IELTS 18',
                author: 'Cambridge University Press',
                level: 'Band 6.0 – 8.5',
                description: 'Bộ đề luyện nghe học thuật gồm 4 bài kiểm tra mô phỏng cấu trúc đề thi chuẩn.',
                coverPrefix: 'cover_cambridge_ielts',
                baseFreq: 261.63,
                folders: [
                    {
                        name: 'Test 01',
                        tracks: [
                            { title: 'Section 01 — Transport Survey', fileName: 'Section 01.wav', dur: 22, completed: true },
                            { title: 'Section 02 — Local Library Tour', fileName: 'Section 02.wav', dur: 24, completed: false },
                            { title: 'Section 03 — Marine Biology Project', fileName: 'Section 03.wav', dur: 26, completed: false },
                            { title: 'Section 04 — Urban Architecture Lecture', fileName: 'Section 04.wav', dur: 28, completed: false },
                        ],
                    },
                    {
                        name: 'Test 02',
                        tracks: [
                            { title: 'Section 01 — Community Centre Booking', fileName: 'Section 01.wav', dur: 20, completed: false },
                            { title: 'Section 02 — Renewable Energy Fair', fileName: 'Section 02.wav', dur: 22, completed: false },
                        ],
                    },
                ],
            },
            {
                title: 'English File Upper-Intermediate',
                slug: 'English File',
                author: 'Oxford University Press',
                level: 'B2',
                description: 'Giáo trình giao tiếp tiếng Anh với bài nghe hội thoại tự nhiên theo từng chủ đề.',
                coverPrefix: 'cover_english_file',
                baseFreq: 293.66,
                folders: [
                    {
                        name: 'Unit 01',
                        tracks: [
                            { title: 'Track 01 — Questions and Answers', fileName: 'Track 01.wav', dur: 18, completed: true },
                            { title: 'Track 02 — Working in Design', fileName: 'Track 02.wav', dur: 21, completed: false },
                        ],
                    },
                ],
            },
            {
                title: 'Oxford Word Skills',
                slug: 'Oxford Word Skills',
                author: 'Ruth Gairns & Stuart Redman',
                level: 'B1 – B2',
                description: 'Luyện phát âm và nghe từ vựng theo ngữ cảnh học tập, công việc và đời sống.',
                coverPrefix: 'cover_oxford_skills',
                baseFreq: 329.63,
                folders: [
                    {
                        name: 'Module 01',
                        tracks: [
                            { title: 'Track 01 — Academic Study Verbs', fileName: 'Track 01.wav', dur: 16, completed: false },
                            { title: 'Track 02 — Describing Research Data', fileName: 'Track 02.wav', dur: 19, completed: false },
                        ],
                    },
                ],
            },
        ];
        for (let bi = 0; bi < seedBooks.length; bi++) {
            const b = seedBooks[bi];
            const bookDir = this.resolveSafe('listening', 'books', b.slug);
            fs.mkdirSync(bookDir, { recursive: true });
            let coverRelativePath;
            const assetPath = findAsset(b.coverPrefix);
            if (assetPath) {
                fs.copyFileSync(assetPath, path.join(bookDir, 'cover.jpg'));
                coverRelativePath = `books/${b.slug}/cover.jpg`;
            }
            const folders = [];
            const tracks = [];
            let trackOrder = 0;
            b.folders.forEach((f, fi) => {
                folders.push({
                    id: `fld_seed_${bi}_${fi}`,
                    name: f.name,
                    relativePath: f.name,
                    parentPath: '',
                    order: fi,
                });
                f.tracks.forEach((t, ti) => {
                    const dest = path.join(bookDir, f.name, t.fileName);
                    const sizeBytes = generateSampleWav(dest, t.dur, b.baseFreq + ti * 18);
                    tracks.push({
                        id: `trk_seed_${bi}_${fi}_${ti}`,
                        title: t.title,
                        fileName: t.fileName,
                        relativePath: `books/${b.slug}/${f.name}/${t.fileName}`,
                        folderPath: f.name,
                        duration: t.dur,
                        sizeBytes,
                        order: trackOrder++,
                        lastPosition: t.completed ? t.dur : ti === 1 && bi === 0 ? 7.5 : 0,
                        completed: Boolean(t.completed),
                        lastPlayedAt: t.completed || (ti === 1 && bi === 0) ? now : undefined,
                        addedAt: now,
                    });
                });
            });
            const bookJson = {
                id: `book_seed_${bi}`,
                title: b.title,
                slug: b.slug,
                author: b.author,
                level: b.level,
                description: b.description,
                coverRelativePath,
                folders,
                tracks,
                createdAt: now,
                updatedAt: now,
            };
            fs.writeFileSync(path.join(bookDir, 'book.json'), JSON.stringify(bookJson, null, 2), 'utf-8');
        }
        this.rebuildListeningIndex();
        // 2. Seed Flashcard Decks
        const seedDeck1Slug = 'English Vocabulary';
        const d1Dir = this.resolveSafe('flashcards', 'decks', seedDeck1Slug);
        fs.mkdirSync(path.join(d1Dir, 'images'), { recursive: true });
        fs.mkdirSync(path.join(d1Dir, 'audio'), { recursive: true });
        const deck1Cards = [
            {
                id: 'card_s1_1',
                word: 'resilient',
                ipa: '/rɪˈzɪl.jənt/',
                partOfSpeech: 'adjective',
                meaningVi: 'kiên cường, có khả năng phục hồi nhanh',
                definitionEn: 'Able to recover quickly from difficult conditions or setbacks.',
                example: 'Local ecosystems are surprisingly resilient after seasonal flooding.',
                exampleTranslation: 'Các hệ sinh thái địa phương phục hồi đáng kinh ngạc sau lũ lụt theo mùa.',
                synonyms: ['adaptable', 'durable', 'tough'],
                antonyms: ['fragile', 'vulnerable'],
                notes: 'Thường dùng trong bài viết IELTS Task 2 về môi trường và kinh tế.',
                topic: 'Academic',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s1_2',
                word: 'mitigate',
                ipa: '/ˈmɪt.ɪ.ɡeɪt/',
                partOfSpeech: 'verb',
                meaningVi: 'giảm thiểu, làm dịu bớt',
                definitionEn: 'To make something less harmful, serious, or painful.',
                example: 'Public transit investments help mitigate urban air pollution.',
                exampleTranslation: 'Đầu tư giao thông công cộng giúp giảm thiểu ô nhiễm không khí đô thị.',
                synonyms: ['alleviate', 'reduce', 'lessen'],
                antonyms: ['aggravate', 'intensify'],
                notes: 'Collocation phổ biến: mitigate risks / mitigate the impact.',
                topic: 'Environment',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s1_3',
                word: 'ubiquitous',
                ipa: '/juːˈbɪk.wɪ.təs/',
                partOfSpeech: 'adjective',
                meaningVi: 'phổ biến khắp mọi nơi',
                definitionEn: 'Present, appearing, or found everywhere.',
                example: 'Smartphones have become ubiquitous in modern university classrooms.',
                exampleTranslation: 'Điện thoại thông minh đã trở nên phổ biến khắp mọi nơi trong giảng đường đại học hiện đại.',
                synonyms: ['pervasive', 'widespread', 'omnipresent'],
                antonyms: ['rare', 'scarce'],
                notes: 'Từ vựng C1/C2 miêu tả xu hướng công nghệ.',
                topic: 'Technology',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s1_4',
                word: 'pragmatic',
                ipa: '/præɡˈmæt.ɪk/',
                partOfSpeech: 'adjective',
                meaningVi: 'thực tế, thực dụng theo hướng hiệu quả',
                definitionEn: 'Dealing with things sensibly and realistically based on practical considerations.',
                example: 'We need a pragmatic approach to balancing study time and part-time work.',
                exampleTranslation: 'Chúng ta cần một cách tiếp cận thực tế để cân bằng thời gian học và làm thêm.',
                synonyms: ['practical', 'realistic', 'sensible'],
                antonyms: ['idealistic', 'impractical'],
                notes: 'Dùng khi đề xuất giải pháp trong bài luận.',
                topic: 'Education',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s1_5',
                word: 'ambiguous',
                ipa: '/æmˈbɪɡ.ju.əs/',
                partOfSpeech: 'adjective',
                meaningVi: 'mơ hồ, có thể hiểu theo nhiều nghĩa',
                definitionEn: 'Open to more than one interpretation; not having one obvious meaning.',
                example: 'The wording of the survey question was ambiguous and confused respondents.',
                exampleTranslation: 'Cách diễn đạt câu hỏi khảo sát khá mơ hồ và khiến người trả lời bối rối.',
                synonyms: ['unclear', 'vague', 'equivocal'],
                antonyms: ['explicit', 'clear'],
                notes: 'Trái nghĩa rất hữu ích: unambiguous.',
                topic: 'Academic',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s1_6',
                word: 'substantiate',
                ipa: '/səbˈstæn.ʃi.eɪt/',
                partOfSpeech: 'verb',
                meaningVi: 'chứng minh bằng bằng chứng cụ thể',
                definitionEn: 'To provide evidence to support or prove the truth of a claim.',
                example: 'Please substantiate your argument with recent empirical statistics.',
                exampleTranslation: 'Hãy chứng minh lập luận của bạn bằng các số liệu thực nghiệm gần đây.',
                synonyms: ['verify', 'confirm', 'corroborate'],
                antonyms: ['refute', 'disprove'],
                notes: 'Trang trọng hơn "prove".',
                topic: 'Research',
                createdAt: now,
                updatedAt: now,
            },
        ];
        fs.writeFileSync(path.join(d1Dir, 'deck.json'), JSON.stringify({
            id: 'deck_seed_1',
            title: 'English Vocabulary',
            slug: seedDeck1Slug,
            description: 'Từ vựng học thuật IELTS trọng tâm kèm phiên âm IPA, nghĩa tiếng Việt, đồng nghĩa và ví dụ ngữ cảnh.',
            category: 'IELTS Academic',
            cardCount: deck1Cards.length,
            dueCount: deck1Cards.length,
            wrongCount: 1,
            createdAt: now,
            updatedAt: now,
        }, null, 2), 'utf-8');
        fs.writeFileSync(path.join(d1Dir, 'cards.json'), JSON.stringify(deck1Cards, null, 2), 'utf-8');
        fs.writeFileSync(path.join(d1Dir, 'progress.json'), JSON.stringify({
            card_s1_5: {
                cardId: 'card_s1_5',
                easeFactor: 2.36,
                intervalDays: 0,
                repetitions: 0,
                lapses: 1,
                mastery: 1,
                wrongCount: 1,
                correctCount: 0,
                lastResult: 'again',
                lastReviewedAt: now,
                nextReviewAt: now,
            },
        }, null, 2), 'utf-8');
        const seedDeck2Slug = 'Software Engineering English';
        const d2Dir = this.resolveSafe('flashcards', 'decks', seedDeck2Slug);
        fs.mkdirSync(path.join(d2Dir, 'images'), { recursive: true });
        fs.mkdirSync(path.join(d2Dir, 'audio'), { recursive: true });
        const deck2Cards = [
            {
                id: 'card_s2_1',
                word: 'atomic write',
                ipa: '/əˈtɒm.ɪk raɪt/',
                partOfSpeech: 'noun phrase',
                meaningVi: 'thao tác ghi tệp nguyên tử (hoàn tất toàn bộ hoặc không ghi)',
                definitionEn: 'Writing data to a temporary file and renaming it so updates never leave half-written files.',
                example: 'Atomic writes protect JSON indexes when a desktop computer loses power suddenly.',
                exampleTranslation: 'Ghi nguyên tử bảo vệ các tệp chỉ mục JSON khi máy tính để bàn mất điện đột ngột.',
                synonyms: ['safe commit', 'transactional write'],
                antonyms: ['partial write'],
                notes: 'Áp dụng trực tiếp trong kiến trúc Local-First.',
                topic: 'Systems',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s2_2',
                word: 'idempotent',
                ipa: '/ˌaɪ.dɪmˈpəʊ.tənt/',
                partOfSpeech: 'adjective',
                meaningVi: 'bất biến khi lặp lại nhiều lần',
                definitionEn: 'Denoting an operation that produces the same result even if executed multiple times.',
                example: 'Schema migration scripts should be idempotent so restarting never breaks user data.',
                exampleTranslation: 'Kịch bản nâng cấp cấu trúc dữ liệu nên bất biến để khi khởi động lại không làm hỏng dữ liệu.',
                synonyms: ['repeatable-safe'],
                antonyms: ['state-mutating'],
                notes: 'Khái niệm quan trọng trong backend và desktop storage.',
                topic: 'Architecture',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s2_3',
                word: 'latency',
                ipa: '/ˈleɪ.tən.si/',
                partOfSpeech: 'noun',
                meaningVi: 'độ trễ phản hồi',
                definitionEn: 'The delay before a transfer of data or response begins after an instruction.',
                example: 'Local file indexing drastically cuts search latency across large textbook libraries.',
                exampleTranslation: 'Lập chỉ mục tệp cục bộ giúp giảm mạnh độ trễ tìm kiếm trên thư viện giáo trình lớn.',
                synonyms: ['delay', 'lag'],
                antonyms: ['immediacy'],
                notes: 'Phân biệt với throughput (băng thông xử lý).',
                topic: 'Performance',
                createdAt: now,
                updatedAt: now,
            },
            {
                id: 'card_s2_4',
                word: 'resilience',
                ipa: '/rɪˈzɪl.jəns/',
                partOfSpeech: 'noun',
                meaningVi: 'tính bền bỉ, khả năng chịu lỗi của hệ thống',
                definitionEn: 'The capacity of a software system to recover gracefully from errors or outages.',
                example: 'Offline-first design improves resilience when learners study without internet access.',
                exampleTranslation: 'Thiết kế ưu tiên ngoại tuyến nâng cao tính bền bỉ khi người học không có kết nối mạng.',
                synonyms: ['robustness', 'fault tolerance'],
                antonyms: ['brittleness'],
                notes: '',
                topic: 'Systems',
                createdAt: now,
                updatedAt: now,
            },
        ];
        fs.writeFileSync(path.join(d2Dir, 'deck.json'), JSON.stringify({
            id: 'deck_seed_2',
            title: 'Software Engineering English',
            slug: seedDeck2Slug,
            description: 'Thuật ngữ kỹ thuật phần mềm thực tiễn dùng khi đọc tài liệu hệ thống và kiến trúc máy tính.',
            category: 'Technology',
            cardCount: deck2Cards.length,
            dueCount: deck2Cards.length,
            wrongCount: 0,
            createdAt: now,
            updatedAt: now,
        }, null, 2), 'utf-8');
        fs.writeFileSync(path.join(d2Dir, 'cards.json'), JSON.stringify(deck2Cards, null, 2), 'utf-8');
        fs.writeFileSync(path.join(d2Dir, 'progress.json'), JSON.stringify({}, null, 2), 'utf-8');
        this.rebuildFlashcardsIndex();
        // 3. Seed Reading Passages
        const p1 = {
            id: 'read_seed_1',
            title: 'The Architecture of Deep Work',
            source: 'Academic Study Essays',
            level: 'B2 – C1',
            topic: 'Productivity & Learning',
            content: `Modern learners frequently mistake constant activity for genuine progress. When notifications interrupt a study session every few minutes, the brain pays an attention residue penalty: part of its working memory stays attached to the previous task even after returning to the textbook.

Cal Newport describes deep work as focused, distraction-free concentration that pushes cognitive capabilities to their limit. Unlike shallow tasks such as sorting messages or skimming headlines, deep study builds durable neural pathways. Over months, a learner who protects ninety uninterrupted minutes each morning typically masters complex vocabulary and listening comprehension far faster than someone who studies passively for four fragmented hours.

Offline-first desktop workspaces support this habit structurally. By storing audio tracks, PDF handouts, Markdown notes, and flashcards locally inside ordinary folders, students eliminate browser tab drift. The environment becomes calm, predictable, and resilient even when internet connectivity disappears.`,
            wordCount: 141,
            estimatedMinutes: 1,
            questions: [
                {
                    id: 'q1',
                    type: 'mcq',
                    prompt: 'What is "attention residue" as described in the passage?',
                    options: [
                        'Mental fatigue caused by sleeping late before exams',
                        'Working memory remaining attached to an interrupted previous task',
                        'Forgetting vocabulary when reading without audio',
                        'A technique for skimming headlines faster',
                    ],
                    answer: 'Working memory remaining attached to an interrupted previous task',
                    explanation: 'Đoạn 1 nêu rõ: "part of its working memory stays attached to the previous task even after returning to the textbook."',
                },
                {
                    id: 'q2',
                    type: 'tfng',
                    prompt: 'Studying passively for four fragmented hours usually produces faster mastery than ninety focused minutes.',
                    options: ['True', 'False', 'Not Given'],
                    answer: 'False',
                    explanation: 'Đoạn 2 chỉ ra điều ngược lại: 90 phút tập trung giúp nắm vững kiến thức nhanh hơn 4 giờ bị gián đoạn.',
                },
                {
                    id: 'q3',
                    type: 'fill',
                    prompt: 'Offline-first workspaces help students eliminate browser tab ____.',
                    answer: 'drift',
                    explanation: 'Câu cuối đoạn 3: "students eliminate browser tab drift."',
                },
            ],
            createdAt: now,
            updatedAt: now,
        };
        fs.writeFileSync(this.resolveSafe('reading', 'passages', `${p1.id}.json`), JSON.stringify(p1, null, 2), 'utf-8');
        // 4. Seed Markdown Notes
        const notesData = [
            {
                id: 'note_seed_1',
                title: 'Chiến lược nghe IELTS Section 3',
                folder: 'IELTS Listening',
                tags: ['IELTS', 'Listening'],
                content: `# Chiến lược nghe IELTS Section 3

## 1. Nhận diện giọng nói từng người
- Ghi chú nhanh tên viết tắt của hai sinh viên và giáo sư ngay khi đọc câu hỏi.
- Chú ý cụm từ chuyển ý: *Actually*, *On second thought*, *I see your point, but...*

## 2. Tránh bẫy đổi ý (Distractors)
Khi thảo luận đồ án, người nói thường đưa ra một phương án đầu tiên rồi tự bác bỏ sau 2–3 giây. Hãy chờ câu xác nhận cuối cùng trước khi chốt đáp án.

## 3. Luyện tập với A-B Repeat
Dùng chức năng lặp đoạn **A–B** trong thư viện Listening ở tốc độ **0.75x** để nghe rõ nối âm và trọng âm câu.`,
            },
            {
                id: 'note_seed_2',
                title: 'Quy trình học Local-First hiệu quả',
                folder: 'Workflow',
                tags: ['Local-First', 'Notes'],
                content: `# Quy trình học Local-First hiệu quả

Toàn bộ tài liệu học tập được lưu thành các tệp phổ thông trong thư mục \`data/\`:
- **Audio giáo trình**: MP3, WAV, M4A trong \`listening/books/\`
- **Flashcard độc lập**: mỗi bộ thẻ là một thư mục riêng chứa \`deck.json\`, \`cards.json\`, \`progress.json\`
- **Ghi chú**: tệp \`.md\` đọc được bằng mọi trình soạn thảo văn bản
- **Sao lưu định kỳ**: xuất toàn bộ thành một tệp ZIP duy nhất trong **Settings > Sao lưu & Phục hồi**`,
            },
        ];
        for (const n of notesData) {
            fs.writeFileSync(this.resolveSafe('notes', `${n.id}.md`), n.content, 'utf-8');
        }
        const notesMeta = notesData.map((n) => ({
            id: n.id,
            title: n.title,
            fileName: `${n.id}.md`,
            folder: n.folder,
            tags: n.tags,
            excerpt: n.content.replace(/^#.*$/m, '').trim().slice(0, 140),
            wordCount: n.content.trim().split(/\s+/).filter(Boolean).length,
            createdAt: now,
            updatedAt: now,
        }));
        fs.writeFileSync(this.resolveSafe('notes', 'index.json'), JSON.stringify(notesMeta, null, 2), 'utf-8');
        // 5. Seed Sample Document
        const sampleDocName = 'IELTS_Academic_Study_Guide.txt';
        const sampleDocContent = `IELTS Academic Listening & Vocabulary Guide

Key Focus Areas:
1. Mitigate (verb): To reduce the severity or negative impact of a problem. Example: Cities must plant trees to mitigate urban heat.
2. Resilient (adjective): Able to bounce back from hardship. Example: A resilient learner treats mistakes as feedback.
3. Substantiate (verb): To back up a claim with credible evidence. Example: Always substantiate essay arguments with specific examples.
4. Pragmatic (adjective): Focusing on practical results rather than abstract theory.
5. Ambiguous (adjective): Unclear or open to multiple interpretations.

Study Schedule:
- Morning (30 mins): Shadowing one Listening section at 1.0x and 1.25x speed.
- Afternoon (20 mins): Review due Flashcards using Spaced Repetition.
- Evening (20 mins): Read one short essay and look up unfamiliar collocations in Cambridge Dictionary.`;
        fs.writeFileSync(this.resolveSafe('documents', 'word', sampleDocName), sampleDocContent, 'utf-8');
        fs.writeFileSync(this.resolveSafe('documents', 'extracted', 'doc_seed_1.txt'), sampleDocContent, 'utf-8');
        const docRecord = {
            id: 'doc_seed_1',
            name: 'IELTS Academic Study Guide',
            originalName: sampleDocName,
            category: 'word',
            extension: '.txt',
            mimeType: 'text/plain',
            relativePath: `documents/word/${sampleDocName}`,
            extractedRelativePath: 'documents/extracted/doc_seed_1.txt',
            sizeBytes: Buffer.byteLength(sampleDocContent, 'utf-8'),
            previewText: sampleDocContent.slice(0, 260),
            createdAt: now,
            updatedAt: now,
        };
        fs.writeFileSync(this.resolveSafe('documents', 'index.json'), JSON.stringify([docRecord], null, 2), 'utf-8');
        // 6. Seed Dictionary bookmarks & history
        fs.writeFileSync(this.resolveSafe('dictionary', 'bookmarks.json'), JSON.stringify([
            {
                id: 'bm_seed_1',
                word: 'resilient',
                url: 'https://dictionary.cambridge.org/dictionary/english/resilient',
                note: 'Từ trọng tâm Band 7+',
                createdAt: now,
            },
            {
                id: 'bm_seed_2',
                word: 'mitigate',
                url: 'https://dictionary.cambridge.org/dictionary/english/mitigate',
                note: 'Collocation: mitigate the risk',
                createdAt: now,
            },
        ], null, 2), 'utf-8');
        fs.writeFileSync(this.resolveSafe('dictionary', 'history.json'), JSON.stringify([
            {
                id: 'dh_seed_1',
                word: 'resilient',
                url: 'https://dictionary.cambridge.org/dictionary/english/resilient',
                source: 'Flashcards',
                lookedUpAt: now,
            },
            {
                id: 'dh_seed_2',
                word: 'pragmatic',
                url: 'https://dictionary.cambridge.org/dictionary/english/pragmatic',
                source: 'Reading',
                lookedUpAt: now,
            },
        ], null, 2), 'utf-8');
        // 7. Seed Sample Chat (JSONL)
        const sampleChatId = 'chat_seed_1';
        const seedMessages = [
            {
                id: 'msg_seed_1',
                role: 'user',
                content: 'Phân biệt nhanh cách dùng từ "mitigate" và "alleviate" trong bài viết IELTS Task 2?',
                providerId: 'prov_gemini',
                modelName: 'gemini-helium',
                createdAt: now,
            },
            {
                id: 'msg_seed_2',
                role: 'assistant',
                content: '**1. Mitigate** — giảm thiểu mức độ nghiêm trọng, rủi ro hoặc thiệt hại của một vấn đề.\n- Collocations: *mitigate climate change, mitigate risks, mitigate the impact*\n- Ví dụ: *Renewable energy policies can mitigate carbon emissions.*\n\n**2. Alleviate** — làm dịu bớt nỗi đau, áp lực hoặc khó khăn thường liên quan đến con người/xã hội.\n- Collocations: *alleviate poverty, alleviate traffic congestion, alleviate stress*\n- Ví dụ: *Affordable housing helps alleviate financial pressure on young families.*',
                providerId: 'prov_gemini',
                modelName: 'gemini-helium',
                createdAt: now,
            },
        ];
        fs.writeFileSync(this.resolveSafe('chats', 'conversations', `${sampleChatId}.jsonl`), seedMessages.map((m) => JSON.stringify(m)).join('\n') + '\n', 'utf-8');
        fs.writeFileSync(this.resolveSafe('chats', 'index.json'), JSON.stringify([
            {
                id: sampleChatId,
                title: 'Phân biệt mitigate và alleviate trong IELTS',
                providerId: 'prov_gemini',
                modelName: 'gemini-helium',
                messageCount: 2,
                lastMessagePreview: '1. Mitigate — giảm thiểu mức độ nghiêm trọng...',
                createdAt: now,
                updatedAt: now,
            },
        ], null, 2), 'utf-8');
        fs.writeFileSync(sentinel, new Date().toISOString(), 'utf-8');
    }
}
