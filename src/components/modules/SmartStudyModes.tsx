import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Check,
  Clock,
  Paperclip,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  Volume2,
  Zap,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  buildStoryScaffold,
  classifyCardMastery,
  formatTimerSeconds,
  groupCardsByMastery,
  MASTERY_GROUP_META,
  sortCardsForSmartSrs,
  type MasteryGroup,
} from '../../lib/flashcard-study';
import { cn, getMediaUrl, shuffleArray, speakEnglishWord } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { CardProgress, Flashcard } from '../../types/app';
import { Button, Input, Textarea } from '../ui/primitives';

function playCardAudio(card: Flashcard) {
  if (card.audioRelativePath) {
    const audio = new Audio(getMediaUrl('flashcards', card.audioRelativePath));
    audio.play().catch(() => speakEnglishWord(card.word));
    return;
  }
  speakEnglishWord(card.word);
}

interface SharedRunnerProps {
  deckId: string;
  deckTitle: string;
  cards: Flashcard[];
  progressMap: Record<string, CardProgress>;
  onExit: () => void;
  onProgressUpdated: (cardId: string, prog: CardProgress) => void;
}

const RATING_BUTTONS: Array<{
  key: 'again' | 'hard' | 'good' | 'easy';
  label: string;
  sub: string;
  cls: string;
}> = [
  {
    key: 'again',
    label: 'Quên',
    sub: '1 · Học lại sớm',
    cls: 'border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] dark:border-[#7F1D1D] dark:text-[#FCA5A5] dark:hover:bg-[#450A0A]/40',
  },
  {
    key: 'hard',
    label: 'Khó',
    sub: '2 · 1–3 ngày',
    cls: 'border-[#FDE68A] text-[#B45309] hover:bg-[#FFFBEB] dark:border-[#78350F] dark:text-[#FCD34D] dark:hover:bg-[#451A03]/40',
  },
  {
    key: 'good',
    label: 'Nhớ',
    sub: '3 · 6 ngày',
    cls: 'border-[#BBF7D0] text-[#15803D] hover:bg-[#F0FDF4] dark:border-[#14532D] dark:text-[#86EFAC] dark:hover:bg-[#052E16]/40',
  },
  {
    key: 'easy',
    label: 'Rất dễ',
    sub: '4 · 10+ ngày',
    cls: 'border-[#BFDBFE] text-[#1D4ED8] hover:bg-[#EFF6FF] dark:border-[#1E3A8A] dark:text-[#93C5FD] dark:hover:bg-[#1E3A8A]/30',
  },
];

/* ============================================================================
 * 1. KIỂM TRA CHỚP NHOÁNG (1 THẺ)
 * Tự nhớ nghĩa/công thức trước khi lật, kiểm tra phát âm & viết vào câu ví dụ.
 * ============================================================================ */
export function FlashCheckRunner({
  deckId,
  deckTitle,
  cards,
  progressMap,
  initialCardId,
  onExit,
  onProgressUpdated,
}: SharedRunnerProps & { initialCardId?: string | null }) {
  const pushToast = useStudioStore((s) => s.pushToast);
  const openDictLookup = useStudioStore((s) => s.openDictLookup);

  const pickNextCardId = (excludeId?: string | null) => {
    if (cards.length === 0) return '';
    const prioritized = sortCardsForSmartSrs(cards, progressMap);
    const pool = prioritized.filter((c) => c.id !== excludeId);
    if (pool.length === 0) return prioritized[0].id;
    // Bias toward weaker cards (top 40%) while still varying
    const topSlice = pool.slice(0, Math.max(1, Math.ceil(pool.length * 0.4)));
    return topSlice[Math.floor(Math.random() * topSlice.length)].id;
  };

  const [currentId, setCurrentId] = useState<string>(() => {
    if (initialCardId && cards.some((c) => c.id === initialCardId)) return initialCardId;
    return sortCardsForSmartSrs(cards, progressMap)[0]?.id || cards[0]?.id || '';
  });
  const [recallDraft, setRecallDraft] = useState('');
  const [sentenceDraft, setSentenceDraft] = useState('');
  const [showIpa, setShowIpa] = useState(false);
  const [heardAudio, setHeardAudio] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [ratedThisCard, setRatedThisCard] = useState<string | null>(null);
  const [checkedCount, setCheckedCount] = useState(0);

  const card = useMemo(
    () => cards.find((c) => c.id === currentId) || cards[0],
    [cards, currentId]
  );

  const resetForCard = (nextId: string) => {
    setCurrentId(nextId);
    setRecallDraft('');
    setSentenceDraft('');
    setShowIpa(false);
    setHeardAudio(false);
    setRevealed(false);
    setRatedThisCard(null);
  };

  const sentenceContainsWord = useMemo(() => {
    if (!card || !sentenceDraft.trim()) return false;
    const target = card.word.trim().toLowerCase();
    if (!target) return false;
    return sentenceDraft.toLowerCase().includes(target);
  }, [card, sentenceDraft]);

  const handleRate = async (rating: 'again' | 'hard' | 'good' | 'easy') => {
    if (!card) return;
    setRatedThisCard(rating);
    setCheckedCount((n) => n + 1);
    try {
      const updated = await api.reviewCard(deckId, card.id, rating);
      onProgressUpdated(card.id, updated);
    } catch {
      // keep UI responsive
    }
    pushToast('Đã lưu kết quả kiểm tra chớp nhoáng.', 'success');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space' && !revealed) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && !ratedThisCard && ['1', '2', '3', '4'].includes(e.key)) {
        const ratings: Array<'again' | 'hard' | 'good' | 'easy'> = ['again', 'hard', 'good', 'easy'];
        void handleRate(ratings[Number(e.key) - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed, ratedThisCard, card]);

  if (!card) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-[#64748B] dark:text-[#8B949E]">Bộ thẻ chưa có thẻ nào để kiểm tra.</p>
        <Button className="mt-4" onClick={onExit}>Quay lại</Button>
      </div>
    );
  }

  const masteryGroup = classifyCardMastery(progressMap[card.id]);
  const grpMeta = MASTERY_GROUP_META[masteryGroup];

  return (
    <div className="mx-auto max-w-3xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Thoát chế độ học
        </button>
        <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
          <Zap className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
          <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">Kiểm tra chớp nhoáng (1 thẻ)</span>
          <span aria-hidden="true">·</span>
          <span>{deckTitle}</span>
          {checkedCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>Đã test {checkedCount} thẻ</span>
            </>
          )}
        </div>
      </div>

      {/* Main Prompt Card */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 sm:p-8 space-y-6 dark:border-[#262D38] dark:bg-[#161B22]">
        <div className="text-center space-y-2">
          <div className="flex items-center justify-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
            <span className={cn('font-medium', grpMeta.textClass)}>{grpMeta.label}</span>
            {card.partOfSpeech && (
              <>
                <span aria-hidden="true">·</span>
                <span>{card.partOfSpeech}</span>
              </>
            )}
            {card.topic && (
              <>
                <span aria-hidden="true">·</span>
                <span>{card.topic}</span>
              </>
            )}
          </div>

          {card.imageRelativePath && (
            <img
              src={getMediaUrl('flashcards', card.imageRelativePath)}
              alt={card.word}
              className="mx-auto max-h-40 rounded-lg border border-[#E2E8F0] object-contain dark:border-[#262D38]"
              referrerPolicy="no-referrer"
            />
          )}

          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
            {card.word}
          </h2>

          {card.ipa && (showIpa || revealed) && (
            <div className="font-mono text-sm text-[#64748B] dark:text-[#8B949E]">{card.ipa}</div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                playCardAudio(card);
                setHeardAudio(true);
              }}
            >
              <Volume2 className="h-3.5 w-3.5" />
              {heardAudio ? 'Nghe lại phát âm' : 'Kiểm tra phát âm'}
            </Button>
            {card.ipa && !revealed && (
              <Button variant="ghost" size="sm" onClick={() => setShowIpa((v) => !v)}>
                {showIpa ? 'Ẩn IPA' : 'Hiện IPA'}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => openDictLookup(card.word, 'Flashcards', true)}>
              <BookOpen className="h-3.5 w-3.5" />
              Cambridge
            </Button>
          </div>
        </div>

        {/* Active Recall Steps before flipping */}
        <div className="space-y-4 border-t border-[#E2E8F0] pt-5 dark:border-[#262D38]">
          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
              <span>1. Tự nhớ nghĩa / công thức trước khi lật</span>
              <span className="text-[11px] font-normal text-[#94A3B8]">
                {recallDraft.trim() ? 'Đã ghi câu trả lời' : 'Tự nhẩm hoặc gõ nhanh'}
              </span>
            </label>
            <Input
              value={recallDraft}
              onChange={(e) => setRecallDraft(e.target.value)}
              placeholder="Gõ nghĩa hoặc công thức bạn tự nhớ ra..."
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
              <span>2. Tự đặt 1 câu ví dụ dùng từ này</span>
              {sentenceDraft.trim() && (
                <span
                  className={cn(
                    'text-[11px] font-medium',
                    sentenceContainsWord ? 'text-[#15803D] dark:text-[#86EFAC]' : 'text-[#B45309] dark:text-[#FCD34D]'
                  )}
                >
                  {sentenceContainsWord ? 'Đã chứa từ mục tiêu' : `Nên dùng "${card.word}" trong câu`}
                </span>
              )}
            </label>
            <Textarea
              rows={2}
              value={sentenceDraft}
              onChange={(e) => setSentenceDraft(e.target.value)}
              placeholder={`Ví dụ: I try to use "${card.word}" in real life...`}
            />
          </div>

          {!revealed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-[#64748B] dark:text-[#8B949E]">
                Tự nhớ xong hãy lật để đối chiếu, tránh “quen mắt nhưng không bật ra được”.
              </span>
              <Button variant="primary" onClick={() => setRevealed(true)}>
                Lật thẻ &amp; so sánh
              </Button>
            </div>
          ) : (
            <div className="space-y-4 border-t border-[#E2E8F0] pt-5 dark:border-[#262D38]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Đáp án chuẩn (Mặt sau)</div>
                  <div className="mt-1 text-base font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                    {card.meaningVi || '—'}
                  </div>
                  {card.definitionEn && (
                    <p className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">{card.definitionEn}</p>
                  )}
                </div>
                <div>
                  <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Bạn đã tự nhớ</div>
                  <div className="mt-1 text-sm text-[#0F172A] dark:text-[#E6EDF3]">
                    {recallDraft.trim() || <span className="italic text-[#94A3B8]">(Chỉ tự nhẩm trong đầu)</span>}
                  </div>
                </div>
              </div>

              {card.example && (
                <div className="rounded-lg bg-[#F8FAFC] p-3.5 dark:bg-[#0D1117]">
                  <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Câu ví dụ mẫu</div>
                  <p className="mt-1 text-sm italic text-[#0F172A] dark:text-[#E6EDF3]">“{card.example}”</p>
                  {card.exampleTranslation && (
                    <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#8B949E]">{card.exampleTranslation}</p>
                  )}
                </div>
              )}

              {card.notes && (
                <div className="text-xs text-[#475569] dark:text-[#94A3B8]">Ghi chú: {card.notes}</div>
              )}

              {card.attachmentRelativePath && (
                <div>
                  <a
                    href={getMediaUrl('flashcards', card.attachmentRelativePath)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    {card.attachmentName || 'Mở tệp đính kèm'}
                  </a>
                </div>
              )}

              {!ratedThisCard ? (
                <div className="space-y-2 pt-1">
                  <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
                    Bạn có bật ra được ngay không? Đánh giá để cập nhật lịch ôn:
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {RATING_BUTTONS.map((btn) => (
                      <button
                        key={btn.key}
                        type="button"
                        onClick={() => void handleRate(btn.key)}
                        className={cn(
                          'rounded-lg border bg-white px-3 py-2.5 text-center transition-colors dark:bg-[#161B22] cursor-pointer',
                          btn.cls
                        )}
                      >
                        <div className="text-sm font-semibold">{btn.label}</div>
                        <div className="text-[11px] opacity-80">{btn.sub}</div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs font-medium text-[#15803D] dark:text-[#86EFAC]">
                    Đã ghi nhận đánh giá cho thẻ này.
                  </span>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => resetForCard(card.id)}>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Test lại thẻ này
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => resetForCard(pickNextCardId(card.id))}
                    >
                      Kiểm tra thẻ khác
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. LUYỆN CỤM NHỎ (5–20 THẺ)
 * Xáo trộn liên tục, đổi chiều hỏi–đáp, ghép 1–2 câu chuyện ngắn để nhớ nhanh.
 * ============================================================================ */
type StudyDirection = 'front-to-back' | 'back-to-front' | 'mixed';

export function SmallBatchRunner({
  deckId,
  deckTitle,
  cards,
  progressMap,
  onExit,
  onProgressUpdated,
}: SharedRunnerProps) {
  const pushToast = useStudioStore((s) => s.pushToast);

  const sizeOptions = useMemo(() => {
    const base = [5, 10, 15, 20].filter((n) => n < cards.length);
    return base.length > 0 ? [...base, Math.min(20, cards.length)].filter((v, i, a) => a.indexOf(v) === i) : [cards.length];
  }, [cards.length]);

  const [batchSize, setBatchSize] = useState<number>(() => Math.min(12, Math.max(1, cards.length)));
  const [direction, setDirection] = useState<StudyDirection>('mixed');
  const [autoReshuffle, setAutoReshuffle] = useState(true);
  const [round, setRound] = useState(1);

  const pickBatch = (count: number) => shuffleArray(sortCardsForSmartSrs(cards, progressMap).slice(0, Math.min(count * 2, cards.length))).slice(0, count);

  const [batch, setBatch] = useState<Flashcard[]>(() => pickBatch(Math.min(12, Math.max(1, cards.length))));
  const [mixedSides, setMixedSides] = useState<Record<string, boolean>>({});
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [storyOpen, setStoryOpen] = useState(true);

  const storyStorageKey = `als-batch-story-${deckId}`;
  const [storyText, setStoryText] = useState<string>(() => {
    try {
      return localStorage.getItem(storyStorageKey) || '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(storyStorageKey, storyText);
    } catch {
      // ignore storage quota errors
    }
  }, [storyStorageKey, storyText]);

  const rebuildBatch = (nextCount = batchSize) => {
    const picked = pickBatch(nextCount);
    const sides: Record<string, boolean> = {};
    picked.forEach((c) => {
      sides[c.id] = Math.random() >= 0.5;
    });
    setBatch(picked);
    setMixedSides(sides);
    setIndex(0);
    setFlipped(false);
  };

  const reshuffleCurrentBatch = (incrementRound = false) => {
    const nextBatch = shuffleArray(batch);
    const nextSides: Record<string, boolean> = {};
    nextBatch.forEach((c) => {
      nextSides[c.id] = Math.random() >= 0.5;
    });
    setBatch(nextBatch);
    setMixedSides(nextSides);
    setIndex(0);
    setFlipped(false);
    if (incrementRound) setRound((r) => r + 1);
  };

  const currentCard = batch[index] || batch[0];

  const isReversed = useMemo(() => {
    if (!currentCard) return false;
    if (direction === 'back-to-front') return true;
    if (direction === 'front-to-back') return false;
    return Boolean(mixedSides[currentCard.id]);
  }, [currentCard, direction, mixedSides]);

  const usedWordsCount = useMemo(() => {
    const lower = storyText.toLowerCase();
    return batch.filter((c) => c.word.trim() && lower.includes(c.word.trim().toLowerCase())).length;
  }, [batch, storyText]);

  const handleRate = async (rating: 'again' | 'hard' | 'good' | 'easy') => {
    if (!currentCard) return;
    try {
      const updated = await api.reviewCard(deckId, currentCard.id, rating);
      onProgressUpdated(currentCard.id, updated);
    } catch {
      // keep responsive
    }

    if (index + 1 >= batch.length) {
      if (autoReshuffle) {
        reshuffleCurrentBatch(true);
        pushToast(`Xong vòng ${round} — đã tự xáo trộn lại ${batch.length} thẻ cho vòng ${round + 1}.`, 'info');
      } else {
        setIndex(0);
        setFlipped(false);
        setRound((r) => r + 1);
      }
      return;
    }

    if (autoReshuffle && rating === 'again' && index + 2 < batch.length) {
      const remaining = batch.slice(index + 1);
      const reshuffled = shuffleArray([...remaining, currentCard]);
      setBatch([...batch.slice(0, index + 1), ...reshuffled]);
    }

    setIndex((i) => i + 1);
    setFlipped(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        const ratings: Array<'again' | 'hard' | 'good' | 'easy'> = ['again', 'hard', 'good', 'easy'];
        void handleRate(ratings[Number(e.key) - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flipped, index, batch, autoReshuffle, round]);

  if (!currentCard) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-[#64748B] dark:text-[#8B949E]">Bộ thẻ chưa có thẻ nào.</p>
        <Button className="mt-4" onClick={onExit}>Quay lại</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Thoát chế độ học
        </button>
        <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
          <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">Cụm nhỏ ({batch.length} thẻ)</span>
          <span aria-hidden="true">·</span>
          <span>Vòng {round}</span>
          <span aria-hidden="true">·</span>
          <span>
            Thẻ {index + 1}/{batch.length}
          </span>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#262D38]">
        {/* Direction Switch */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F1F5F9] p-1 dark:bg-[#0D1117]">
          {[
            { id: 'front-to-back' as const, label: 'Từ → Nghĩa' },
            { id: 'back-to-front' as const, label: 'Nghĩa → Từ' },
            { id: 'mixed' as const, label: 'Đổi 2 chiều' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setDirection(opt.id);
                setFlipped(false);
              }}
              className={cn(
                'rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                direction === opt.id
                  ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#21262D] dark:text-[#F8FAFC]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E]'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Số thẻ trong cụm"
            value={batchSize}
            onChange={(e) => {
              const next = Number(e.target.value);
              setBatchSize(next);
              rebuildBatch(next);
            }}
            className="h-8 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]"
          >
            {sizeOptions.map((n) => (
              <option key={n} value={n}>
                {n} thẻ / cụm
              </option>
            ))}
          </select>

          <Button variant="outline" size="sm" onClick={() => reshuffleCurrentBatch(false)}>
            <Shuffle className="h-3.5 w-3.5" />
            Xáo trộn lại
          </Button>

          <button
            type="button"
            onClick={() => setAutoReshuffle((v) => !v)}
            className={cn(
              'h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              autoReshuffle
                ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6]/60 dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                : 'border-[#E2E8F0] bg-white text-[#64748B] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#8B949E]'
            )}
          >
            Tự xáo vòng mới: {autoReshuffle ? 'Bật' : 'Tắt'}
          </button>
        </div>
      </div>

      {/* Progress line */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#21262D]">
        <div
          className="h-full bg-[#1D4ED8] transition-all duration-200 dark:bg-[#60A5FA]"
          style={{ width: `${((index + 1) / Math.max(1, batch.length)) * 100}%` }}
        />
      </div>

      {/* Flip Card */}
      <div className="perspective-1000">
        <div
          onClick={() => setFlipped((f) => !f)}
          className={cn(
            'relative min-h-[280px] w-full cursor-pointer rounded-xl border border-[#E2E8F0] bg-white p-8 transition-transform duration-300 transform-style-3d dark:border-[#262D38] dark:bg-[#161B22]',
            flipped && 'rotate-y-180'
          )}
        >
          {/* Prompt Face */}
          <div className="flex min-h-[220px] flex-col items-center justify-center text-center backface-hidden">
            <div className="flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#8B949E]">
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <span>{isReversed ? 'Mặt sau → nhớ lại Mặt trước' : 'Mặt trước → nhớ lại Mặt sau'}</span>
            </div>

            {!isReversed && currentCard.imageRelativePath && (
              <img
                src={getMediaUrl('flashcards', currentCard.imageRelativePath)}
                alt={currentCard.word}
                className="mt-4 max-h-36 rounded-lg border border-[#E2E8F0] object-contain dark:border-[#262D38]"
                referrerPolicy="no-referrer"
              />
            )}

            <div className="mt-4 font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {isReversed ? currentCard.meaningVi || currentCard.definitionEn || '—' : currentCard.word}
            </div>

            {!isReversed && currentCard.ipa && (
              <div className="mt-2 font-mono text-sm text-[#64748B] dark:text-[#8B949E]">{currentCard.ipa}</div>
            )}

            {!isReversed && (
              <div className="mt-5" onClick={(e) => e.stopPropagation()}>
                <Button variant="outline" size="sm" onClick={() => playCardAudio(currentCard)}>
                  <Volume2 className="h-3.5 w-3.5" />
                  Phát âm
                </Button>
              </div>
            )}

            <div className="mt-5 text-xs text-[#94A3B8]">Bấm vào thẻ (hoặc Space) để lật</div>
          </div>

          {/* Answer Face */}
          <div className="absolute inset-0 flex flex-col items-center justify-center overflow-y-auto rounded-xl bg-white p-8 text-center rotate-y-180 backface-hidden dark:bg-[#161B22]">
            <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
              {isReversed ? 'Mặt trước (đáp án)' : 'Mặt sau (đáp án)'}
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-[#1D4ED8] dark:text-[#93C5FD]">
              {isReversed ? currentCard.word : currentCard.meaningVi || '—'}
            </div>
            {currentCard.ipa && (
              <div className="mt-1 font-mono text-xs text-[#64748B] dark:text-[#8B949E]">{currentCard.ipa}</div>
            )}
            {currentCard.example && (
              <p className="mt-4 max-w-xl text-sm italic text-[#334155] dark:text-[#C9D1D9]">
                “{currentCard.example}”
              </p>
            )}
            {currentCard.exampleTranslation && (
              <p className="mt-1 max-w-xl text-xs text-[#64748B] dark:text-[#8B949E]">
                {currentCard.exampleTranslation}
              </p>
            )}
            <div className="mt-4" onClick={(e) => e.stopPropagation()}>
              <Button variant="outline" size="sm" onClick={() => playCardAudio(currentCard)}>
                <Volume2 className="h-3.5 w-3.5" />
                Phát âm từ
              </Button>
            </div>
          </div>
        </div>
      </div>

      {flipped && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {RATING_BUTTONS.map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => void handleRate(btn.key)}
              className={cn(
                'rounded-xl border bg-white px-4 py-3 text-center transition-colors dark:bg-[#161B22] cursor-pointer',
                btn.cls
              )}
            >
              <div className="text-sm font-semibold">{btn.label}</div>
              <div className="text-[11px] opacity-80">{btn.sub}</div>
            </button>
          ))}
        </div>
      )}

      {/* Story Connector Panel */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3 dark:border-[#262D38] dark:bg-[#161B22]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setStoryOpen((v) => !v)}
            className="text-left text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer"
          >
            Ghép 1–2 câu chuyện ngắn để nhớ nhanh ({usedWordsCount}/{batch.length} từ đã dùng)
          </button>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setStoryOpen(true);
                setStoryText(buildStoryScaffold(batch));
              }}
            >
              Tạo khung gợi ý
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setStoryOpen((v) => !v)}>
              {storyOpen ? 'Thu gọn' : 'Mở rộng'}
            </Button>
          </div>
        </div>

        {storyOpen && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs">
              {batch.map((c) => {
                const used =
                  c.word.trim().length > 0 && storyText.toLowerCase().includes(c.word.trim().toLowerCase());
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      setStoryText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${c.word}`)
                    }
                    className={cn(
                      'cursor-pointer transition-colors hover:underline',
                      used
                        ? 'font-medium text-[#15803D] line-through dark:text-[#86EFAC]'
                        : 'text-[#1D4ED8] dark:text-[#60A5FA]'
                    )}
                    title="Bấm để chèn từ vào câu chuyện"
                  >
                    {c.word}
                  </button>
                );
              })}
            </div>

            <Textarea
              rows={4}
              value={storyText}
              onChange={(e) => setStoryText(e.target.value)}
              placeholder="Bấm vào các từ phía trên để ghép thành 1–2 câu chuyện ngắn vui, dễ hình dung. Tự động lưu trên máy cho bộ thẻ này."
            />
            <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-[#8B949E]">
              <span>{deckTitle} · Đã tự động lưu câu chuyện trên máy</span>
              {storyText.trim() && (
                <button
                  type="button"
                  onClick={() => setStoryText('')}
                  className="hover:text-[#DC2626] cursor-pointer"
                >
                  Xóa nháp
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/* ============================================================================
 * 3. HỌC THEO LÔ LỚN (NHIỀU THẺ — SPACED REPETITION 15–20 PHÚT)
 * Bắt buộc chia nhóm theo độ thuộc, ưu tiên thẻ yếu lên trước, giới hạn 15–20 phút.
 * ============================================================================ */
export function LargeSrsRunner({
  deckId,
  deckTitle,
  cards,
  progressMap,
  initialGroup = 'all',
  onExit,
  onProgressUpdated,
}: SharedRunnerProps & { initialGroup?: 'all' | MasteryGroup }) {
  const pushToast = useStudioStore((s) => s.pushToast);

  const grouped = useMemo(() => groupCardsByMastery(cards, progressMap), [cards, progressMap]);

  const [selectedGroup, setSelectedGroup] = useState<'all' | MasteryGroup>(initialGroup);
  const [sessionMinutes, setSessionMinutes] = useState<15 | 20 | 0>(15);
  const [secondsLeft, setSecondsLeft] = useState<number>(15 * 60);
  const [timerPaused, setTimerPaused] = useState(false);
  const [timeUp, setTimeUp] = useState(false);

  const buildQueue = (grp: 'all' | MasteryGroup) => {
    const source = grp === 'all' ? cards : grouped[grp];
    return sortCardsForSmartSrs(source, progressMap);
  };

  const [queue, setQueue] = useState<Flashcard[]>(() => buildQueue(initialGroup));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [rememberedCount, setRememberedCount] = useState(0);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (sessionMinutes === 0 || timerPaused || timeUp || finished) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimeUp(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionMinutes, timerPaused, timeUp, finished]);

  const switchGroup = (nextGrp: 'all' | MasteryGroup) => {
    setSelectedGroup(nextGrp);
    const nextQ = buildQueue(nextGrp);
    setQueue(nextQ);
    setIndex(0);
    setFlipped(false);
    setFinished(false);
    setTimeUp(false);
  };

  const restartWithDuration = (mins: 15 | 20 | 0) => {
    setSessionMinutes(mins);
    setSecondsLeft(mins * 60);
    setTimerPaused(false);
    setTimeUp(false);
  };

  const currentCard = queue[index] || null;

  const handleRate = async (rating: 'again' | 'hard' | 'good' | 'easy') => {
    if (!currentCard) return;
    setReviewedCount((n) => n + 1);
    if (rating !== 'again') setRememberedCount((n) => n + 1);
    try {
      const updated = await api.reviewCard(deckId, currentCard.id, rating);
      onProgressUpdated(currentCard.id, updated);
    } catch {
      // keep UI responsive
    }

    // Re-queue weak cards 3 slots ahead so the learner reinforces them immediately
    if (rating === 'again') {
      setQueue((prev) => {
        const next = [...prev];
        const insertAt = Math.min(next.length, index + 4);
        next.splice(insertAt, 0, currentCard);
        return next;
      });
      pushToast('Đã đẩy thẻ này lại sau 3 lượt để bạn ôn kỹ hơn.', 'info');
    }

    if (index + 1 >= queue.length) {
      setFinished(true);
    } else {
      setIndex((i) => i + 1);
      setFlipped(false);
    }
  };

  useEffect(() => {
    if (timeUp || finished) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && currentCard && ['1', '2', '3', '4'].includes(e.key)) {
        const ratings: Array<'again' | 'hard' | 'good' | 'easy'> = ['again', 'hard', 'good', 'easy'];
        void handleRate(ratings[Number(e.key) - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flipped, currentCard, index, queue.length, timeUp, finished]);

  if (timeUp || finished || !currentCard) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1D4ED8]/20 dark:text-[#60A5FA]">
            {timeUp ? <Clock className="h-6 w-6" /> : <Check className="h-6 w-6" />}
          </div>
          <h3 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            {timeUp
              ? `Hết ${sessionMinutes} phút — nghỉ ngắn cho đỡ ngợp!`
              : queue.length === 0
                ? 'Nhóm này hiện không có thẻ nào'
                : 'Hoàn thành nhóm ôn tập hiện tại'}
          </h3>
          <p className="mt-1 text-sm text-[#64748B] dark:text-[#8B949E]">
            {deckTitle} · Đã ôn <span className="tabular-nums font-medium">{reviewedCount}</span> lượt
            {reviewedCount > 0 ? ` (${rememberedCount}/${reviewedCount} nhớ được)` : ''}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
            <span className={MASTERY_GROUP_META.unlearned.textClass}>
              Chưa nhớ: {grouped.unlearned.length}
            </span>
            <span aria-hidden="true">·</span>
            <span className={MASTERY_GROUP_META.review.textClass}>
              Cần ôn: {grouped.review.length}
            </span>
            <span aria-hidden="true">·</span>
            <span className={MASTERY_GROUP_META.mastered.textClass}>
              Đã thuộc: {grouped.mastered.length}
            </span>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            {timeUp && index < queue.length && (
              <Button
                variant="outline"
                onClick={() => {
                  setSecondsLeft((sessionMinutes || 15) * 60);
                  setTimeUp(false);
                }}
              >
                Học thêm {sessionMinutes || 15} phút
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                setQueue(buildQueue(selectedGroup));
                setIndex(0);
                setFinished(false);
                setTimeUp(false);
                if (sessionMinutes > 0) setSecondsLeft(sessionMinutes * 60);
              }}
            >
              <RotateCcw className="h-4 w-4" />
              Ôn lại nhóm này
            </Button>
            <Button variant="primary" onClick={onExit}>
              Quay về bộ thẻ
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const cardProg = progressMap[currentCard.id];
  const cardGrp = classifyCardMastery(cardProg);
  const cardGrpMeta = MASTERY_GROUP_META[cardGrp];

  return (
    <div className="mx-auto max-w-4xl p-6 space-y-5">
      {/* Top header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Thoát chế độ học
        </button>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {/* Session Timer */}
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 dark:border-[#262D38] dark:bg-[#161B22]">
            <Clock className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
            {sessionMinutes > 0 ? (
              <>
                <span className="font-mono font-semibold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                  {formatTimerSeconds(secondsLeft)}
                </span>
                <button
                  type="button"
                  onClick={() => setTimerPaused((p) => !p)}
                  title={timerPaused ? 'Tiếp tục đếm giờ' : 'Tạm dừng'}
                  className="ml-0.5 text-[#64748B] hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] cursor-pointer"
                >
                  {timerPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                </button>
              </>
            ) : (
              <span className="text-[#64748B] dark:text-[#8B949E]">Không giới hạn</span>
            )}
          </div>

          <select
            aria-label="Thời lượng phiên học"
            value={sessionMinutes}
            onChange={(e) => restartWithDuration(Number(e.target.value) as 15 | 20 | 0)}
            className="h-8 rounded-lg border border-[#CBD5E1] bg-white px-2 text-xs text-[#0F172A] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]"
          >
            <option value={15}>Phiên 15 phút</option>
            <option value={20}>Phiên 20 phút</option>
            <option value={0}>Không hẹn giờ</option>
          </select>
        </div>
      </div>

      {/* Mandatory Mastery Group Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-4 dark:border-[#262D38]">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F1F5F9] p-1 dark:bg-[#0D1117]">
          {[
            { id: 'all' as const, label: 'Ưu tiên thẻ yếu', count: cards.length },
            { id: 'unlearned' as const, label: 'Chưa nhớ', count: grouped.unlearned.length },
            { id: 'review' as const, label: 'Cần ôn', count: grouped.review.length },
            { id: 'mastered' as const, label: 'Đã thuộc', count: grouped.mastered.length },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchGroup(tab.id)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums',
                selectedGroup === tab.id
                  ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#21262D] dark:text-[#F8FAFC]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E]'
              )}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
        <span className="text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
          Thẻ {index + 1}/{queue.length} · Đã ôn {reviewedCount} lượt
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#21262D]">
        <div
          className="h-full bg-[#1D4ED8] transition-all duration-200 dark:bg-[#60A5FA]"
          style={{ width: `${((index + 1) / Math.max(1, queue.length)) * 100}%` }}
        />
      </div>

      {/* SRS Flip Card */}
      <div className="perspective-1000">
        <div
          onClick={() => setFlipped((f) => !f)}
          className={cn(
            'relative min-h-[290px] w-full cursor-pointer rounded-xl border border-[#E2E8F0] bg-white p-8 transition-transform duration-300 transform-style-3d dark:border-[#262D38] dark:bg-[#161B22]',
            flipped && 'rotate-y-180'
          )}
        >
          {/* Front */}
          <div className="flex min-h-[230px] flex-col items-center justify-center text-center backface-hidden">
            <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
              <span className={cn('font-semibold', cardGrpMeta.textClass)}>{cardGrpMeta.label}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Mức nhớ {cardProg?.mastery ?? 0}/5</span>
              {(cardProg?.wrongCount ?? 0) > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Sai {cardProg?.wrongCount} lần</span>
                </>
              )}
            </div>

            {currentCard.imageRelativePath && (
              <img
                src={getMediaUrl('flashcards', currentCard.imageRelativePath)}
                alt={currentCard.word}
                className="mt-4 max-h-36 rounded-lg border border-[#E2E8F0] object-contain dark:border-[#262D38]"
                referrerPolicy="no-referrer"
              />
            )}

            <div className="mt-4 font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {currentCard.word}
            </div>
            {currentCard.ipa && (
              <div className="mt-2 font-mono text-sm text-[#64748B] dark:text-[#8B949E]">{currentCard.ipa}</div>
            )}

            <div className="mt-5" onClick={(e) => e.stopPropagation()}>
              <Button variant="outline" size="sm" onClick={() => playCardAudio(currentCard)}>
                <Volume2 className="h-3.5 w-3.5" />
                Phát âm
              </Button>
            </div>
            <div className="mt-5 text-xs text-[#94A3B8]">
              Bấm trực tiếp vào thẻ (hoặc Space) để lật · Phím 1–4 để đánh giá
            </div>
          </div>

          {/* Back */}
          <div className="absolute inset-0 flex flex-col justify-center overflow-y-auto rounded-xl bg-white p-8 text-left rotate-y-180 backface-hidden dark:bg-[#161B22]">
            <div className="flex items-center justify-between gap-2">
              <div className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {currentCard.word}
              </div>
              <span className={cn('text-xs font-medium', cardGrpMeta.textClass)}>{cardGrpMeta.label}</span>
            </div>
            <div className="mt-3 text-lg font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
              {currentCard.meaningVi || '—'}
            </div>
            {currentCard.definitionEn && (
              <p className="mt-1 text-sm text-[#475569] dark:text-[#94A3B8]">{currentCard.definitionEn}</p>
            )}
            {currentCard.example && (
              <div className="mt-4 rounded-lg bg-[#F8FAFC] p-3.5 dark:bg-[#0D1117]">
                <p className="text-sm italic text-[#0F172A] dark:text-[#E6EDF3]">“{currentCard.example}”</p>
                {currentCard.exampleTranslation && (
                  <p className="mt-1 text-xs text-[#64748B] dark:text-[#8B949E]">
                    {currentCard.exampleTranslation}
                  </p>
                )}
              </div>
            )}
            {currentCard.notes && (
              <div className="mt-3 text-xs text-[#475569] dark:text-[#94A3B8]">Ghi chú: {currentCard.notes}</div>
            )}
            {currentCard.attachmentRelativePath && (
              <div className="mt-3" onClick={(e) => e.stopPropagation()}>
                <a
                  href={getMediaUrl('flashcards', currentCard.attachmentRelativePath)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  {currentCard.attachmentName || 'Mở tệp đính kèm'}
                </a>
              </div>
            )}
          </div>
        </div>
      </div>

      {flipped && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {RATING_BUTTONS.map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => void handleRate(btn.key)}
              className={cn(
                'rounded-xl border bg-white px-4 py-3 text-center transition-colors dark:bg-[#161B22] cursor-pointer',
                btn.cls
              )}
            >
              <div className="text-sm font-semibold">{btn.label}</div>
              <div className="text-[11px] opacity-80">{btn.sub}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
