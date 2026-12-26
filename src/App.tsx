import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { MiniPlayer } from './components/layout/MiniPlayer';
import { ToastHost } from './components/layout/ToastHost';
import { DictionaryView } from './components/modules/DictionaryView';
import { SkeletonRows } from './components/ui/primitives';
import { api } from './lib/api';
import { useStudioStore } from './store/useStudioStore';

// Lazy-load major workspace modules for fast desktop startup & low memory usage
const OverviewView = lazy(() =>
  import('./components/modules/OverviewView').then((m) => ({ default: m.OverviewView }))
);
const ListeningView = lazy(() =>
  import('./components/modules/ListeningView').then((m) => ({ default: m.ListeningView }))
);
const FlashcardsView = lazy(() =>
  import('./components/modules/FlashcardsView').then((m) => ({ default: m.FlashcardsView }))
);
const ReadingView = lazy(() =>
  import('./components/modules/ReadingView').then((m) => ({ default: m.ReadingView }))
);
const DocumentsView = lazy(() =>
  import('./components/modules/DocumentsView').then((m) => ({ default: m.DocumentsView }))
);
const NotesView = lazy(() =>
  import('./components/modules/NotesView').then((m) => ({ default: m.NotesView }))
);
const AIChatView = lazy(() =>
  import('./components/modules/AIChatView').then((m) => ({ default: m.AIChatView }))
);
const SettingsView = lazy(() =>
  import('./components/modules/SettingsView').then((m) => ({ default: m.SettingsView }))
);

export default function App() {
  const activeModule = useStudioStore((s) => s.activeModule);
  const dictSplitOpen = useStudioStore((s) => s.dictSplitOpen);
  const setDictSplitOpen = useStudioStore((s) => s.setDictSplitOpen);
  const setTheme = useStudioStore((s) => s.setTheme);
  const setIsOnline = useStudioStore((s) => s.setIsOnline);
  const setSkipSeconds = useStudioStore((s) => s.setSkipSeconds);

  const [storageBytes, setStorageBytes] = useState(0);
  const [dataMode, setDataMode] = useState<string>('portable');

  const refreshStorageSummary = useCallback(() => {
    api
      .getStorageStats()
      .then((s) => {
        setStorageBytes(s.totalBytes);
        setDataMode(s.mode);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    // Restore saved theme immediately
    const saved = localStorage.getItem('als-theme');
    if (saved === 'dark' || saved === 'light') {
      setTheme(saved);
    } else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      setTheme('dark');
    }

    // Load persisted preferences from local data/config/settings.json
    api
      .getSettings()
      .then((st) => {
        if (st.audioSkipSeconds) setSkipSeconds(st.audioSkipSeconds);
      })
      .catch(() => {});

    refreshStorageSummary();

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [setTheme, setIsOnline, setSkipSeconds, refreshStorageSummary]);

  const renderActiveModule = () => {
    switch (activeModule) {
      case 'overview':
        return <OverviewView />;
      case 'listening':
        return <ListeningView />;
      case 'flashcards':
        return <FlashcardsView />;
      case 'dictionary':
        return <DictionaryView />;
      case 'reading':
        return <ReadingView />;
      case 'documents':
        return <DocumentsView />;
      case 'notes':
        return <NotesView />;
      case 'chat':
        return <AIChatView />;
      case 'settings':
        return <SettingsView onStorageChanged={refreshStorageSummary} />;
      default:
        return <OverviewView />;
    }
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F6F7F9] text-[#0F172A] dark:bg-[#0D1117] dark:text-[#E6EDF3]">
      <Sidebar storageBytes={storageBytes} dataMode={dataMode} />

      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        <Header />

        <div className="flex flex-1 min-h-0 overflow-hidden">
          <main className="flex-1 min-w-0 overflow-y-auto">
            <Suspense
              fallback={
                <div className="mx-auto max-w-5xl p-6">
                  <SkeletonRows count={5} />
                </div>
              }
            >
              {renderActiveModule()}
            </Suspense>
          </main>

          {dictSplitOpen && activeModule !== 'dictionary' && (
            <div className="hidden lg:block w-[390px] shrink-0 h-full overflow-hidden">
              <DictionaryView compact onClose={() => setDictSplitOpen(false)} />
            </div>
          )}
        </div>

        <MiniPlayer />
      </div>

      <ToastHost />
    </div>
  );
}
