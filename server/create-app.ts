import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import {
  generateFlashcardsWithAI,
  generateQuizWithAI,
  lookupWordWithAI,
  runAICompletion,
  testProviderConnection,
  validateProviderBaseUrl,
} from './ai-adapters';
import { extractDocumentText, parseStructuredCardsFromTable } from './doc-processor';
import { createId, FileStorageService, slugifyName, toPosixRelative } from './storage-service';
import type { AIProviderConfig, ProvidersFile } from './types';

export interface CreateStudioAppOptions {
  storage: FileStorageService;
  staticDir?: string;
}

export function createStudioApp({ storage, staticDir }: CreateStudioAppOptions): express.Express {
const uploadDir = path.join(os.tmpdir(), 'ai-learning-studio-uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const upload = multer({
  dest: uploadDir,
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB per file max
    files: 500,
  },
});

function cleanupTempFiles(files: Array<{ path?: string }>): void {
  for (const f of files) {
    if (f.path && fs.existsSync(f.path)) {
      try {
        fs.unlinkSync(f.path);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

function getUploadedFiles(req: Request): Express.Multer.File[] {
  if (Array.isArray(req.files)) return req.files;
  if (req.file) return [req.file];
  return [];
}

function getActiveProvider(task?: 'chat' | 'flashcards' | 'reading' | 'summarization', overrideId?: string): AIProviderConfig {
  const file = storage.getProviders();
  const targetId = overrideId || (task ? file.taskDefaults[task] : file.defaultProviderId) || file.defaultProviderId;
  const found =
    file.providers.find((p) => p.id === targetId && p.enabled) ||
    file.providers.find((p) => p.id === file.defaultProviderId) ||
    file.providers[0];
  if (!found) {
    throw new Error('Không có nhà cung cấp AI nào được cấu hình.');
  }
  return found;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));

// Reject cross-site state-changing requests from unexpected origins when present
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

// Async route wrapper
const handle =
  (fn: (req: Request, res: Response) => Promise<void> | void) =>
  (req: Request, res: Response) => {
    Promise.resolve(fn(req, res)).catch((err) => {
      const message = err instanceof Error ? err.message : 'Lỗi máy chủ không xác định';
      storage.logEvent('error', `${req.method} ${req.path}: ${message}`);
      res.status(400).json({ error: message });
    });
  };

// -----------------------------------------------------------------------------
// Overview & Storage Health
// -----------------------------------------------------------------------------
app.get('/api/overview', handle((_req, res) => {
  const books = storage.getListeningBooks();
  const decks = storage.getFlashcardDecks();
  const passages = storage.getReadingPassages();
  const notes = storage.getNotes();
  const docs = storage.getDocuments();
  const chats = storage.getChatConversations();
  const stats = storage.getStorageStats();
  const recentTracks = books
    .flatMap((b) => b.tracks.map((t) => ({ bookId: b.id, bookTitle: b.title, coverRelativePath: b.coverRelativePath, track: t })))
    .filter((item) => item.track.lastPlayedAt)
    .sort((a, b) => (b.track.lastPlayedAt || '').localeCompare(a.track.lastPlayedAt || ''))
    .slice(0, 4);

  res.json({
    counts: {
      books: books.length,
      tracks: books.reduce((s, b) => s + b.tracks.length, 0),
      completedTracks: books.reduce((s, b) => s + b.tracks.filter((t) => t.completed).length, 0),
      decks: decks.length,
      cards: decks.reduce((s, d) => s + d.cardCount, 0),
      dueCards: decks.reduce((s, d) => s + d.dueCount, 0),
      passages: passages.length,
      notes: notes.length,
      documents: docs.length,
      chats: chats.length,
    },
    recentTracks,
    dueDecks: decks.filter((d) => d.dueCount > 0).slice(0, 4),
    recentNotes: notes.slice(0, 4),
    storage: stats,
  });
}));

app.get('/api/storage/stats', handle((_req, res) => {
  res.json(storage.getStorageStats());
}));

app.post('/api/storage/clear-cache', handle((_req, res) => {
  res.json(storage.clearCache());
}));

// Safe media streaming endpoint with HTTP Range support for smooth audio seeking
app.get('/api/media/:scope/*', handle((req, res) => {
  const scope = req.params.scope;
  const rel = req.params[0] || '';
  if (!['listening', 'flashcards', 'documents', 'media'].includes(scope)) {
    res.status(403).json({ error: 'Phạm vi tệp không hợp lệ.' });
    return;
  }
  const baseDir = storage.resolveSafe(scope);
  const fullPath = storage.resolveWithin(baseDir, rel);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.status(404).json({ error: 'Không tìm thấy tệp media.' });
    return;
  }
  res.sendFile(fullPath);
}));

// -----------------------------------------------------------------------------
// Settings & AI Providers
// -----------------------------------------------------------------------------
app.get('/api/settings', handle((_req, res) => {
  res.json(storage.getSettings());
}));

app.put('/api/settings', handle(async (req, res) => {
  const schema = z.object({
    language: z.enum(['vi', 'en']).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    audioSkipSeconds: z.union([z.literal(5), z.literal(10), z.literal(15)]).optional(),
    autoResumeAudio: z.boolean().optional(),
    autoBackupEnabled: z.boolean().optional(),
    autoBackupIntervalMinutes: z.number().min(5).max(1440).optional(),
    offlineModeOnly: z.boolean().optional(),
    customDataDirectory: z.string().max(400).optional(),
  });
  const parsed = schema.parse(req.body);
  res.json(await storage.saveSettings(parsed));
}));

app.get('/api/providers', handle((_req, res) => {
  res.json(storage.getProviders());
}));

app.put('/api/providers', handle(async (req, res) => {
  const body = req.body as ProvidersFile;
  if (!body || !Array.isArray(body.providers)) {
    throw new Error('Cấu hình nhà cung cấp AI không hợp lệ.');
  }
  for (const p of body.providers) {
    if (p.baseUrl) validateProviderBaseUrl(p.baseUrl, p.type);
  }
  res.json(await storage.saveProviders(body));
}));

app.post('/api/providers/:id/key', handle(async (req, res) => {
  const providerId = req.params.id;
  const schema = z.object({ value: z.string().max(500) });
  const { value } = schema.parse(req.body);
  const trimmed = value.trim();
  if (!trimmed) {
    storage.vault.deleteKey(providerId);
  } else {
    storage.vault.setKey(providerId, trimmed);
  }
  res.json(storage.getProviders());
}));

app.post('/api/providers/:id/test', handle(async (req, res) => {
  const providers = storage.getProviders();
  const provider = providers.providers.find((p) => p.id === req.params.id);
  if (!provider) throw new Error('Không tìm thấy nhà cung cấp AI.');
  const result = await testProviderConnection(provider, storage.vault);
  provider.lastTestedAt = new Date().toISOString();
  provider.lastTestStatus = result.ok ? 'ok' : 'error';
  provider.lastTestMessage = result.message;
  await storage.saveProviders(providers);
  res.json(result);
}));

// -----------------------------------------------------------------------------
// Listening Textbook Library
// -----------------------------------------------------------------------------
app.get('/api/listening/books', handle((_req, res) => {
  res.json(storage.getListeningBooks());
}));

app.post('/api/listening/books', handle(async (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(160),
    author: z.string().max(120).optional(),
    level: z.string().max(60).optional(),
    description: z.string().max(600).optional(),
  });
  res.json(await storage.createListeningBook(schema.parse(req.body)));
}));

app.put('/api/listening/books/:bookId', handle(async (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(160).optional(),
    author: z.string().max(120).optional(),
    level: z.string().max(60).optional(),
    description: z.string().max(600).optional(),
  });
  res.json(await storage.updateListeningBookMeta(req.params.bookId, schema.parse(req.body)));
}));

app.delete('/api/listening/books/:bookId', handle(async (req, res) => {
  await storage.deleteListeningBook(req.params.bookId);
  res.json({ ok: true });
}));

app.post('/api/listening/books/:bookId/folders', handle(async (req, res) => {
  const schema = z.object({
    name: z.string().min(1).max(100),
    parentPath: z.string().max(300).optional(),
  });
  const parsed = schema.parse(req.body);
  res.json(await storage.addListeningFolder(req.params.bookId, parsed.name, parsed.parentPath || ''));
}));

app.delete('/api/listening/books/:bookId/folders', handle(async (req, res) => {
  const rawPath =
    typeof req.body?.folderPath === 'string'
      ? req.body.folderPath
      : typeof req.query.folderPath === 'string'
        ? req.query.folderPath
        : '';
  if (!rawPath.trim()) throw new Error('Thiếu đường dẫn thư mục cần xóa.');
  res.json(await storage.deleteListeningFolder(req.params.bookId, rawPath));
}));

app.post('/api/listening/books/:bookId/cover', upload.single('cover'), handle(async (req, res) => {
  const files = getUploadedFiles(req);
  if (!files[0]) throw new Error('Chưa chọn ảnh bìa.');
  try {
    const updated = await storage.setListeningBookCover(req.params.bookId, files[0].path, files[0].originalname);
    res.json(updated);
  } finally {
    cleanupTempFiles(files);
  }
}));

app.post('/api/listening/books/:bookId/audio', upload.array('files', 500), handle(async (req, res) => {
  const files = getUploadedFiles(req);
  if (files.length === 0) throw new Error('Chưa chọn tệp audio.');
  const folderPath = typeof req.body.folderPath === 'string' ? req.body.folderPath : '';
  const keepCompanionFiles = req.body.keepCompanionFiles === 'true';
  let relativePaths: string[] = [];
  if (typeof req.body.relativePaths === 'string') {
    try {
      relativePaths = JSON.parse(req.body.relativePaths) as string[];
    } catch {
      relativePaths = [];
    }
  }
  try {
    const result = await storage.importListeningAudioFiles(
      req.params.bookId,
      folderPath,
      files.map((f, idx) => ({
        tempPath: f.path,
        originalName: f.originalname,
        relativeSubPath: relativePaths[idx],
      })),
      { mode: 'copy', keepCompanionFiles }
    );
    res.json(result);
  } finally {
    cleanupTempFiles(files);
  }
}));

app.patch('/api/listening/books/:bookId/tracks/:trackId', handle(async (req, res) => {
  const schema = z.object({
    lastPosition: z.number().min(0).optional(),
    duration: z.number().min(0).optional(),
    completed: z.boolean().optional(),
    title: z.string().min(1).max(200).optional(),
  });
  res.json(await storage.updateTrackProgress(req.params.bookId, req.params.trackId, schema.parse(req.body)));
}));

app.delete('/api/listening/books/:bookId/tracks/:trackId', handle(async (req, res) => {
  res.json(await storage.deleteListeningTrack(req.params.bookId, req.params.trackId));
}));

// -----------------------------------------------------------------------------
// Flashcards (Standalone Deck Folders + 11 Study Modes + AI Extraction + ZIP)
// -----------------------------------------------------------------------------
app.get('/api/flashcards/decks', handle((_req, res) => {
  res.json(storage.getFlashcardDecks());
}));

app.post('/api/flashcards/decks', handle(async (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(160),
    description: z.string().max(500).optional(),
    category: z.string().max(80).optional(),
  });
  res.json(await storage.createFlashcardDeck(schema.parse(req.body)));
}));

app.get('/api/flashcards/decks/:deckId', handle((req, res) => {
  res.json(storage.getFlashcardDeckFull(req.params.deckId));
}));

app.delete('/api/flashcards/decks/:deckId', handle(async (req, res) => {
  await storage.deleteFlashcardDeck(req.params.deckId);
  res.json({ ok: true });
}));

app.post('/api/flashcards/decks/:deckId/cards', handle(async (req, res) => {
  const cards = Array.isArray(req.body.cards) ? req.body.cards : [req.body];
  res.json(await storage.saveFlashcardsBatch(req.params.deckId, cards));
}));

app.delete('/api/flashcards/decks/:deckId/cards/:cardId', handle(async (req, res) => {
  res.json(await storage.deleteFlashcard(req.params.deckId, req.params.cardId));
}));

app.post('/api/flashcards/decks/:deckId/cards/:cardId/media/:kind', upload.single('file'), handle(async (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'image' && kind !== 'audio' && kind !== 'file') throw new Error('Loại media không hợp lệ.');
  const files = getUploadedFiles(req);
  if (!files[0]) throw new Error('Chưa chọn tệp.');
  try {
    res.json(
      await storage.attachFlashcardMedia(
        req.params.deckId,
        req.params.cardId,
        kind,
        files[0].path,
        files[0].originalname
      )
    );
  } finally {
    cleanupTempFiles(files);
  }
}));

app.delete('/api/flashcards/decks/:deckId/cards/:cardId/media/:kind', handle(async (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'image' && kind !== 'audio' && kind !== 'file') throw new Error('Loại media không hợp lệ.');
  res.json(await storage.removeFlashcardMedia(req.params.deckId, req.params.cardId, kind));
}));

app.post('/api/flashcards/decks/:deckId/review', handle(async (req, res) => {
  const schema = z.object({
    cardId: z.string().min(1),
    rating: z.enum(['again', 'hard', 'good', 'easy']),
  });
  const parsed = schema.parse(req.body);
  res.json(await storage.recordCardReview(req.params.deckId, parsed.cardId, parsed.rating));
}));

app.get('/api/flashcards/decks/:deckId/export-zip', handle((req, res) => {
  const { buffer, fileName } = storage.exportDeckAsZipBuffer(req.params.deckId);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(buffer);
}));

app.post('/api/flashcards/ai-generate', upload.single('file'), handle(async (req, res) => {
  const files = getUploadedFiles(req);
  try {
    let sourceText: string = typeof req.body.sourceText === 'string' ? req.body.sourceText : '';
    let attachment: { mimeType: string; base64Data: string } | undefined;
    const count = Math.min(30, Math.max(1, Number(req.body.count) || 8));
    const topic: string = typeof req.body.topic === 'string' ? req.body.topic : '';
    const forceAI = req.body.mode === 'ai';

    if (files[0]) {
      const ext = path.extname(files[0].originalname).toLowerCase();
      if (ext === '.csv' || ext === '.xlsx' || ext === '.xls') {
        // Parse spreadsheet directly if structured columns match, no AI cost needed unless user asks
        const rows = parseStructuredCardsFromTable(files[0].path, ext);
        const directCards = rows
          .map((r) => ({
            word: String(r.word || r.Word || r.term || r.Term || r['Từ vựng'] || '').trim(),
            ipa: String(r.ipa || r.IPA || r['Phiên âm'] || '').trim(),
            partOfSpeech: String(r.partOfSpeech || r.pos || r['Từ loại'] || 'noun').trim(),
            meaningVi: String(r.meaningVi || r.meaning || r.Meaning || r['Nghĩa tiếng Việt'] || '').trim(),
            definitionEn: String(r.definitionEn || r.definition || r['Định nghĩa'] || '').trim(),
            example: String(r.example || r.Example || r['Câu ví dụ'] || '').trim(),
            exampleTranslation: String(r.exampleTranslation || r['Bản dịch ví dụ'] || '').trim(),
            synonyms: String(r.synonyms || '').split(',').map((s) => s.trim()).filter(Boolean),
            antonyms: String(r.antonyms || '').split(',').map((s) => s.trim()).filter(Boolean),
            notes: String(r.notes || r['Ghi chú'] || '').trim(),
            topic: String(r.topic || topic || 'Imported').trim(),
          }))
          .filter((c) => c.word.length > 0);
        if (directCards.length > 0 && req.body.mode !== 'ai') {
          res.json({ cards: directCards, mode: 'direct_table' });
          return;
        }
      }

      if (ext === '.json' && req.body.mode !== 'ai') {
        try {
          const parsed = JSON.parse(fs.readFileSync(files[0].path, 'utf-8'));
          if (Array.isArray(parsed)) {
            const directCards = parsed
              .map((r: Record<string, unknown>) => ({
                word: String(r.word || r.term || '').trim(),
                ipa: String(r.ipa || '').trim(),
                partOfSpeech: String(r.partOfSpeech || r.pos || 'noun').trim(),
                meaningVi: String(r.meaningVi || r.meaning || '').trim(),
                definitionEn: String(r.definitionEn || r.definition || '').trim(),
                example: String(r.example || '').trim(),
                exampleTranslation: String(r.exampleTranslation || '').trim(),
                synonyms: Array.isArray(r.synonyms)
                  ? r.synonyms.map(String).filter(Boolean)
                  : String(r.synonyms || '').split(',').map((s) => s.trim()).filter(Boolean),
                antonyms: Array.isArray(r.antonyms)
                  ? r.antonyms.map(String).filter(Boolean)
                  : String(r.antonyms || '').split(',').map((s) => s.trim()).filter(Boolean),
                notes: String(r.notes || '').trim(),
                topic: String(r.topic || topic || 'Imported').trim(),
              }))
              .filter((c) => c.word.length > 0);
            if (directCards.length > 0) {
              res.json({ cards: directCards, mode: 'direct_json' });
              return;
            }
          }
        } catch {
          // fall through to AI extraction if JSON is unstructured
        }
      }

      if (ext === '.txt' && req.body.mode !== 'ai') {
        const rawTxt = fs.readFileSync(files[0].path, 'utf-8');
        const pipeLines = rawTxt
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.includes('|'));
        if (pipeLines.length > 0) {
          const directCards = pipeLines
            .map((line) => {
              const parts = line.split('|').map((s) => s.trim());
              if (parts.length === 2) {
                return {
                  word: parts[0],
                  ipa: '',
                  partOfSpeech: 'noun',
                  meaningVi: parts[1],
                  definitionEn: '',
                  example: '',
                  exampleTranslation: '',
                  synonyms: [] as string[],
                  antonyms: [] as string[],
                  notes: '',
                  topic: topic || 'Imported',
                };
              }
              return {
                word: parts[0] || '',
                ipa: parts[1] || '',
                partOfSpeech: 'noun',
                meaningVi: parts[2] || '',
                definitionEn: '',
                example: parts[3] || '',
                exampleTranslation: parts[4] || '',
                synonyms: [] as string[],
                antonyms: [] as string[],
                notes: '',
                topic: topic || 'Imported',
              };
            })
            .filter((c) => c.word.length > 0);
          if (directCards.length > 0) {
            res.json({ cards: directCards, mode: 'direct_txt' });
            return;
          }
        }
      }

      if (ext === '.pdf' || ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') {
        const mimeType =
          ext === '.pdf'
            ? 'application/pdf'
            : ext === '.png'
              ? 'image/png'
              : ext === '.webp'
                ? 'image/webp'
                : 'image/jpeg';
        attachment = {
          mimeType,
          base64Data: fs.readFileSync(files[0].path).toString('base64'),
        };
        if (!sourceText) {
          sourceText = `Phân tích tệp đính kèm "${files[0].originalname}" để trích xuất từ vựng học thuật.`;
        }
      } else {
        const extracted = await extractDocumentText(files[0].path, ext);
        sourceText = [sourceText, extracted.text].filter(Boolean).join('\n\n');
      }
    }

    if (!sourceText.trim() && !attachment) {
      throw new Error('Vui lòng nhập văn bản hoặc chọn tệp PDF/DOCX/TXT/CSV/XLSX/JSON/ảnh.');
    }

    // Also allow direct JSON / CSV / pipe-separated TXT pasted text when mode is auto
    if (!files[0] && !forceAI && sourceText.trim()) {
      const trimmed = sourceText.trim();

      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            const directCards = parsed
              .map((r: Record<string, unknown>) => ({
                word: String(r.word || r.term || '').trim(),
                ipa: String(r.ipa || '').trim(),
                partOfSpeech: String(r.partOfSpeech || r.pos || 'noun').trim(),
                meaningVi: String(r.meaningVi || r.meaning || '').trim(),
                definitionEn: String(r.definitionEn || r.definition || '').trim(),
                example: String(r.example || '').trim(),
                exampleTranslation: String(r.exampleTranslation || '').trim(),
                synonyms: Array.isArray(r.synonyms)
                  ? r.synonyms.map(String).filter(Boolean)
                  : String(r.synonyms || '').split(',').map((s: string) => s.trim()).filter(Boolean),
                antonyms: Array.isArray(r.antonyms)
                  ? r.antonyms.map(String).filter(Boolean)
                  : String(r.antonyms || '').split(',').map((s: string) => s.trim()).filter(Boolean),
                notes: String(r.notes || '').trim(),
                topic: String(r.topic || topic || 'Imported').trim(),
              }))
              .filter((c) => c.word.length > 0);
            if (directCards.length > 0) {
              res.json({ cards: directCards, mode: 'direct_json' });
              return;
            }
          }
        } catch {
          // fall through
        }
      }

      const lines = trimmed
        .split(/\r?\n/)
        .map((l: string) => l.trim())
        .filter(Boolean);

      if (lines.length >= 2 && lines[0].includes(',') && /word|term|từ vựng/i.test(lines[0])) {
        try {
          const wb = XLSX.read(trimmed, { type: 'string' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
          const directCards = rows
            .map((r) => ({
              word: String(r.word || r.Word || r.term || r.Term || r['Từ vựng'] || '').trim(),
              ipa: String(r.ipa || r.IPA || r['Phiên âm'] || '').trim(),
              partOfSpeech: String(r.partOfSpeech || r.pos || r['Từ loại'] || 'noun').trim(),
              meaningVi: String(r.meaningVi || r.meaning || r.Meaning || r['Nghĩa tiếng Việt'] || '').trim(),
              definitionEn: String(r.definitionEn || r.definition || r['Định nghĩa'] || '').trim(),
              example: String(r.example || r.Example || r['Câu ví dụ'] || '').trim(),
              exampleTranslation: String(r.exampleTranslation || r['Bản dịch ví dụ'] || '').trim(),
              synonyms: String(r.synonyms || '').split(',').map((s: string) => s.trim()).filter(Boolean),
              antonyms: String(r.antonyms || '').split(',').map((s: string) => s.trim()).filter(Boolean),
              notes: String(r.notes || r['Ghi chú'] || '').trim(),
              topic: String(r.topic || topic || 'Imported').trim(),
            }))
            .filter((c) => c.word.length > 0);
          if (directCards.length > 0) {
            res.json({ cards: directCards, mode: 'direct_table' });
            return;
          }
        } catch {
          // fall through
        }
      }

      if (lines.length > 0 && lines.every((l: string) => l.includes('|'))) {
        const directCards = lines
          .map((line: string) => {
            const parts = line.split('|').map((s: string) => s.trim());
            return {
              word: parts[0] || '',
              ipa: parts.length >= 3 ? parts[1] : '',
              partOfSpeech: 'noun',
              meaningVi: parts.length === 2 ? parts[1] : parts[2] || '',
              definitionEn: '',
              example: parts[3] || '',
              exampleTranslation: parts[4] || '',
              synonyms: [] as string[],
              antonyms: [] as string[],
              notes: '',
              topic: topic || 'Imported',
            };
          })
          .filter((c: { word: string }) => c.word.length > 0);
        if (directCards.length > 0) {
          res.json({ cards: directCards, mode: 'direct_txt' });
          return;
        }
      }
    }

    const settings = storage.getSettings();
    const provider = getActiveProvider('flashcards', req.body.providerId);
    if (settings.offlineModeOnly && provider.type !== 'ollama' && provider.type !== 'lmstudio') {
      throw new Error('Ứng dụng đang ở chế độ chỉ ngoại tuyến (Offline). Hãy nhập file mẫu CSV/XLSX/JSON/TXT hoặc chọn Ollama/LM Studio.');
    }

    const cards = await generateFlashcardsWithAI({
      provider,
      vault: storage.vault,
      sourceText,
      count,
      topic,
      attachment,
    });
    res.json({ cards, mode: 'ai', providerName: provider.name, model: provider.modelName });
  } finally {
    cleanupTempFiles(files);
  }
}));

function parsePlainQuizText(raw: string): Array<{
  id: string;
  type: 'mcq';
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
}> {
  const blocks = raw
    .split(/\r?\n\s*\r?\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  const questions: Array<{
    id: string;
    type: 'mcq';
    prompt: string;
    options: string[];
    answer: string;
    explanation: string;
  }> = [];

  blocks.forEach((block, bi) => {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let prompt = '';
    const optMap: Record<string, string> = {};
    let answerRaw = '';
    let explanation = '';

    for (const line of lines) {
      if (/^(Q|Question|Câu\s*\d+)\s*[:.]/i.test(line)) {
        prompt = line.replace(/^(Q|Question|Câu\s*\d+)\s*[:.]\s*/i, '').trim();
      } else if (/^([A-D])\s*[.)\]:]\s*/i.test(line)) {
        const m = line.match(/^([A-D])\s*[.)\]:]\s*(.+)$/i);
        if (m) optMap[m[1].toUpperCase()] = m[2].trim();
      } else if (/^(ANSWER|ANS|Đáp án|ĐÁP ÁN)\s*[:]/i.test(line)) {
        answerRaw = line.replace(/^(ANSWER|ANS|Đáp án|ĐÁP ÁN)\s*[:]\s*/i, '').trim();
      } else if (/^(EXPLAIN|EXPLANATION|Giải thích|GIẢI THÍCH)\s*[:]/i.test(line)) {
        explanation = line.replace(/^(EXPLAIN|EXPLANATION|Giải thích|GIẢI THÍCH)\s*[:]\s*/i, '').trim();
      } else if (!prompt) {
        prompt = line;
      }
    }

    const options = ['A', 'B', 'C', 'D'].map((k) => optMap[k]).filter(Boolean);
    if (prompt && options.length >= 2) {
      const upper = answerRaw.toUpperCase();
      const answer =
        optMap[upper] ||
        options.find((o) => o.toLowerCase() === answerRaw.toLowerCase()) ||
        options[0];
      questions.push({
        id: createId(`q${bi}`),
        type: 'mcq',
        prompt,
        options,
        answer,
        explanation,
      });
    }
  });

  return questions;
}

app.post('/api/quiz/import', upload.single('file'), handle(async (req, res) => {
  const files = getUploadedFiles(req);
  try {
    let sourceText = typeof req.body.sourceText === 'string' ? req.body.sourceText : '';
    let attachment: { mimeType: string; base64Data: string } | undefined;
    const count = Math.min(40, Math.max(1, Number(req.body.count) || 8));
    const topic = typeof req.body.topic === 'string' ? req.body.topic : '';
    const forceAI = req.body.mode === 'ai';

    if (files[0]) {
      const ext = path.extname(files[0].originalname).toLowerCase();

      if (!forceAI && (ext === '.csv' || ext === '.xlsx' || ext === '.xls')) {
        const rows = parseStructuredCardsFromTable(files[0].path, ext);
        const questions = rows
          .map((r, idx) => {
            const prompt = String(r.question || r.prompt || r['Câu hỏi'] || r.Question || '').trim();
            const optA = String(r.optionA || r.option_a || r.A || r['Đáp án A'] || '').trim();
            const optB = String(r.optionB || r.option_b || r.B || r['Đáp án B'] || '').trim();
            const optC = String(r.optionC || r.option_c || r.C || r['Đáp án C'] || '').trim();
            const optD = String(r.optionD || r.option_d || r.D || r['Đáp án D'] || '').trim();
            const options = [optA, optB, optC, optD].filter(Boolean);
            const ansRaw = String(r.answer || r.correct || r['Đáp án đúng'] || r['Đáp án'] || '').trim();
            const letterIdx = ['A', 'B', 'C', 'D'].indexOf(ansRaw.toUpperCase());
            const answer =
              (letterIdx !== -1 ? options[letterIdx] : undefined) ||
              options.find((o) => o.toLowerCase() === ansRaw.toLowerCase()) ||
              options[0] ||
              ansRaw;
            const explanation = String(r.explanation || r.explain || r['Giải thích'] || '').trim();
            return {
              id: createId(`q${idx}`),
              type: 'mcq' as const,
              prompt,
              options,
              answer,
              explanation,
            };
          })
          .filter((q) => q.prompt.length > 0 && q.options.length >= 2);
        if (questions.length > 0) {
          res.json({ questions, mode: 'direct_table' });
          return;
        }
      }

      if (!forceAI && ext === '.json') {
        try {
          const parsed = JSON.parse(fs.readFileSync(files[0].path, 'utf-8'));
          if (Array.isArray(parsed)) {
            const questions = parsed
              .map((item: Record<string, unknown>, idx: number) => {
                const prompt = String(item.prompt || item.question || '').trim();
                const options = Array.isArray(item.options)
                  ? item.options.map((o) => String(o).trim()).filter(Boolean)
                  : [];
                const ansRaw = String(item.answer || '').trim();
                const letterIdx = ['A', 'B', 'C', 'D'].indexOf(ansRaw.toUpperCase());
                const answer =
                  (letterIdx !== -1 ? options[letterIdx] : undefined) ||
                  options.find((o) => o.toLowerCase() === ansRaw.toLowerCase()) ||
                  options[0] ||
                  ansRaw;
                return {
                  id: createId(`q${idx}`),
                  type: 'mcq' as const,
                  prompt,
                  options,
                  answer,
                  explanation: String(item.explanation || '').trim(),
                };
              })
              .filter((q) => q.prompt.length > 0 && q.options.length >= 2);
            if (questions.length > 0) {
              res.json({ questions, mode: 'direct_json' });
              return;
            }
          }
        } catch {
          // fall through to AI
        }
      }

      if (!forceAI && ext === '.txt') {
        const rawTxt = fs.readFileSync(files[0].path, 'utf-8');
        const directQs = parsePlainQuizText(rawTxt);
        if (directQs.length > 0) {
          res.json({ questions: directQs, mode: 'direct_txt' });
          return;
        }
      }

      if (ext === '.pdf' || ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') {
        const mimeType =
          ext === '.pdf'
            ? 'application/pdf'
            : ext === '.png'
              ? 'image/png'
              : ext === '.webp'
                ? 'image/webp'
                : 'image/jpeg';
        attachment = {
          mimeType,
          base64Data: fs.readFileSync(files[0].path).toString('base64'),
        };
        if (!sourceText) {
          sourceText = `Phân tích tệp "${files[0].originalname}" để tạo đề trắc nghiệm.`;
        }
      } else {
        const extracted = await extractDocumentText(files[0].path, ext);
        sourceText = [sourceText, extracted.text].filter(Boolean).join('\n\n');
      }
    }

    if (!files[0] && !forceAI && sourceText.trim()) {
      const trimmed = sourceText.trim();

      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            const questions = parsed
              .map((item: Record<string, unknown>, idx: number) => {
                const prompt = String(item.prompt || item.question || '').trim();
                const options = Array.isArray(item.options)
                  ? item.options.map((o) => String(o).trim()).filter(Boolean)
                  : [];
                const ansRaw = String(item.answer || '').trim();
                const letterIdx = ['A', 'B', 'C', 'D'].indexOf(ansRaw.toUpperCase());
                const answer =
                  (letterIdx !== -1 ? options[letterIdx] : undefined) ||
                  options.find((o) => o.toLowerCase() === ansRaw.toLowerCase()) ||
                  options[0] ||
                  ansRaw;
                return {
                  id: createId(`q${idx}`),
                  type: 'mcq' as const,
                  prompt,
                  options,
                  answer,
                  explanation: String(item.explanation || '').trim(),
                };
              })
              .filter((q) => q.prompt.length > 0 && q.options.length >= 2);
            if (questions.length > 0) {
              res.json({ questions, mode: 'direct_json' });
              return;
            }
          }
        } catch {
          // fall through
        }
      }

      const firstLine = trimmed.split(/\r?\n/)[0] || '';
      if (firstLine.includes(',') && /question|prompt|câu hỏi/i.test(firstLine)) {
        try {
          const wb = XLSX.read(trimmed, { type: 'string' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
          const questions = rows
            .map((r, idx) => {
              const prompt = String(r.question || r.prompt || r['Câu hỏi'] || r.Question || '').trim();
              const optA = String(r.optionA || r.option_a || r.A || r['Đáp án A'] || '').trim();
              const optB = String(r.optionB || r.option_b || r.B || r['Đáp án B'] || '').trim();
              const optC = String(r.optionC || r.option_c || r.C || r['Đáp án C'] || '').trim();
              const optD = String(r.optionD || r.option_d || r.D || r['Đáp án D'] || '').trim();
              const options = [optA, optB, optC, optD].filter(Boolean);
              const ansRaw = String(r.answer || r.correct || r['Đáp án đúng'] || r['Đáp án'] || '').trim();
              const letterIdx = ['A', 'B', 'C', 'D'].indexOf(ansRaw.toUpperCase());
              const answer =
                (letterIdx !== -1 ? options[letterIdx] : undefined) ||
                options.find((o) => o.toLowerCase() === ansRaw.toLowerCase()) ||
                options[0] ||
                ansRaw;
              const explanation = String(r.explanation || r.explain || r['Giải thích'] || '').trim();
              return {
                id: createId(`q${idx}`),
                type: 'mcq' as const,
                prompt,
                options,
                answer,
                explanation,
              };
            })
            .filter((q) => q.prompt.length > 0 && q.options.length >= 2);
          if (questions.length > 0) {
            res.json({ questions, mode: 'direct_table' });
            return;
          }
        } catch {
          // fall through
        }
      }

      const directQs = parsePlainQuizText(trimmed);
      if (directQs.length > 0) {
        res.json({ questions: directQs, mode: 'direct_txt' });
        return;
      }
    }

    if (!sourceText.trim() && !attachment) {
      throw new Error('Vui lòng dán văn bản hoặc chọn tệp CSV/XLSX/JSON/TXT/DOCX/PDF/ảnh.');
    }

    const settings = storage.getSettings();
    const provider = getActiveProvider('reading', req.body.providerId);
    if (settings.offlineModeOnly && provider.type !== 'ollama' && provider.type !== 'lmstudio') {
      throw new Error('Ứng dụng đang ở chế độ chỉ ngoại tuyến (Offline). Hãy tải file CSV/XLSX/JSON/TXT đúng mẫu để import trực tiếp hoặc chọn Ollama/LM Studio.');
    }

    const questions = await generateQuizWithAI({
      provider,
      vault: storage.vault,
      sourceText,
      count,
      topic,
      attachment,
    });
    res.json({ questions, mode: 'ai', providerName: provider.name, model: provider.modelName });
  } finally {
    cleanupTempFiles(files);
  }
}));

// -----------------------------------------------------------------------------
// Reading Passages & Results
// -----------------------------------------------------------------------------
app.get('/api/reading/passages', handle((_req, res) => {
  res.json(storage.getReadingPassages());
}));

app.post('/api/reading/passages', handle(async (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    title: z.string().min(1).max(200),
    source: z.string().max(150).optional(),
    level: z.string().max(50).optional(),
    topic: z.string().max(80).optional(),
    content: z.string().min(1),
    questions: z.array(z.any()).optional(),
  });
  res.json(await storage.saveReadingPassage(schema.parse(req.body)));
}));

app.delete('/api/reading/passages/:id', handle(async (req, res) => {
  await storage.deleteReadingPassage(req.params.id);
  res.json({ ok: true });
}));

app.get('/api/reading/results', handle((_req, res) => {
  res.json(storage.getReadingResults());
}));

app.post('/api/reading/results', handle(async (req, res) => {
  const schema = z.object({
    passageId: z.string(),
    passageTitle: z.string(),
    score: z.number(),
    total: z.number(),
    percentage: z.number(),
    answers: z.record(z.string(), z.string()),
    durationSeconds: z.number(),
  });
  res.json(await storage.saveReadingResult(schema.parse(req.body)));
}));

app.get('/api/reading/progress', handle((_req, res) => {
  res.json(storage.getReadingProgressMap());
}));

app.put('/api/reading/progress/:passageId', handle(async (req, res) => {
  const schema = z.object({
    answers: z.record(z.string(), z.string()),
    totalQuestions: z.number().min(0),
    elapsedSeconds: z.number().min(0),
  });
  const parsed = schema.parse(req.body);
  res.json(
    await storage.saveReadingProgress({
      passageId: req.params.passageId,
      answers: parsed.answers,
      totalQuestions: parsed.totalQuestions,
      elapsedSeconds: parsed.elapsedSeconds,
      completed: false,
    })
  );
}));

app.delete('/api/reading/progress/:passageId', handle(async (req, res) => {
  await storage.resetReadingProgress(req.params.passageId);
  res.json({ ok: true });
}));

// -----------------------------------------------------------------------------
// Documents Library
// -----------------------------------------------------------------------------
app.get('/api/documents', handle((_req, res) => {
  res.json(storage.getDocuments());
}));

app.get('/api/documents/:id/text', handle((req, res) => {
  res.json({ text: storage.getDocumentExtractedText(req.params.id) });
}));

app.post('/api/documents/upload', upload.single('file'), handle(async (req, res) => {
  const files = getUploadedFiles(req);
  if (!files[0]) throw new Error('Chưa chọn tài liệu.');
  try {
    const file = files[0];
    const ext = path.extname(file.originalname).toLowerCase();
    const category = storage.categorizeDocExtension(ext);
    const id = createId('doc');
    const safeName = `${slugifyName(path.basename(file.originalname, ext))}_${id.slice(-4)}${ext}`;
    const destPath = storage.resolveSafe('documents', category, safeName);
    fs.copyFileSync(file.path, destPath);
    const stat = fs.statSync(destPath);

    const extracted = await extractDocumentText(destPath, ext);
    const extractedRel = `documents/extracted/${id}.txt`;
    await storage.atomicWriteText(storage.resolveSafe(extractedRel), extracted.text);

    const now = new Date().toISOString();
    const doc = await storage.saveDocumentRecord({
      id,
      name: path.basename(file.originalname, ext),
      originalName: file.originalname,
      category,
      extension: ext,
      mimeType: file.mimetype || 'application/octet-stream',
      relativePath: toPosixRelative(storage.dataDir, destPath),
      extractedRelativePath: extractedRel,
      sizeBytes: stat.size,
      previewText: extracted.preview,
      createdAt: now,
      updatedAt: now,
    });
    res.json({ document: doc, warnings: extracted.warnings });
  } finally {
    cleanupTempFiles(files);
  }
}));

app.delete('/api/documents/:id', handle(async (req, res) => {
  await storage.deleteDocument(req.params.id);
  res.json({ ok: true });
}));

// -----------------------------------------------------------------------------
// Markdown Notes
// -----------------------------------------------------------------------------
app.get('/api/notes', handle((_req, res) => {
  res.json(storage.getNotes());
}));

app.get('/api/notes/:id', handle((req, res) => {
  res.json(storage.getNoteContent(req.params.id));
}));

app.post('/api/notes', handle(async (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    title: z.string().max(200),
    folder: z.string().max(100).optional(),
    tags: z.array(z.string()).optional(),
    content: z.string(),
  });
  res.json(await storage.saveNote(schema.parse(req.body)));
}));

app.delete('/api/notes/:id', handle(async (req, res) => {
  await storage.deleteNote(req.params.id);
  res.json({ ok: true });
}));

// -----------------------------------------------------------------------------
// Dictionary Local Bookmarks, History & Optional AI Autofill
// -----------------------------------------------------------------------------
app.get('/api/dictionary/bookmarks', handle((_req, res) => {
  res.json(storage.getDictionaryBookmarks());
}));

app.post('/api/dictionary/bookmarks/toggle', handle(async (req, res) => {
  const schema = z.object({ word: z.string().min(1).max(100), note: z.string().max(300).optional() });
  const parsed = schema.parse(req.body);
  res.json(await storage.toggleDictionaryBookmark(parsed.word, parsed.note || ''));
}));

app.get('/api/dictionary/history', handle((_req, res) => {
  res.json(storage.getDictionaryHistory());
}));

app.post('/api/dictionary/history', handle(async (req, res) => {
  const schema = z.object({ word: z.string().min(1).max(100), source: z.string().max(60).optional() });
  const parsed = schema.parse(req.body);
  res.json(await storage.addDictionaryHistory(parsed.word, parsed.source || 'Dictionary'));
}));

app.post('/api/dictionary/ai-lookup', handle(async (req, res) => {
  const schema = z.object({ word: z.string().min(1).max(100) });
  const { word } = schema.parse(req.body);
  const provider = getActiveProvider('flashcards');
  const card = await lookupWordWithAI({ provider, vault: storage.vault, word });
  res.json(card);
}));

// -----------------------------------------------------------------------------
// AI Study Chat (JSONL Persistence)
// -----------------------------------------------------------------------------
app.get('/api/chats', handle((_req, res) => {
  res.json(storage.getChatConversations());
}));

app.get('/api/chats/:id', handle((req, res) => {
  res.json(storage.getChatMessages(req.params.id));
}));

app.post('/api/chats', handle(async (req, res) => {
  const schema = z.object({
    providerId: z.string().optional(),
    modelName: z.string().optional(),
    title: z.string().optional(),
  });
  const parsed = schema.parse(req.body);
  const prov = getActiveProvider('chat', parsed.providerId);
  res.json(await storage.createChatConversation(prov.id, parsed.modelName || prov.modelName, parsed.title));
}));

app.delete('/api/chats/:id', handle(async (req, res) => {
  await storage.deleteChatConversation(req.params.id);
  res.json({ ok: true });
}));

app.post('/api/chats/:id/send', handle(async (req, res) => {
  const schema = z.object({
    content: z.string().min(1).max(20000),
    providerId: z.string().optional(),
    contextText: z.string().max(15000).optional(),
  });
  const parsed = schema.parse(req.body);
  const provider = getActiveProvider('chat', parsed.providerId);
  const settings = storage.getSettings();

  if (settings.offlineModeOnly && provider.type !== 'ollama' && provider.type !== 'lmstudio') {
    throw new Error('Ứng dụng đang bật chế độ chỉ ngoại tuyến (Offline). Chuyển sang Ollama/LM Studio hoặc tắt chế độ Offline trong Settings.');
  }

  const userMsg = await storage.appendChatMessage(req.params.id, {
    role: 'user',
    content: parsed.content,
    providerId: provider.id,
    modelName: provider.modelName,
  });

  const history = storage.getChatMessages(req.params.id);
  const promptMessages = history.slice(-14).map((m) => ({ role: m.role, content: m.content }));
  if (parsed.contextText?.trim()) {
    promptMessages[promptMessages.length - 1] = {
      role: 'user',
      content: `Tài liệu tham khảo đính kèm:\n${parsed.contextText.trim()}\n\nCâu hỏi:\n${parsed.content}`,
    };
  }

  const completion = await runAICompletion({
    provider,
    vault: storage.vault,
    messages: promptMessages,
  });

  const assistantMsg = await storage.appendChatMessage(req.params.id, {
    role: 'assistant',
    content: completion.text,
    providerId: completion.providerId,
    modelName: completion.model,
  });

  res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
}));

// -----------------------------------------------------------------------------
// Backup & Restore (ZIP + Manifest Validation + Zip Slip Protection)
// -----------------------------------------------------------------------------
app.get('/api/backups', handle((_req, res) => {
  res.json(storage.listBackups());
}));

app.post('/api/backups/create', handle((_req, res) => {
  res.json(storage.createBackup());
}));

app.get('/api/backups/:fileName/download', handle((req, res) => {
  const safeName = path.basename(req.params.fileName);
  const target = storage.resolveSafe('backups', safeName);
  if (!fs.existsSync(target)) {
    res.status(404).json({ error: 'Không tìm thấy bản sao lưu.' });
    return;
  }
  res.download(target, safeName);
}));

app.post('/api/backups/:fileName/restore', handle((req, res) => {
  const safeName = path.basename(req.params.fileName);
  const target = storage.resolveSafe('backups', safeName);
  if (!fs.existsSync(target)) throw new Error('Không tìm thấy bản sao lưu.');
  res.json(storage.restoreBackupFromZip(target));
}));

app.delete('/api/backups/:fileName', handle((req, res) => {
  storage.deleteBackup(req.params.fileName);
  res.json({ ok: true });
}));

app.post('/api/backups/validate-upload', upload.single('backup'), handle((req, res) => {
  const files = getUploadedFiles(req);
  if (!files[0]) throw new Error('Chưa chọn tệp ZIP sao lưu.');
  try {
    res.json(storage.validateBackupZip(files[0].path, files[0].originalname));
  } finally {
    cleanupTempFiles(files);
  }
}));

app.post('/api/backups/restore-upload', upload.single('backup'), handle((req, res) => {
  const files = getUploadedFiles(req);
  if (!files[0]) throw new Error('Chưa chọn tệp ZIP sao lưu.');
  try {
    res.json(storage.restoreBackupFromZip(files[0].path));
  } finally {
    cleanupTempFiles(files);
  }
}));

// Global error fallback for multer size limits etc.
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  res.status(400).json({ error: err.message || 'Lỗi xử lý yêu cầu.' });
});

  if (staticDir && fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  return app;
}
