import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ExternalLink,
  Home,
  Layers,
  Loader2,
  RotateCw,
  Search,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, formatShortDate, speakEnglishWord } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { DictionaryBookmark, DictionaryHistoryEntry, FlashcardDeckMeta } from '../../types/app';
import { Button, Input, Modal, Textarea } from '../ui/primitives';

export function DictionaryView({ compact = false, onClose }: { compact?: boolean; onClose?: () => void }) {
  const dictQuery = useStudioStore((s) => s.dictQuery);
  const dictSource = useStudioStore((s) => s.dictSource);
  const isOnline = useStudioStore((s) => s.isOnline);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [inputWord, setInputWord] = useState(dictQuery || '');
  const [navStack, setNavStack] = useState<string[]>([dictQuery || '']);
  const [navIndex, setNavIndex] = useState(0);
  const [bookmarks, setBookmarks] = useState<DictionaryBookmark[]>([]);
  const [history, setHistory] = useState<DictionaryHistoryEntry[]>([]);
  const [decks, setDecks] = useState<FlashcardDeckMeta[]>([]);
  const [activeTab, setActiveTab] = useState<'bookmarks' | 'history'>('bookmarks');

  // Add to Flashcard Modal
  const [addCardOpen, setAddCardOpen] = useState(false);
  const [targetDeckId, setTargetDeckId] = useState('');
  const [aiFilling, setAiFilling] = useState(false);
  const [cardDraft, setCardDraft] = useState({
    word: '',
    ipa: '',
    partOfSpeech: 'noun',
    meaningVi: '',
    definitionEn: '',
    example: '',
    exampleTranslation: '',
  });

  const currentWord = navStack[navIndex] || '';
  const targetUrl = currentWord
    ? `https://dictionary.cambridge.org/dictionary/english/${encodeURIComponent(currentWord.toLowerCase())}`
    : 'https://dictionary.cambridge.org/';

  const loadLocalData = useCallback(async () => {
    try {
      const [bm, hist, dk] = await Promise.all([
        api.getBookmarks(),
        api.getDictionaryHistory(),
        api.getDecks(),
      ]);
      setBookmarks(bm);
      setHistory(hist);
      setDecks(dk);
      if (!targetDeckId && dk[0]) setTargetDeckId(dk[0].id);
    } catch {
      // ignore offline load error
    }
  }, [targetDeckId]);

  useEffect(() => {
    void loadLocalData();
  }, [loadLocalData]);

  useEffect(() => {
    if (dictQuery && dictQuery !== navStack[navIndex]) {
      setInputWord(dictQuery);
      setNavStack((prev) => [...prev.slice(0, navIndex + 1), dictQuery]);
      setNavIndex((i) => i + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictQuery]);

  const navigateToWord = async (word: string) => {
    const clean = word.trim();
    setInputWord(clean);
    setNavStack((prev) => [...prev.slice(0, navIndex + 1), clean]);
    setNavIndex((i) => i + 1);
    if (clean) {
      const updated = await api.recordDictionaryLookup(clean, dictSource || 'Dictionary').catch(() => null);
      if (updated) setHistory(updated);
    }
  };

  const isBookmarked =
    Boolean(currentWord) &&
    bookmarks.some((b) => b.word.toLowerCase() === currentWord.toLowerCase());

  const handleToggleBookmark = async () => {
    if (!currentWord) return;
    try {
      const updated = await api.toggleBookmark(currentWord);
      setBookmarks(updated);
      pushToast(
        isBookmarked ? `Đã bỏ lưu "${currentWord}".` : `Đã lưu "${currentWord}" vào bookmark cục bộ.`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi lưu bookmark', 'error');
    }
  };

  const handleOpenExternalCambridge = async () => {
    if (window.electronAPI?.isElectron) {
      await window.electronAPI.openCambridgeWindow(currentWord);
    }
  };

  const openAddCardModal = (wordToSave: string) => {
    setCardDraft({
      word: wordToSave,
      ipa: '',
      partOfSpeech: 'noun',
      meaningVi: '',
      definitionEn: '',
      example: '',
      exampleTranslation: '',
    });
    setAddCardOpen(true);
  };

  const handleAiAutofill = async () => {
    if (!cardDraft.word.trim()) return;
    setAiFilling(true);
    try {
      const filled = await api.aiLookupWord(cardDraft.word.trim());
      setCardDraft({
        word: filled.word,
        ipa: filled.ipa,
        partOfSpeech: filled.partOfSpeech,
        meaningVi: filled.meaningVi,
        definitionEn: filled.definitionEn,
        example: filled.example,
        exampleTranslation: filled.exampleTranslation,
      });
      pushToast('Đã điền tự động phiên âm, nghĩa và ví dụ bằng AI.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể gọi AI tra cứu lúc này.', 'error');
    } finally {
      setAiFilling(false);
    }
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetDeckId || !cardDraft.word.trim()) return;
    try {
      await api.saveCardsBatch(targetDeckId, [cardDraft]);
      setAddCardOpen(false);
      pushToast(`Đã thêm "${cardDraft.word}" vào bộ Flashcard.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi thêm thẻ flashcard', 'error');
    }
  };

  return (
    <div className={cn('flex h-full flex-col bg-[#F6F7F9] dark:bg-[#0D1117]', compact && 'border-l border-[#E2E8F0] dark:border-[#21262D]')}>
      {/* Browser-like toolbar */}
      <div className="shrink-0 space-y-2 border-b border-[#E2E8F0] bg-white p-3 dark:border-[#21262D] dark:bg-[#11161D]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              onClick={() => navIndex > 0 && setNavIndex(navIndex - 1)}
              disabled={navIndex <= 0}
              title="Back"
              className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-35 dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => navIndex < navStack.length - 1 && setNavIndex(navIndex + 1)}
              disabled={navIndex >= navStack.length - 1}
              title="Forward"
              className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-35 dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              onClick={() => void loadLocalData()}
              title="Reload"
              className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              <RotateCw className="h-4 w-4" />
            </button>
            <button
              onClick={() => void navigateToWord('')}
              title="Home"
              className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
            >
              <Home className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {currentWord && (
              <>
                <button
                  onClick={() => speakEnglishWord(currentWord)}
                  title="Nghe phát âm"
                  className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
                >
                  <Volume2 className="h-4 w-4" />
                </button>
                <button
                  onClick={() => void handleToggleBookmark()}
                  title="Đánh dấu yêu thích"
                  className={cn(
                    'rounded p-1.5 hover:bg-[#F1F5F9] dark:hover:bg-[#21262D] cursor-pointer',
                    isBookmarked ? 'text-[#D97706] dark:text-[#FBBF24]' : 'text-[#475569] dark:text-[#94A3B8]'
                  )}
                >
                  <Bookmark className={cn('h-4 w-4', isBookmarked && 'fill-current')} />
                </button>
              </>
            )}
            {onClose && (
              <button
                onClick={onClose}
                title="Đóng bảng từ điển"
                className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void navigateToWord(inputWord);
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <Input
              value={inputWord}
              onChange={(e) => setInputWord(e.target.value)}
              placeholder="Nhập từ vựng tiếng Anh (ví dụ: resilient)..."
              className="pl-8 text-xs"
            />
          </div>
          <Button type="submit" variant="primary" size="sm">
            Tra cứu
          </Button>
        </form>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!isOnline && (
          <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/50 dark:text-[#FCD34D]">
            Đang ngoại tuyến: Cambridge Dictionary cần Internet để mở trực tiếp, nhưng bookmark và lịch sử tra cứu cục bộ vẫn sẵn sàng.
          </div>
        )}

        {/* Active Word Card / Safe Cambridge Launcher */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
                dictionary.cambridge.org
              </div>
              <h3 className="mt-1 font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {currentWord || 'Cambridge Dictionary'}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#64748B] dark:text-[#8B949E]">
                Cambridge Dictionary áp dụng chính sách bảo mật khung (X-Frame-Options). Trên bản Desktop Electron, ứng dụng mở cửa sổ trình duyệt cách ly riêng; tại đây bạn có thể mở trang chính thức hoặc dùng AI điền nhanh để lưu thẳng vào Flashcard.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {window.electronAPI?.isElectron ? (
              <Button variant="primary" size="sm" onClick={() => void handleOpenExternalCambridge()}>
                <ExternalLink className="h-3.5 w-3.5" />
                Mở cửa sổ Cambridge
              </Button>
            ) : (
              <a
                href={targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#3B82F6] whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Mở Cambridge Dictionary
              </a>
            )}
            {currentWord && (
              <Button variant="outline" size="sm" onClick={() => openAddCardModal(currentWord)}>
                <Layers className="h-3.5 w-3.5" />
                Thêm vào Flashcard
              </Button>
            )}
          </div>
        </div>

        {/* Bookmarks & History Tabs */}
        <div className="space-y-3">
          <div className="flex items-center gap-1 rounded-lg bg-[#E2E8F0]/60 p-1 dark:bg-[#161B22]">
            <button
              onClick={() => setActiveTab('bookmarks')}
              className={cn(
                'flex-1 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer',
                activeTab === 'bookmarks'
                  ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#21262D] dark:text-[#F8FAFC]'
                  : 'text-[#475569] dark:text-[#8B949E]'
              )}
            >
              Từ yêu thích ({bookmarks.length})
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className={cn(
                'flex-1 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer',
                activeTab === 'history'
                  ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#21262D] dark:text-[#F8FAFC]'
                  : 'text-[#475569] dark:text-[#8B949E]'
              )}
            >
              Lịch sử tra cứu ({history.length})
            </button>
          </div>

          <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white dark:divide-[#21262D] dark:border-[#262D38] dark:bg-[#161B22]">
            {activeTab === 'bookmarks' ? (
              bookmarks.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B949E]">
                  Chưa có từ yêu thích nào.
                </div>
              ) : (
                bookmarks.map((bm) => (
                  <div key={bm.id} className="flex items-center justify-between gap-2 px-4 py-3">
                    <button
                      onClick={() => void navigateToWord(bm.word)}
                      className="min-w-0 text-left cursor-pointer"
                    >
                      <div className="text-sm font-medium text-[#0F172A] hover:text-[#1D4ED8] dark:text-[#F8FAFC] dark:hover:text-[#60A5FA]">
                        {bm.word}
                      </div>
                      {bm.note && <div className="truncate text-xs text-[#64748B] dark:text-[#8B949E]">{bm.note}</div>}
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="ghost" size="sm" onClick={() => openAddCardModal(bm.word)}>
                        + Thẻ
                      </Button>
                    </div>
                  </div>
                ))
              )
            ) : history.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B949E]">
                Chưa có lịch sử tra cứu.
              </div>
            ) : (
              history.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <button
                    onClick={() => void navigateToWord(h.word)}
                    className="min-w-0 text-left cursor-pointer"
                  >
                    <div className="text-sm font-medium text-[#0F172A] hover:text-[#1D4ED8] dark:text-[#F8FAFC] dark:hover:text-[#60A5FA]">
                      {h.word}
                    </div>
                    <div className="text-[11px] text-[#64748B] dark:text-[#8B949E]">
                      {h.source} · {formatShortDate(h.lookedUpAt)}
                    </div>
                  </button>
                  <Button variant="ghost" size="sm" onClick={() => openAddCardModal(h.word)}>
                    + Thẻ
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Add to Flashcard Modal */}
      <Modal
        open={addCardOpen}
        onClose={() => setAddCardOpen(false)}
        title="Lưu từ vào bộ Flashcard"
        description="Lưu cục bộ vào thư mục bộ thẻ trong data/flashcards/decks/."
      >
        <form onSubmit={handleSaveCard} className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Từ vựng</label>
              <Input
                value={cardDraft.word}
                onChange={(e) => setCardDraft((s) => ({ ...s, word: e.target.value }))}
                required
              />
            </div>
            <Button type="button" variant="outline" onClick={() => void handleAiAutofill()} disabled={aiFilling}>
              {aiFilling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              AI điền nhanh
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Phiên âm IPA</label>
              <Input
                value={cardDraft.ipa}
                onChange={(e) => setCardDraft((s) => ({ ...s, ipa: e.target.value }))}
                placeholder="/rɪˈzɪl.jənt/"
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Từ loại</label>
              <Input
                value={cardDraft.partOfSpeech}
                onChange={(e) => setCardDraft((s) => ({ ...s, partOfSpeech: e.target.value }))}
                placeholder="adjective"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Chọn bộ Flashcard</label>
            <select
              value={targetDeckId}
              onChange={(e) => setTargetDeckId(e.target.value)}
              className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3]"
              required
            >
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} ({d.cardCount} thẻ)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Nghĩa tiếng Việt</label>
            <Input
              value={cardDraft.meaningVi}
              onChange={(e) => setCardDraft((s) => ({ ...s, meaningVi: e.target.value }))}
              placeholder="kiên cường, phục hồi nhanh"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Định nghĩa tiếng Anh</label>
            <Textarea
              rows={2}
              value={cardDraft.definitionEn}
              onChange={(e) => setCardDraft((s) => ({ ...s, definitionEn: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Câu ví dụ</label>
            <Textarea
              rows={2}
              value={cardDraft.example}
              onChange={(e) => setCardDraft((s) => ({ ...s, example: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAddCardOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary">
              Lưu vào bộ thẻ
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
