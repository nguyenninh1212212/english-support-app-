export type {
  AIProviderConfig,
  AIProviderType,
  AppSettings,
  BackupEntry,
  BackupValidationReport,
  CardProgress,
  ChatConversationMeta,
  ChatMessage,
  DictionaryBookmark,
  DictionaryHistoryEntry,
  DocumentCategory,
  DocumentItem,
  Flashcard,
  FlashcardDeckFull,
  FlashcardDeckMeta,
  ListeningBook,
  ListeningFolder,
  ListeningTrack,
  NoteItem,
  ProvidersFile,
  ReadingPassage,
  ReadingProgress,
  ReadingQuestion,
  ReadingResult,
  StorageCategoryStat,
  StorageStats,
} from '../../server/types';

export type ActiveModule =
  | 'overview'
  | 'listening'
  | 'flashcards'
  | 'dictionary'
  | 'reading'
  | 'documents'
  | 'notes'
  | 'chat'
  | 'settings';

export interface OverviewResponse {
  counts: {
    books: number;
    tracks: number;
    completedTracks: number;
    decks: number;
    cards: number;
    dueCards: number;
    passages: number;
    notes: number;
    documents: number;
    chats: number;
  };
  recentTracks: Array<{
    bookId: string;
    bookTitle: string;
    coverRelativePath?: string;
    track: import('../../server/types').ListeningTrack;
  }>;
  dueDecks: import('../../server/types').FlashcardDeckMeta[];
  recentNotes: import('../../server/types').NoteItem[];
  storage: import('../../server/types').StorageStats;
}

export interface ToastItem {
  id: string;
  message: string;
  variant: 'info' | 'success' | 'error';
}

export type StudyMode =
  | 'flash-check'
  | 'small-batch'
  | 'smart-srs'
  | 'flip'
  | 'mcq'
  | 'match-meaning'
  | 'match-image'
  | 'match-example'
  | 'type-word'
  | 'rewrite-sentence'
  | 'rewrite-meaning'
  | 'cloze'
  | 'scramble'
  | 'dictation'
  | 'speaking'
  | 'wrong-review';

declare global {
  interface Window {
    electronAPI?: {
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
      importAudioFolder: (payload: {
        bookId: string;
        targetFolderPath?: string;
        mode: 'copy' | 'move';
      }) => Promise<{
        canceled: boolean;
        book?: import('../../server/types').ListeningBook;
        addedCount?: number;
        copiedFiles?: number;
        sourceName?: string;
        sourceRemoved?: boolean;
        leftoverCount?: number;
        mode?: 'copy' | 'move';
      }>;
      importAudioFiles: (payload: {
        bookId: string;
        targetFolderPath?: string;
        mode: 'copy' | 'move';
      }) => Promise<{
        canceled: boolean;
        book?: import('../../server/types').ListeningBook;
        addedCount?: number;
        copiedFiles?: number;
        mode?: 'copy' | 'move';
      }>;
      openCambridgeWindow: (word?: string) => Promise<void>;
      openExternalUrl: (url: string) => Promise<void>;
      storeEncryptedKey: (providerId: string, secretValue: string) => Promise<boolean>;
      getDataDirectoryInfo: () => Promise<{ dataDir: string; mode: string; isPortable: boolean }>;
    };
  }
}
