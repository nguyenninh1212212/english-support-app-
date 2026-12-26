import { create } from 'zustand';
import type { ActiveModule, ListeningTrack, ToastItem } from '../types/app';
import { api } from '../lib/api';

export interface ActiveAudioItem {
  bookId: string;
  bookTitle: string;
  coverRelativePath?: string;
  track: ListeningTrack;
}

interface StudioState {
  activeModule: ActiveModule;
  setActiveModule: (module: ActiveModule) => void;

  sidebarCollapsed: boolean;
  toggleSidebar: () => void;

  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;
  toggleTheme: () => void;

  isOnline: boolean;
  setIsOnline: (online: boolean) => void;

  // Split-screen Cambridge Dictionary drawer
  dictSplitOpen: boolean;
  dictQuery: string;
  dictSource: string;
  openDictLookup: (word: string, source?: string, split?: boolean) => void;
  setDictSplitOpen: (open: boolean) => void;

  // Global Audio Player
  audioQueue: ActiveAudioItem[];
  currentAudio: ActiveAudioItem | null;
  isPlaying: boolean;
  playbackRate: number;
  volume: number;
  loopMode: 'off' | 'one' | 'all';
  abPointA: number | null;
  abPointB: number | null;
  skipSeconds: 5 | 10 | 15;
  setSkipSeconds: (s: 5 | 10 | 15) => void;
  playTrack: (item: ActiveAudioItem, queue?: ActiveAudioItem[]) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setVolume: (vol: number) => void;
  cycleLoopMode: () => void;
  setABPointA: (t: number | null) => void;
  setABPointB: (t: number | null) => void;
  playNextTrack: () => void;
  playPrevTrack: () => void;
  updateCurrentTrackMeta: (patch: Partial<ListeningTrack>) => void;
  clearAudio: () => void;

  // Selected cross-module context
  selectedBookId: string | null;
  setSelectedBookId: (id: string | null) => void;
  selectedDeckId: string | null;
  setSelectedDeckId: (id: string | null) => void;
  selectedReadingId: string | null;
  setSelectedReadingId: (id: string | null) => void;

  // Toast notifications
  toasts: ToastItem[];
  pushToast: (message: string, variant?: 'info' | 'success' | 'error') => void;
  dismissToast: (id: string) => void;
}

export const useStudioStore = create<StudioState>((set, get) => ({
  activeModule: 'overview',
  setActiveModule: (activeModule) => set({ activeModule }),

  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  theme: 'light',
  setTheme: (theme) => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
      localStorage.setItem('als-theme', theme);
    }
    set({ theme });
  },
  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },

  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  setIsOnline: (isOnline) => set({ isOnline }),

  dictSplitOpen: false,
  dictQuery: '',
  dictSource: 'Dictionary',
  openDictLookup: (word, source = 'Workspace', split = true) => {
    const trimmed = word.trim();
    if (trimmed) {
      void api.recordDictionaryLookup(trimmed, source).catch(() => {});
    }
    if (split) {
      set({ dictQuery: trimmed, dictSource: source, dictSplitOpen: true });
    } else {
      set({ dictQuery: trimmed, dictSource: source, activeModule: 'dictionary', dictSplitOpen: false });
    }
  },
  setDictSplitOpen: (dictSplitOpen) => set({ dictSplitOpen }),

  audioQueue: [],
  currentAudio: null,
  isPlaying: false,
  playbackRate: 1,
  volume: 0.9,
  loopMode: 'off',
  abPointA: null,
  abPointB: null,
  skipSeconds: 10,
  setSkipSeconds: (skipSeconds) => set({ skipSeconds }),

  playTrack: (item, queue) => {
    set({
      currentAudio: item,
      audioQueue: queue && queue.length > 0 ? queue : get().audioQueue.length > 0 ? get().audioQueue : [item],
      isPlaying: true,
      abPointA: null,
      abPointB: null,
    });
  },
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setPlaybackRate: (playbackRate) => set({ playbackRate: Math.min(2, Math.max(0.5, playbackRate)) }),
  setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)) }),
  cycleLoopMode: () => {
    const cur = get().loopMode;
    set({ loopMode: cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off' });
  },
  setABPointA: (abPointA) => set({ abPointA }),
  setABPointB: (abPointB) => set({ abPointB }),
  playNextTrack: () => {
    const { audioQueue, currentAudio } = get();
    if (!currentAudio || audioQueue.length === 0) return;
    const idx = audioQueue.findIndex((i) => i.track.id === currentAudio.track.id);
    const nextIdx = (idx + 1) % audioQueue.length;
    set({ currentAudio: audioQueue[nextIdx], isPlaying: true, abPointA: null, abPointB: null });
  },
  playPrevTrack: () => {
    const { audioQueue, currentAudio } = get();
    if (!currentAudio || audioQueue.length === 0) return;
    const idx = audioQueue.findIndex((i) => i.track.id === currentAudio.track.id);
    const prevIdx = (idx - 1 + audioQueue.length) % audioQueue.length;
    set({ currentAudio: audioQueue[prevIdx], isPlaying: true, abPointA: null, abPointB: null });
  },
  updateCurrentTrackMeta: (patch) => {
    const cur = get().currentAudio;
    if (!cur) return;
    const updated = { ...cur, track: { ...cur.track, ...patch } };
    set({
      currentAudio: updated,
      audioQueue: get().audioQueue.map((q) => (q.track.id === cur.track.id ? updated : q)),
    });
  },
  clearAudio: () => set({ currentAudio: null, isPlaying: false, abPointA: null, abPointB: null }),

  selectedBookId: null,
  setSelectedBookId: (selectedBookId) => set({ selectedBookId }),
  selectedDeckId: null,
  setSelectedDeckId: (selectedDeckId) => set({ selectedDeckId }),
  selectedReadingId: null,
  setSelectedReadingId: (selectedReadingId) => set({ selectedReadingId }),

  toasts: [],
  pushToast: (message, variant = 'info') => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, variant }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3600);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
