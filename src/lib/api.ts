import type {
  AppSettings,
  BackupEntry,
  BackupValidationReport,
  CardProgress,
  ChatConversationMeta,
  ChatMessage,
  DictionaryBookmark,
  DictionaryHistoryEntry,
  DocumentItem,
  Flashcard,
  FlashcardDeckFull,
  FlashcardDeckMeta,
  ListeningBook,
  ListeningTrack,
  NoteItem,
  OverviewResponse,
  ProvidersFile,
  ReadingPassage,
  ReadingProgress,
  ReadingResult,
  StorageStats,
} from '../types/app';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  if (!resp.ok) {
    let message = `Yêu cầu thất bại (${resp.status})`;
    try {
      const body = (await resp.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return resp.json() as Promise<T>;
}

const jsonHeaders = { 'Content-Type': 'application/json' };

export const api = {
  getOverview: () => request<OverviewResponse>('/api/overview'),
  getStorageStats: () => request<StorageStats>('/api/storage/stats'),
  clearCache: () => request<{ freedBytes: number }>('/api/storage/clear-cache', { method: 'POST' }),

  // Settings & AI Providers
  getSettings: () => request<AppSettings>('/api/settings'),
  saveSettings: (patch: Partial<AppSettings>) =>
    request<AppSettings>('/api/settings', { method: 'PUT', headers: jsonHeaders, body: JSON.stringify(patch) }),
  getProviders: () => request<ProvidersFile>('/api/providers'),
  saveProviders: (data: ProvidersFile) =>
    request<ProvidersFile>('/api/providers', { method: 'PUT', headers: jsonHeaders, body: JSON.stringify(data) }),
  saveProviderKey: async (id: string, value: string): Promise<ProvidersFile> => {
    if (window.electronAPI?.isElectron) {
      await window.electronAPI.storeEncryptedKey(id, value);
    }
    return request<ProvidersFile>(`/api/providers/${encodeURIComponent(id)}/key`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ value }),
    });
  },
  testProvider: (id: string) =>
    request<{ ok: boolean; message: string; latencyMs: number }>(`/api/providers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),

  // Listening Books
  getBooks: () => request<ListeningBook[]>('/api/listening/books'),
  createBook: (payload: { title: string; author?: string; level?: string; description?: string }) =>
    request<ListeningBook>('/api/listening/books', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(payload),
    }),
  updateBook: (bookId: string, payload: { title?: string; author?: string; level?: string; description?: string }) =>
    request<ListeningBook>(`/api/listening/books/${encodeURIComponent(bookId)}`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify(payload),
    }),
  deleteBook: (bookId: string) =>
    request<{ ok: boolean }>(`/api/listening/books/${encodeURIComponent(bookId)}`, { method: 'DELETE' }),
  addFolder: (bookId: string, name: string, parentPath = '') =>
    request<ListeningBook>(`/api/listening/books/${encodeURIComponent(bookId)}/folders`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ name, parentPath }),
    }),
  deleteFolder: (bookId: string, folderPath: string) =>
    request<{ book: ListeningBook; deletedTracks: number; deletedFolders: number }>(
      `/api/listening/books/${encodeURIComponent(bookId)}/folders`,
      {
        method: 'DELETE',
        headers: jsonHeaders,
        body: JSON.stringify({ folderPath }),
      }
    ),
  uploadBookCover: (bookId: string, file: File) => {
    const fd = new FormData();
    fd.append('cover', file);
    return request<ListeningBook>(`/api/listening/books/${encodeURIComponent(bookId)}/cover`, {
      method: 'POST',
      body: fd,
    });
  },
  uploadAudioFiles: async (
    bookId: string,
    folderPath: string,
    files: File[],
    relativePaths?: string[],
    options?: {
      keepCompanionFiles?: boolean;
      onProgress?: (done: number, total: number) => void;
    }
  ) => {
    const BATCH_SIZE = 20;
    let totalAdded = 0;
    let totalCopied = 0;
    let lastBook: ListeningBook | null = null;
    for (let i = 0; i < files.length; i += BATCH_SIZE) {
      const batchFiles = files.slice(i, i + BATCH_SIZE);
      const batchRels = relativePaths ? relativePaths.slice(i, i + BATCH_SIZE) : undefined;
      const fd = new FormData();
      fd.append('folderPath', folderPath);
      if (options?.keepCompanionFiles) fd.append('keepCompanionFiles', 'true');
      if (batchRels) fd.append('relativePaths', JSON.stringify(batchRels));
      batchFiles.forEach((f) => fd.append('files', f));
      const res = await request<{ book: ListeningBook; addedCount: number; copiedFiles?: number }>(
        `/api/listening/books/${encodeURIComponent(bookId)}/audio`,
        { method: 'POST', body: fd }
      );
      lastBook = res.book;
      totalAdded += res.addedCount;
      totalCopied += res.copiedFiles ?? batchFiles.length;
      options?.onProgress?.(Math.min(i + batchFiles.length, files.length), files.length);
    }
    if (!lastBook) {
      throw new Error('Không có tệp nào được tải lên.');
    }
    return { book: lastBook, addedCount: totalAdded, copiedFiles: totalCopied };
  },
  updateTrack: (
    bookId: string,
    trackId: string,
    patch: { lastPosition?: number; duration?: number; completed?: boolean; title?: string }
  ) =>
    request<ListeningTrack>(
      `/api/listening/books/${encodeURIComponent(bookId)}/tracks/${encodeURIComponent(trackId)}`,
      { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(patch) }
    ),
  deleteTrack: (bookId: string, trackId: string) =>
    request<ListeningBook>(
      `/api/listening/books/${encodeURIComponent(bookId)}/tracks/${encodeURIComponent(trackId)}`,
      { method: 'DELETE' }
    ),

  // Flashcards
  getDecks: () => request<FlashcardDeckMeta[]>('/api/flashcards/decks'),
  createDeck: (payload: { title: string; description?: string; category?: string }) =>
    request<FlashcardDeckFull>('/api/flashcards/decks', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(payload),
    }),
  getDeckFull: (deckId: string) => request<FlashcardDeckFull>(`/api/flashcards/decks/${encodeURIComponent(deckId)}`),
  deleteDeck: (deckId: string) =>
    request<{ ok: boolean }>(`/api/flashcards/decks/${encodeURIComponent(deckId)}`, { method: 'DELETE' }),
  saveCardsBatch: (deckId: string, cards: Array<Partial<Flashcard> & { word: string }>) =>
    request<FlashcardDeckFull>(`/api/flashcards/decks/${encodeURIComponent(deckId)}/cards`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ cards }),
    }),
  deleteCard: (deckId: string, cardId: string) =>
    request<FlashcardDeckFull>(
      `/api/flashcards/decks/${encodeURIComponent(deckId)}/cards/${encodeURIComponent(cardId)}`,
      { method: 'DELETE' }
    ),
  uploadCardMedia: (deckId: string, cardId: string, kind: 'image' | 'audio' | 'file', file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<Flashcard>(
      `/api/flashcards/decks/${encodeURIComponent(deckId)}/cards/${encodeURIComponent(cardId)}/media/${kind}`,
      { method: 'POST', body: fd }
    );
  },
  removeCardMedia: (deckId: string, cardId: string, kind: 'image' | 'audio' | 'file') =>
    request<Flashcard>(
      `/api/flashcards/decks/${encodeURIComponent(deckId)}/cards/${encodeURIComponent(cardId)}/media/${kind}`,
      { method: 'DELETE' }
    ),
  reviewCard: (deckId: string, cardId: string, rating: 'again' | 'hard' | 'good' | 'easy') =>
    request<CardProgress>(`/api/flashcards/decks/${encodeURIComponent(deckId)}/review`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ cardId, rating }),
    }),
  generateFlashcards: (form: {
    sourceText?: string;
    file?: File | null;
    count?: number;
    topic?: string;
    mode?: 'auto' | 'ai';
    providerId?: string;
  }) => {
    const fd = new FormData();
    if (form.sourceText) fd.append('sourceText', form.sourceText);
    if (form.count) fd.append('count', String(form.count));
    if (form.topic) fd.append('topic', form.topic);
    if (form.mode) fd.append('mode', form.mode);
    if (form.providerId) fd.append('providerId', form.providerId);
    if (form.file) fd.append('file', form.file);
    return request<{
      cards: Array<Omit<Flashcard, 'id' | 'createdAt' | 'updatedAt'>>;
      mode: string;
      providerName?: string;
      model?: string;
    }>('/api/flashcards/ai-generate', { method: 'POST', body: fd });
  },
  importQuiz: (form: {
    sourceText?: string;
    file?: File | null;
    count?: number;
    topic?: string;
    mode?: 'auto' | 'ai';
    providerId?: string;
  }) => {
    const fd = new FormData();
    if (form.sourceText) fd.append('sourceText', form.sourceText);
    if (form.count) fd.append('count', String(form.count));
    if (form.topic) fd.append('topic', form.topic);
    if (form.mode) fd.append('mode', form.mode);
    if (form.providerId) fd.append('providerId', form.providerId);
    if (form.file) fd.append('file', form.file);
    return request<{
      questions: Array<{
        id: string;
        type: 'mcq' | 'tfng' | 'fill';
        prompt: string;
        options: string[];
        answer: string;
        explanation: string;
      }>;
      mode: string;
      providerName?: string;
      model?: string;
    }>('/api/quiz/import', { method: 'POST', body: fd });
  },

  // Reading
  getPassages: () => request<ReadingPassage[]>('/api/reading/passages'),
  savePassage: (passage: Partial<ReadingPassage> & { title: string; content: string }) =>
    request<ReadingPassage>('/api/reading/passages', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(passage),
    }),
  deletePassage: (id: string) =>
    request<{ ok: boolean }>(`/api/reading/passages/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getReadingResults: () => request<ReadingResult[]>('/api/reading/results'),
  saveReadingResult: (result: Omit<ReadingResult, 'id' | 'completedAt'>) =>
    request<ReadingResult>('/api/reading/results', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(result),
    }),
  getReadingProgressMap: () => request<Record<string, ReadingProgress>>('/api/reading/progress'),
  saveReadingProgress: (
    passageId: string,
    payload: { answers: Record<string, string>; totalQuestions: number; elapsedSeconds: number }
  ) =>
    request<ReadingProgress>(`/api/reading/progress/${encodeURIComponent(passageId)}`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify(payload),
    }),
  resetReadingProgress: (passageId: string) =>
    request<{ ok: boolean }>(`/api/reading/progress/${encodeURIComponent(passageId)}`, {
      method: 'DELETE',
    }),

  // Documents
  getDocuments: () => request<DocumentItem[]>('/api/documents'),
  getDocumentText: (id: string) => request<{ text: string }>(`/api/documents/${encodeURIComponent(id)}/text`),
  uploadDocument: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ document: DocumentItem; warnings: string[] }>('/api/documents/upload', {
      method: 'POST',
      body: fd,
    });
  },
  deleteDocument: (id: string) =>
    request<{ ok: boolean }>(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Notes
  getNotes: () => request<NoteItem[]>('/api/notes'),
  getNote: (id: string) => request<{ meta: NoteItem; content: string }>(`/api/notes/${encodeURIComponent(id)}`),
  saveNote: (payload: { id?: string; title: string; folder?: string; tags?: string[]; content: string }) =>
    request<{ meta: NoteItem; content: string }>('/api/notes', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(payload),
    }),
  deleteNote: (id: string) =>
    request<{ ok: boolean }>(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Dictionary
  getBookmarks: () => request<DictionaryBookmark[]>('/api/dictionary/bookmarks'),
  toggleBookmark: (word: string, note = '') =>
    request<DictionaryBookmark[]>('/api/dictionary/bookmarks/toggle', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ word, note }),
    }),
  getDictionaryHistory: () => request<DictionaryHistoryEntry[]>('/api/dictionary/history'),
  recordDictionaryLookup: (word: string, source = 'Dictionary') =>
    request<DictionaryHistoryEntry[]>('/api/dictionary/history', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ word, source }),
    }),
  aiLookupWord: (word: string) =>
    request<Omit<Flashcard, 'id' | 'createdAt' | 'updatedAt'>>('/api/dictionary/ai-lookup', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ word }),
    }),

  // Chats
  getChats: () => request<ChatConversationMeta[]>('/api/chats'),
  getChatMessages: (id: string) => request<ChatMessage[]>(`/api/chats/${encodeURIComponent(id)}`),
  createChat: (payload?: { providerId?: string; modelName?: string; title?: string }) =>
    request<ChatConversationMeta>('/api/chats', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(payload || {}),
    }),
  deleteChat: (id: string) =>
    request<{ ok: boolean }>(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sendChatMessage: (chatId: string, content: string, providerId?: string, contextText?: string) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
      `/api/chats/${encodeURIComponent(chatId)}/send`,
      { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ content, providerId, contextText }) }
    ),

  // Backups
  getBackups: () => request<BackupEntry[]>('/api/backups'),
  createBackup: () => request<BackupEntry>('/api/backups/create', { method: 'POST' }),
  restoreBackup: (fileName: string) =>
    request<{ restoredFiles: number; report: BackupValidationReport }>(
      `/api/backups/${encodeURIComponent(fileName)}/restore`,
      { method: 'POST' }
    ),
  deleteBackup: (fileName: string) =>
    request<{ ok: boolean }>(`/api/backups/${encodeURIComponent(fileName)}`, { method: 'DELETE' }),
  validateBackupUpload: (file: File) => {
    const fd = new FormData();
    fd.append('backup', file);
    return request<BackupValidationReport>('/api/backups/validate-upload', { method: 'POST', body: fd });
  },
  restoreBackupUpload: (file: File) => {
    const fd = new FormData();
    fd.append('backup', file);
    return request<{ restoredFiles: number; report: BackupValidationReport }>('/api/backups/restore-upload', {
      method: 'POST',
      body: fd,
    });
  },
};
