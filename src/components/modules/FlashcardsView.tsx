import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Download,
  ImagePlus,
  Layers,
  Paperclip,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { exportCardsToFormat, getMediaUrl, speakEnglishWord } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { CardProgress, Flashcard, FlashcardDeckFull, FlashcardDeckMeta, StudyMode } from '../../types/app';
import { Button, ConfirmDialog, EmptyState, Input, Modal, SkeletonRows, Textarea } from '../ui/primitives';
import { FlashcardEditorModal } from './FlashcardEditorModal';
import { FlashcardStudyRunner, STUDY_MODE_LIST } from './FlashcardStudyRunner';
import { ImportContentModal } from './ImportContentModal';

export function FlashcardsView() {
  const [decks, setDecks] = useState<FlashcardDeckMeta[]>([]);
  const [activeDeck, setActiveDeck] = useState<FlashcardDeckFull | null>(null);
  const [loading, setLoading] = useState(true);
  const [studyMode, setStudyMode] = useState<StudyMode | null>(null);

  const selectedDeckId = useStudioStore((s) => s.selectedDeckId);
  const setSelectedDeckId = useStudioStore((s) => s.setSelectedDeckId);
  const openDictLookup = useStudioStore((s) => s.openDictLookup);
  const pushToast = useStudioStore((s) => s.pushToast);

  // Modals
  const [newDeckOpen, setNewDeckOpen] = useState(false);
  const [deckForm, setDeckForm] = useState({ title: '', description: '', category: 'Vocabulary' });
  const [confirmDeleteDeck, setConfirmDeleteDeck] = useState<FlashcardDeckMeta | null>(null);

  // Card Editor Modal
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);

  // AI Import / Preview Modal
  const [importOpen, setImportOpen] = useState(false);

  const imgInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const [mediaTargetCardId, setMediaTargetCardId] = useState<string | null>(null);

  const loadDecks = useCallback(async () => {
    try {
      const list = await api.getDecks();
      setDecks(list);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không tải được danh sách bộ thẻ', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadDecks();
  }, [loadDecks]);

  useEffect(() => {
    if (!selectedDeckId) {
      setActiveDeck(null);
      return;
    }
    api
      .getDeckFull(selectedDeckId)
      .then((d) => setActiveDeck(d))
      .catch((err) => pushToast(err instanceof Error ? err.message : 'Lỗi tải bộ thẻ', 'error'));
  }, [selectedDeckId, pushToast]);

  const handleCreateDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deckForm.title.trim()) return;
    try {
      const full = await api.createDeck(deckForm);
      await loadDecks();
      setSelectedDeckId(full.meta.id);
      setNewDeckOpen(false);
      setDeckForm({ title: '', description: '', category: 'Vocabulary' });
      pushToast(`Đã tạo bộ "${full.meta.title}" trong data/flashcards/decks/`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể tạo bộ thẻ', 'error');
    }
  };

  const handleDeleteDeck = async () => {
    if (!confirmDeleteDeck) return;
    try {
      await api.deleteDeck(confirmDeleteDeck.id);
      if (selectedDeckId === confirmDeleteDeck.id) setSelectedDeckId(null);
      await loadDecks();
      pushToast(`Đã xóa bộ "${confirmDeleteDeck.title}".`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi xóa bộ thẻ', 'error');
    } finally {
      setConfirmDeleteDeck(null);
    }
  };

  const openNewCard = () => {
    setEditingCard(null);
    setCardModalOpen(true);
  };

  const openEditCard = (card: Flashcard) => {
    setEditingCard(card);
    setCardModalOpen(true);
  };

  const handleDeleteCard = async (cardId: string) => {
    if (!activeDeck) return;
    try {
      const updated = await api.deleteCard(activeDeck.meta.id, cardId);
      setActiveDeck(updated);
      await loadDecks();
      pushToast('Đã xóa thẻ.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi xóa thẻ', 'error');
    }
  };

  const handleAttachMedia = async (kind: 'image' | 'audio', file: File) => {
    if (!activeDeck || !mediaTargetCardId) return;
    try {
      const updatedCard = await api.uploadCardMedia(activeDeck.meta.id, mediaTargetCardId, kind, file);
      setActiveDeck({
        ...activeDeck,
        cards: activeDeck.cards.map((c) => (c.id === updatedCard.id ? updatedCard : c)),
      });
      pushToast(`Đã đính kèm ${kind === 'image' ? 'hình ảnh' : 'audio'} cho thẻ.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tải media', 'error');
    } finally {
      setMediaTargetCardId(null);
    }
  };

  const handleProgressUpdated = (cardId: string, prog: CardProgress) => {
    if (!activeDeck) return;
    setActiveDeck({
      ...activeDeck,
      progress: { ...activeDeck.progress, [cardId]: prog },
    });
    void loadDecks();
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <SkeletonRows count={5} />
      </div>
    );
  }

  // Active Study Mode Runner
  if (activeDeck && studyMode) {
    return (
      <FlashcardStudyRunner
        deckId={activeDeck.meta.id}
        deckTitle={activeDeck.meta.title}
        cards={activeDeck.cards}
        progressMap={activeDeck.progress}
        mode={studyMode}
        onExit={() => setStudyMode(null)}
        onProgressUpdated={handleProgressUpdated}
      />
    );
  }

  // Deck Detail View
  if (activeDeck) {
    return (
      <div className="mx-auto max-w-6xl p-6 space-y-6">
        <input
          ref={imgInputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.webp"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && void handleAttachMedia('image', e.target.files[0])}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept=".mp3,.wav,.m4a,.ogg"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && void handleAttachMedia('audio', e.target.files[0])}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={() => setSelectedDeckId(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Quay lại danh sách bộ thẻ
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <Sparkles className="h-3.5 w-3.5" />
              Import / Tạo thẻ &amp; Quiz
            </Button>
            <Button variant="primary" size="sm" onClick={openNewCard}>
              <Plus className="h-3.5 w-3.5" />
              Thêm thẻ / Hàng loạt
            </Button>
          </div>
        </div>

        {/* Deck info & export strip */}
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-white p-6 dark:border-[#262D38] dark:bg-[#161B22]">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {activeDeck.meta.title}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
              <span>{activeDeck.meta.category}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{activeDeck.cards.length} thẻ</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[11px]">data/flashcards/decks/{activeDeck.meta.slug}/</span>
            </div>
            {activeDeck.meta.description && (
              <p className="mt-2 max-w-2xl text-sm text-[#475569] dark:text-[#94A3B8]">
                {activeDeck.meta.description}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['json', 'csv', 'xlsx', 'txt', 'pdf'] as const).map((fmt) => (
              <Button
                key={fmt}
                variant="outline"
                size="sm"
                onClick={() => exportCardsToFormat(activeDeck.cards, activeDeck.meta.title, fmt)}
                disabled={activeDeck.cards.length === 0}
              >
                <Download className="h-3 w-3" />
                {fmt.toUpperCase()}
              </Button>
            ))}
            <a
              href={`/api/flashcards/decks/${encodeURIComponent(activeDeck.meta.id)}/export-zip`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3] whitespace-nowrap"
            >
              <Download className="h-3 w-3" />
              ZIP (+Media)
            </a>
          </div>
        </div>

        {/* 11 Study Modes Grid */}
        <section className="space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Chọn chế độ ôn tập (11 chế độ)
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {STUDY_MODE_LIST.map((m) => (
              <button
                key={m.id}
                disabled={activeDeck.cards.length === 0}
                onClick={() => setStudyMode(m.id)}
                className="flex flex-col items-start rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-left transition-colors hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/40 disabled:opacity-50 dark:border-[#262D38] dark:bg-[#161B22] dark:hover:border-[#60A5FA] cursor-pointer"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">{m.label}</span>
                  <Play className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]" />
                </div>
                <span className="mt-1 text-[11px] leading-snug text-[#64748B] dark:text-[#8B949E]">{m.desc}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Cards List Table */}
        <section className="space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Danh sách thẻ ({activeDeck.cards.length})
          </h3>
          {activeDeck.cards.length === 0 ? (
            <EmptyState
              icon={<Layers className="h-5 w-5" />}
              title="Bộ thẻ chưa có từ vựng"
              description="Thêm thẻ thủ công hoặc dùng tính năng Import / AI tạo thẻ từ PDF, DOCX, TXT, CSV, XLSX hoặc hình ảnh."
              action={
                <Button variant="primary" size="sm" onClick={() => setImportOpen(true)}>
                  <Sparkles className="h-3.5 w-3.5" />
                  Import / AI tạo thẻ
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#262D38] dark:bg-[#161B22]">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B] dark:border-[#21262D] dark:bg-[#11161D] dark:text-[#8B949E]">
                  <tr>
                    <th className="px-4 py-2.5">Mặt trước / IPA</th>
                    <th className="px-4 py-2.5">Mặt sau</th>
                    <th className="px-4 py-2.5 hidden lg:table-cell">Ví dụ</th>
                    <th className="px-4 py-2.5 text-center w-24">Mức nhớ</th>
                    <th className="px-4 py-2.5 text-right w-40">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
                  {activeDeck.cards.map((card) => {
                    const prog = activeDeck.progress[card.id];
                    return (
                      <tr key={card.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128]">
                        <td className="px-4 py-3 align-top">
                          <div className="flex items-center gap-2">
                            {card.imageRelativePath && (
                              <img
                                src={getMediaUrl('flashcards', card.imageRelativePath)}
                                alt={card.word}
                                className="h-9 w-9 shrink-0 rounded object-cover"
                                referrerPolicy="no-referrer"
                              />
                            )}
                            <div>
                              <div className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">{card.word}</div>
                              <div className="font-mono text-[11px] text-[#64748B] dark:text-[#8B949E]">
                                {card.ipa} · {card.partOfSpeech}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top text-xs text-[#334155] dark:text-[#C9D1D9]">
                          <div className="font-medium">{card.meaningVi}</div>
                          {card.definitionEn && (
                            <div className="mt-0.5 text-[#64748B] dark:text-[#8B949E]">{card.definitionEn}</div>
                          )}
                          {card.attachmentRelativePath && (
                            <a
                              href={getMediaUrl('flashcards', card.attachmentRelativePath)}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                            >
                              <Paperclip className="h-3 w-3" />
                              {card.attachmentName || 'Tệp đính kèm'}
                            </a>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top hidden lg:table-cell text-xs italic text-[#475569] dark:text-[#94A3B8]">
                          {card.example || '—'}
                        </td>
                        <td className="px-4 py-3 align-top text-center font-mono text-xs tabular-nums text-[#475569] dark:text-[#94A3B8]">
                          {prog?.mastery ?? 0}/5
                        </td>
                        <td className="px-4 py-3 align-top text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              onClick={() => speakEnglishWord(card.word)}
                              title="Phát âm"
                              className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#21262D] cursor-pointer"
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => openDictLookup(card.word, 'Flashcards', true)}
                              title="Tra Cambridge"
                              className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#21262D] cursor-pointer"
                            >
                              <BookOpen className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => {
                                setMediaTargetCardId(card.id);
                                imgInputRef.current?.click();
                              }}
                              title="Gắn hình ảnh"
                              className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#21262D] cursor-pointer"
                            >
                              <ImagePlus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => openEditCard(card)}
                              title="Sửa thẻ"
                              className="rounded p-1.5 text-[#64748B] hover:bg-[#F1F5F9] dark:hover:bg-[#21262D] cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => void handleDeleteCard(card.id)}
                              title="Xóa thẻ"
                              className="rounded p-1.5 text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:hover:bg-[#450A0A] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Anki-style Add/Edit & Bulk Add Card Modal */}
        <FlashcardEditorModal
          open={cardModalOpen}
          onClose={() => setCardModalOpen(false)}
          deckId={activeDeck.meta.id}
          defaultCategory={activeDeck.meta.category}
          editingCard={editingCard}
          onSaved={(updated) => {
            setActiveDeck(updated);
            void loadDecks();
          }}
        />

        {/* Unified Flashcard & Quiz Import Modal */}
        <ImportContentModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          defaultTab="flashcard"
          deckId={activeDeck.meta.id}
          deckTitle={activeDeck.meta.title}
          onFlashcardsSaved={(updated) => {
            setActiveDeck(updated);
            void loadDecks();
          }}
        />
      </div>
    );
  }

  // Decks List View
  return (
    <div className="mx-auto max-w-6xl p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-[#64748B] dark:text-[#8B949E]">
            Mỗi bộ Flashcard là một thư mục độc lập trong <code className="font-mono text-xs">data/flashcards/decks/</code>.
          </p>
        </div>
        <Button variant="primary" onClick={() => setNewDeckOpen(true)}>
          <Plus className="h-4 w-4" />
          Tạo bộ thẻ mới
        </Button>
      </div>

      {decks.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-5 w-5" />}
          title="Chưa có bộ Flashcard nào"
          description="Tạo bộ thẻ mới để học từ vựng ngoại tuyến với 11 chế độ ôn tập và Spaced Repetition."
          action={
            <Button variant="primary" onClick={() => setNewDeckOpen(true)}>
              <Plus className="h-4 w-4" />
              Tạo bộ thẻ đầu tiên
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {decks.map((deck) => (
            <div
              key={deck.id}
              onClick={() => setSelectedDeckId(deck.id)}
              className="group flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-5 transition-colors hover:border-[#94A3B8] dark:border-[#262D38] dark:bg-[#161B22] dark:hover:border-[#484F58] cursor-pointer"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] dark:text-[#F8FAFC] dark:group-hover:text-[#60A5FA]">
                    {deck.title}
                  </h3>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteDeck(deck);
                    }}
                    title="Xóa bộ thẻ"
                    className="rounded p-1 text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:hover:bg-[#450A0A] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
                  {deck.category} · {deck.cardCount} thẻ · {deck.dueCount} đến hạn
                </div>
                {deck.description && (
                  <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-[#64748B] dark:text-[#8B949E]">
                    {deck.description}
                  </p>
                )}
              </div>
              <div className="mt-5 flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs dark:border-[#21262D]">
                <span className="text-[#64748B] dark:text-[#8B949E] tabular-nums">
                  {deck.wrongCount > 0 ? `${deck.wrongCount} từ từng sai` : 'Tiến độ tốt'}
                </span>
                <span className="font-medium text-[#1D4ED8] dark:text-[#60A5FA]">Mở bộ thẻ →</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={newDeckOpen} onClose={() => setNewDeckOpen(false)} title="Tạo bộ Flashcard mới">
        <form onSubmit={handleCreateDeck} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Tên bộ thẻ</label>
            <Input
              value={deckForm.title}
              onChange={(e) => setDeckForm((s) => ({ ...s, title: e.target.value }))}
              placeholder="Ví dụ: Business English C1"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Chủ đề</label>
            <Input
              value={deckForm.category}
              onChange={(e) => setDeckForm((s) => ({ ...s, category: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Mô tả</label>
            <Textarea
              rows={3}
              value={deckForm.description}
              onChange={(e) => setDeckForm((s) => ({ ...s, description: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setNewDeckOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary">
              Tạo bộ thẻ
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDeleteDeck)}
        title="Xóa bộ Flashcard?"
        message={`Thư mục "${confirmDeleteDeck?.title}" cùng toàn bộ thẻ, tiến độ ôn tập, hình ảnh và audio bên trong sẽ bị xóa.`}
        confirmLabel="Xóa bộ thẻ"
        danger
        onConfirm={() => void handleDeleteDeck()}
        onCancel={() => setConfirmDeleteDeck(null)}
      />
    </div>
  );
}
