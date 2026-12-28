export type AIProviderType =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'deepseek'
  | 'ollama'
  | 'lmstudio'
  | 'custom';

export interface AppSettings {
  schemaVersion: number;
  dataDirectoryMode: 'portable' | 'custom' | 'userData';
  customDataDirectory: string;
  language: 'vi' | 'en';
  theme: 'light' | 'dark' | 'system';
  audioSkipSeconds: 5 | 10 | 15;
  autoResumeAudio: boolean;
  autoBackupEnabled: boolean;
  autoBackupIntervalMinutes: number;
  offlineModeOnly: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AIProviderConfig {
  id: string;
  type: AIProviderType;
  name: string;
  enabled: boolean;
  baseUrl: string;
  modelName: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  keySource: 'env' | 'encrypted' | 'none';
  hasKey: boolean;
  envVarName?: string;
  lastTestedAt?: string;
  lastTestStatus?: 'ok' | 'error';
  lastTestMessage?: string;
}

export interface ProvidersFile {
  schemaVersion: number;
  defaultProviderId: string;
  taskDefaults: {
    chat: string;
    flashcards: string;
    reading: string;
    summarization: string;
  };
  providers: AIProviderConfig[];
  updatedAt: string;
}

export interface ListeningTrack {
  id: string;
  title: string;
  fileName: string;
  relativePath: string; // relative to data/listening/
  folderPath: string; // e.g. "Test 01" or "Unit 01/Part A"
  duration: number;
  sizeBytes: number;
  order: number;
  lastPosition: number;
  completed: boolean;
  lastPlayedAt?: string;
  addedAt: string;
}

export interface ListeningFolder {
  id: string;
  name: string;
  relativePath: string; // e.g. "Test 01"
  parentPath: string; // "" for root
  order: number;
}

export interface ListeningBook {
  id: string;
  title: string;
  slug: string; // folder name inside data/listening/books/
  author: string;
  level: string;
  description: string;
  coverRelativePath?: string; // relative to data/listening/
  folders: ListeningFolder[];
  tracks: ListeningTrack[];
  createdAt: string;
  updatedAt: string;
}

export interface Flashcard {
  id: string;
  word: string;
  ipa: string;
  partOfSpeech: string;
  meaningVi: string;
  definitionEn: string;
  example: string;
  exampleTranslation: string;
  imageRelativePath?: string;
  audioRelativePath?: string;
  attachmentRelativePath?: string;
  attachmentName?: string;
  synonyms: string[];
  antonyms: string[];
  notes: string;
  topic: string;
  createdAt: string;
  updatedAt: string;
}

export interface CardProgress {
  cardId: string;
  easeFactor: number; // SM-2 default 2.5
  intervalDays: number;
  repetitions: number;
  lapses: number;
  mastery: number; // 0..5
  lastReviewedAt?: string;
  nextReviewAt: string;
  wrongCount: number;
  correctCount: number;
  lastResult?: 'again' | 'hard' | 'good' | 'easy';
}

export interface FlashcardDeckMeta {
  id: string;
  title: string;
  slug: string; // folder name in data/flashcards/decks/
  description: string;
  category: string;
  cardCount: number;
  dueCount: number;
  wrongCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardDeckFull {
  meta: FlashcardDeckMeta;
  cards: Flashcard[];
  progress: Record<string, CardProgress>;
}

export interface ReadingQuestion {
  id: string;
  type: 'mcq' | 'tfng' | 'fill';
  prompt: string;
  options?: string[];
  answer: string;
  explanation: string;
}

export interface ReadingPassage {
  id: string;
  title: string;
  source: string;
  level: string;
  topic: string;
  content: string;
  wordCount: number;
  estimatedMinutes: number;
  questions: ReadingQuestion[];
  createdAt: string;
  updatedAt: string;
}

export interface ReadingResult {
  id: string;
  passageId: string;
  passageTitle: string;
  score: number;
  total: number;
  percentage: number;
  answers: Record<string, string>;
  durationSeconds: number;
  completedAt: string;
}

export interface ReadingProgress {
  passageId: string;
  answers: Record<string, string>;
  answeredCount: number;
  totalQuestions: number;
  elapsedSeconds: number;
  completed: boolean;
  lastResult?: ReadingResult;
  updatedAt: string;
}

export type DocumentCategory = 'pdf' | 'word' | 'excel' | 'slides' | 'extracted';

export interface DocumentItem {
  id: string;
  name: string;
  originalName: string;
  category: DocumentCategory;
  extension: string;
  mimeType: string;
  relativePath: string; // relative to data/
  extractedRelativePath?: string; // relative to data/
  sizeBytes: number;
  previewText: string;
  createdAt: string;
  updatedAt: string;
}

export interface NoteItem {
  id: string;
  title: string;
  fileName: string;
  folder: string;
  tags: string[];
  excerpt: string;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  providerId?: string;
  modelName?: string;
  createdAt: string;
}

export interface ChatConversationMeta {
  id: string;
  title: string;
  providerId: string;
  modelName: string;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: string;
  updatedAt: string;
}

export interface DictionaryBookmark {
  id: string;
  word: string;
  url: string;
  note: string;
  createdAt: string;
}

export interface DictionaryHistoryEntry {
  id: string;
  word: string;
  url: string;
  source: string;
  lookedUpAt: string;
}

export interface StorageCategoryStat {
  key: string;
  label: string;
  bytes: number;
  fileCount: number;
}

export interface StorageStats {
  dataDir: string;
  mode: 'portable' | 'custom' | 'userData';
  isElectron: boolean;
  totalBytes: number;
  totalFiles: number;
  cacheBytes: number;
  categories: StorageCategoryStat[];
  lastBackupAt?: string;
}

export interface BackupEntry {
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  schemaVersion: number;
  fileCount: number;
  appVersion: string;
  valid: boolean;
}

export interface BackupValidationReport {
  valid: boolean;
  fileName: string;
  schemaVersion?: number;
  fileCount: number;
  totalUncompressedBytes: number;
  categories: string[];
  errors: string[];
  manifestCreatedAt?: string;
}
