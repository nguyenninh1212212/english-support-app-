import React, { useState } from 'react';
import { BookOpen, Moon, Search, Sun, WifiOff } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import type { ActiveModule } from '../../types/app';

const MODULE_TITLES: Record<ActiveModule, string> = {
  overview: 'Tổng quan học tập',
  listening: 'Thư viện Listening theo sách',
  flashcards: 'Flashcards & Spaced Repetition',
  dictionary: 'Cambridge Dictionary',
  reading: 'Luyện đọc hiểu Reading',
  documents: 'Quản lý tài liệu cục bộ',
  notes: 'Ghi chú Markdown',
  chat: 'Trò chuyện AI học tập',
  settings: 'Cài đặt & Sao lưu dữ liệu',
};

export function Header() {
  const activeModule = useStudioStore((s) => s.activeModule);
  const theme = useStudioStore((s) => s.theme);
  const toggleTheme = useStudioStore((s) => s.toggleTheme);
  const isOnline = useStudioStore((s) => s.isOnline);
  const openDictLookup = useStudioStore((s) => s.openDictLookup);
  const dictSplitOpen = useStudioStore((s) => s.dictSplitOpen);
  const setDictSplitOpen = useStudioStore((s) => s.setDictSplitOpen);
  const [quickWord, setQuickWord] = useState('');

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickWord.trim()) return;
    openDictLookup(quickWord.trim(), MODULE_TITLES[activeModule], activeModule !== 'dictionary');
    setQuickWord('');
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-6 border-b border-[#E2E8F0] bg-white px-6 dark:border-[#21262D] dark:bg-[#11161D]">
      <div className="min-w-0 flex items-center gap-3">
        <h1 className="font-display truncate text-[15px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
          {MODULE_TITLES[activeModule]}
        </h1>
        {!isOnline && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309] dark:text-[#FBBF24] whitespace-nowrap shrink-0">
            <WifiOff className="h-3.5 w-3.5" />
            Ngoại tuyến
          </span>
        )}
      </div>

      <form onSubmit={handleLookup} className="hidden md:flex max-w-xs flex-1 items-center">
        <div className="relative w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
          <input
            type="text"
            value={quickWord}
            onChange={(e) => setQuickWord(e.target.value)}
            placeholder="Tra nhanh Cambridge..."
            className="h-8 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3] dark:focus:border-[#60A5FA]"
          />
        </div>
      </form>

      <div className="flex items-center gap-2 shrink-0">
        {activeModule !== 'dictionary' && (
          <button
            onClick={() => setDictSplitOpen(!dictSplitOpen)}
            title="Chia đôi màn hình với Cambridge Dictionary"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#C9D1D9] dark:hover:bg-[#21262D] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5" />
            {dictSplitOpen ? 'Đóng từ điển' : 'Tra từ'}
          </button>
        )}
        <button
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
          aria-label="Đổi giao diện sáng tối"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#94A3B8] dark:hover:bg-[#21262D] dark:hover:text-[#F8FAFC] cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>
    </header>
  );
}
