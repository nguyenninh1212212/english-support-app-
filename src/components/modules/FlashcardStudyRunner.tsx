import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ListOrdered,
  Paperclip,
  RotateCcw,
  Shuffle,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, getMediaUrl, shuffleArray, speakEnglishWord } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { CardProgress, Flashcard, StudyMode } from '../../types/app';
import { Button, Input } from '../ui/primitives';
import { SpeakingPracticePanel } from './SpeakingPracticePanel';

export const STUDY_MODE_LIST: Array<{ id: StudyMode; label: string; desc: string }> = [
  { id: 'flip', label: 'Lật thẻ & SRS', desc: 'Lật thẻ 3D kết hợp lặp lại ngắt quãng SM-2' },
  { id: 'mcq', label: 'Trắc nghiệm', desc: 'Chọn nghĩa đúng trong 4 phương án' },
  { id: 'match-meaning', label: 'Nối từ – Nghĩa', desc: 'Ghép cặp từ vựng với nghĩa tiếng Việt' },
  { id: 'match-image', label: 'Nối từ – Ảnh', desc: 'Ghép từ với hình ảnh / gợi ý thị giác' },
  { id: 'match-example', label: 'Nối từ – Ví dụ', desc: 'Ghép từ với câu ví dụ ngữ cảnh' },
  { id: 'type-word', label: 'Viết lại từ', desc: 'Nhìn nghĩa và gõ lại chính xác từ vựng' },
  { id: 'rewrite-sentence', label: 'Viết lại câu', desc: 'Đọc bản dịch và gõ lại câu tiếng Anh' },
  { id: 'rewrite-meaning', label: 'Viết lại nghĩa', desc: 'Gõ lại nghĩa tiếng Việt của từ, tự tách nhiều nghĩa nhỏ' },
  { id: 'cloze', label: 'Điền từ còn thiếu', desc: 'Hoàn thành chỗ trống trong câu ví dụ' },
  { id: 'scramble', label: 'Sắp xếp câu', desc: 'Ghép các từ bị xáo trộn thành câu đúng' },
  { id: 'dictation', label: 'Nghe & Viết lại', desc: 'Nghe phát âm và chép chính tả từ vựng' },
  { id: 'speaking', label: 'Luyện Speaking', desc: 'Nghe mẫu, đọc chấm phát âm & ghi âm tự nghe lại' },
  { id: 'wrong-review', label: 'Ôn từ đã sai', desc: 'Tập trung ôn lại các thẻ từng trả lời sai' },
];

function playCardAudio(card: Flashcard) {
  if (card.audioRelativePath) {
    const audio = new Audio(getMediaUrl('flashcards', card.audioRelativePath));
    audio.play().catch(() => speakEnglishWord(card.word));
    return;
  }
  speakEnglishWord(card.word);
}

export function FlashcardStudyRunner({
  deckId,
  deckTitle,
  cards,
  progressMap,
  mode,
  onExit,
  onProgressUpdated,
}: {
  deckId: string;
  deckTitle: string;
  cards: Flashcard[];
  progressMap: Record<string, CardProgress>;
  mode: StudyMode;
  onExit: () => void;
  onProgressUpdated: (cardId: string, prog: CardProgress) => void;
}) {
  const pushToast = useStudioStore((s) => s.pushToast);
  const openDictLookup = useStudioStore((s) => s.openDictLookup);

  const baseCards = useMemo(() => {
    if (mode === 'wrong-review') {
      const wrongs = cards.filter((c) => {
        const p = progressMap[c.id];
        return p && (p.wrongCount > 0 || p.lastResult === 'again');
      });
      return wrongs.length > 0 ? wrongs : cards;
    }
    return cards;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, mode]);

  const [isShuffled, setIsShuffled] = useState(false);
  const [shuffledOrder, setShuffledOrder] = useState<string[] | null>(null);
  const [retryOnlyIds, setRetryOnlyIds] = useState<string[] | null>(null);
  const [sessionWrongIds, setSessionWrongIds] = useState<string[]>([]);
  const [cardGradedMap, setCardGradedMap] = useState<Record<string, 'correct' | 'wrong'>>({});

  const filteredBaseCards = useMemo(() => {
    if (!retryOnlyIds) return baseCards;
    const allowed = new Set(retryOnlyIds);
    return baseCards.filter((c) => allowed.has(c.id));
  }, [baseCards, retryOnlyIds]);

  const studyPool = useMemo(() => {
    if (!isShuffled || !shuffledOrder) return filteredBaseCards;
    const byId = new Map(filteredBaseCards.map((c) => [c.id, c]));
    const ordered = shuffledOrder.map((id) => byId.get(id)).filter((c): c is Flashcard => Boolean(c));
    const missing = filteredBaseCards.filter((c) => !shuffledOrder.includes(c.id));
    return [...ordered, ...missing];
  }, [filteredBaseCards, isShuffled, shuffledOrder]);

  const markCardResult = (cardId: string, passed: boolean) => {
    const previous = cardGradedMap[cardId];
    setCardGradedMap((prev) => ({ ...prev, [cardId]: passed ? 'correct' : 'wrong' }));
    if (!previous) {
      setAnsweredTotal((n) => n + 1);
      if (passed) setCorrectTotal((n) => n + 1);
    } else if (previous === 'wrong' && passed) {
      setCorrectTotal((n) => n + 1);
    } else if (previous === 'correct' && !passed) {
      setCorrectTotal((n) => Math.max(0, n - 1));
    }
    setSessionWrongIds((prev) => {
      if (passed) return prev.filter((id) => id !== cardId);
      return prev.includes(cardId) ? prev : [...prev, cardId];
    });
  };

  const triggerShuffle = () => {
    const nextOrder = shuffleArray(baseCards).map((c) => c.id);
    if (baseCards.length > 1 && nextOrder.every((id, idx) => id === baseCards[idx].id)) {
      [nextOrder[0], nextOrder[1]] = [nextOrder[1], nextOrder[0]];
    }
    setIsShuffled(true);
    setShuffledOrder(nextOrder);
    setIndex(0);
    setFlipped(false);
    setFinished(false);
  };

  const resetOrder = () => {
    setIsShuffled(false);
    setShuffledOrder(null);
    setIndex(0);
    setFlipped(false);
    setFinished(false);
  };

  const startRetryWrongSession = () => {
    if (sessionWrongIds.length === 0) return;
    const wrongSet = new Set(sessionWrongIds);
    setRetryOnlyIds([...sessionWrongIds]);
    setCardGradedMap((prev) => {
      const next: Record<string, 'correct' | 'wrong'> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!wrongSet.has(k)) next[k] = v;
      }
      return next;
    });
    setIndex(0);
    setFlipped(false);
    setTypedInput('');
    setCheckedState('idle');
    setSelectedOption(null);
    setPickedTokens([]);
    setFinished(false);
    pushToast(`Đang làm lại ${sessionWrongIds.length} câu sai.`, 'info');
  };

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [typedInput, setTypedInput] = useState('');
  const [checkedState, setCheckedState] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [correctTotal, setCorrectTotal] = useState(0);
  const [answeredTotal, setAnsweredTotal] = useState(0);
  const [finished, setFinished] = useState(false);

  // Matching states
  const matchBatch = useMemo(() => studyPool.slice(0, 6), [studyPool]);
  const [matchRightOrder, setMatchRightOrder] = useState<Flashcard[]>(() => shuffleArray(matchBatch));
  const [pickedLeft, setPickedLeft] = useState<string | null>(null);
  const [matchedIds, setMatchedIds] = useState<string[]>([]);
  const [wrongPairFlash, setWrongPairFlash] = useState(false);

  // Scramble states
  const [pickedTokens, setPickedTokens] = useState<Array<{ id: string; text: string }>>([]);

  const currentCard = studyPool[index] || studyPool[0];

  useEffect(() => {
    setMatchRightOrder(shuffleArray(matchBatch));
    setMatchedIds([]);
    setPickedLeft(null);
  }, [matchBatch, mode]);

  useEffect(() => {
    setFlipped(false);
    setTypedInput('');
    setCheckedState('idle');
    setSelectedOption(null);
    setPickedTokens([]);
  }, [index, mode]);

  useEffect(() => {
    if (mode !== 'flip' && mode !== 'wrong-review') return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && currentCard && ['1', '2', '3', '4'].includes(e.key)) {
        const ratings: Array<'again' | 'hard' | 'good' | 'easy'> = ['again', 'hard', 'good', 'easy'];
        const chosen = ratings[Number(e.key) - 1];
        void recordOutcome(currentCard.id, chosen);
        markCardResult(currentCard.id, chosen !== 'again');
        if (index + 1 >= studyPool.length) setFinished(true);
        else setIndex((i) => i + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, flipped, currentCard, index, studyPool.length]);

  const mcqOptions = useMemo(() => {
    if (!currentCard) return [];
    const others = shuffleArray(cards.filter((c) => c.id !== currentCard.id)).slice(0, 3);
    return shuffleArray([currentCard, ...others]);
  }, [currentCard, cards]);

  const scrambleTokens = useMemo(() => {
    if (!currentCard) return [];
    const sourceSentence = (currentCard.example || currentCard.word).replace(/[.!?]+$/, '');
    return shuffleArray(
      sourceSentence
        .split(/\s+/)
        .filter(Boolean)
        .map((text, idx) => ({ id: `${idx}_${text}`, text }))
    );
  }, [currentCard]);

  const recordOutcome = async (cardId: string, rating: 'again' | 'hard' | 'good' | 'easy') => {
    try {
      const updated = await api.reviewCard(deckId, cardId, rating);
      onProgressUpdated(cardId, updated);
    } catch {
      // keep UI responsive even on transient error
    }
  };

  const goNext = () => {
    if (index + 1 >= studyPool.length) {
      setFinished(true);
    } else {
      setIndex((i) => i + 1);
    }
  };

  if (!currentCard) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-[#64748B] dark:text-[#8B949E]">Bộ thẻ này chưa có thẻ nào để học.</p>
        <Button className="mt-4" onClick={onExit}>Quay lại</Button>
      </div>
    );
  }

  const modeMeta = STUDY_MODE_LIST.find((m) => m.id === mode);

  if (finished) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F0FDF4] text-[#15803D] dark:bg-[#052E16] dark:text-[#4ADE80]">
            <Check className="h-6 w-6" />
          </div>
          <h3 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Hoàn thành phiên ôn tập
          </h3>
          <p className="mt-1 text-sm text-[#64748B] dark:text-[#8B949E]">
            {deckTitle} · {modeMeta?.label}
          </p>
          {answeredTotal > 0 && (
            <div className="mt-4 font-display text-3xl font-bold tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
              {correctTotal}/{answeredTotal} đúng
            </div>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {sessionWrongIds.length > 0 && (
              <Button variant="primary" onClick={startRetryWrongSession}>
                <RotateCcw className="h-4 w-4" />
                Làm lại câu sai ({sessionWrongIds.length})
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                setRetryOnlyIds(null);
                setSessionWrongIds([]);
                setCardGradedMap({});
                setIndex(0);
                setFinished(false);
                setCorrectTotal(0);
                setAnsweredTotal(0);
                setMatchedIds([]);
                setMatchRightOrder(shuffleArray(matchBatch));
                if (isShuffled) triggerShuffle();
              }}
            >
              <RotateCcw className="h-4 w-4" />
              Học lại
            </Button>
            <Button variant={sessionWrongIds.length > 0 ? 'outline' : 'primary'} onClick={onExit}>
              Quay về bộ thẻ
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const handleMatchRightPick = (rightCard: Flashcard) => {
    if (!pickedLeft || matchedIds.includes(rightCard.id)) return;
    if (pickedLeft === rightCard.id) {
      const nextMatched = [...matchedIds, rightCard.id];
      setMatchedIds(nextMatched);
      setPickedLeft(null);
      setCorrectTotal((n) => n + 1);
      setAnsweredTotal((n) => n + 1);
      void recordOutcome(rightCard.id, 'good');
      if (nextMatched.length >= matchBatch.length) {
        setTimeout(() => setFinished(true), 400);
      }
    } else {
      setWrongPairFlash(true);
      setAnsweredTotal((n) => n + 1);
      void recordOutcome(pickedLeft, 'again');
      setTimeout(() => {
        setWrongPairFlash(false);
        setPickedLeft(null);
      }, 450);
    }
  };

  const clozeSentence = () => {
    const base = currentCard.example || `${currentCard.word} is used in academic context.`;
    const regex = new RegExp(`\\b${currentCard.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (regex.test(base)) return base.replace(regex, '______');
    return `${base} (Từ cần điền: ______)`;
  };

  const checkTypedAnswer = (expected: string) => {
    const norm = (s: string) => s.trim().toLowerCase().replace(/[.,!?;:"'()]+/g, '').replace(/\s+/g, ' ');
    const isCorrect = norm(typedInput) === norm(expected);
    setCheckedState(isCorrect ? 'correct' : 'wrong');
    markCardResult(currentCard.id, isCorrect);
    void recordOutcome(currentCard.id, isCorrect ? 'good' : 'again');
  };

  const isMatchMode = mode === 'match-meaning' || mode === 'match-image' || mode === 'match-example';

  return (
    <div className="mx-auto max-w-4xl p-6 space-y-6">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Thoát chế độ học
        </button>
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
          {!isMatchMode && studyPool.length > 1 && (
            <button
              type="button"
              onClick={() => {
                triggerShuffle();
                pushToast(`Đã đảo ngẫu nhiên ${filteredBaseCards.length} câu.`, 'info');
              }}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                isShuffled
                  ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6]/60 dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                  : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#C9D1D9] dark:hover:bg-[#21262D]'
              )}
              title="Đảo ngẫu nhiên thứ tự câu hỏi / thẻ"
            >
              <Shuffle className="h-3.5 w-3.5" />
              {isShuffled ? 'Đảo lại' : 'Đảo câu'}
            </button>
          )}
          {!isMatchMode && isShuffled && (
            <button
              type="button"
              onClick={() => {
                resetOrder();
                pushToast('Đã xếp lại theo thứ tự gốc.', 'info');
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#C9D1D9] dark:hover:bg-[#21262D] cursor-pointer whitespace-nowrap"
            >
              <ListOrdered className="h-3.5 w-3.5" />
              Xếp lại như cũ
            </button>
          )}
          {!isMatchMode && !retryOnlyIds && sessionWrongIds.length > 0 && (
            <button
              type="button"
              onClick={startRetryWrongSession}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#F59E0B]/50 bg-[#FFFBEB] px-2.5 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7] dark:border-[#F59E0B]/40 dark:bg-[#451A03]/40 dark:text-[#FCD34D] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Làm lại câu sai ({sessionWrongIds.length})
            </button>
          )}
          <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">{modeMeta?.label}</span>
          <span aria-hidden="true">·</span>
          <span>
            {isMatchMode ? `${matchedIds.length}/${matchBatch.length} cặp` : `Câu ${index + 1}/${studyPool.length}`}
          </span>
        </div>
      </div>

      {retryOnlyIds && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#92400E] dark:border-[#F59E0B]/30 dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
          <span className="tabular-nums">
            Đang làm lại <strong>{studyPool.length}</strong> câu sai trong phiên này
          </span>
          <button
            type="button"
            onClick={() => {
              setRetryOnlyIds(null);
              setIndex(0);
              setFinished(false);
            }}
            className="font-medium underline underline-offset-2 hover:opacity-80 cursor-pointer"
          >
            Hiện tất cả câu
          </button>
        </div>
      )}

      {/* Progress line */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#21262D]">
        <div
          className="h-full bg-[#1D4ED8] transition-all duration-200 dark:bg-[#60A5FA]"
          style={{
            width: `${
              isMatchMode
                ? (matchedIds.length / Math.max(1, matchBatch.length)) * 100
                : ((index + 1) / Math.max(1, studyPool.length)) * 100
            }%`,
          }}
        />
      </div>

      {/* 1. Flip Card / Wrong Review */}
      {(mode === 'flip' || mode === 'wrong-review') && (
        <div className="space-y-5">
          <div className="perspective-1000">
            <div
              onClick={() => setFlipped((f) => !f)}
              className={cn(
                'relative min-h-[300px] w-full cursor-pointer rounded-xl border border-[#E2E8F0] bg-white p-8 transition-transform duration-300 transform-style-3d dark:border-[#262D38] dark:bg-[#161B22]',
                flipped && 'rotate-y-180'
              )}
            >
              {/* Front */}
              <div className="flex min-h-[260px] flex-col items-center justify-center text-center backface-hidden">
                <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
                  {currentCard.partOfSpeech} · {currentCard.topic}
                </div>
                {currentCard.imageRelativePath && (
                  <img
                    src={getMediaUrl('flashcards', currentCard.imageRelativePath)}
                    alt={currentCard.word}
                    className="mt-4 max-h-40 max-w-full rounded-lg border border-[#E2E8F0] object-contain dark:border-[#262D38]"
                    referrerPolicy="no-referrer"
                  />
                )}
                <div className="mt-3 font-display text-4xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
                  {currentCard.word}
                </div>
                {currentCard.ipa && (
                  <div className="mt-2 font-mono text-sm text-[#64748B] dark:text-[#8B949E]">
                    {currentCard.ipa}
                  </div>
                )}
                <div className="mt-6 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <Button variant="outline" size="sm" onClick={() => playCardAudio(currentCard)}>
                    <Volume2 className="h-3.5 w-3.5" />
                    Phát âm
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => openDictLookup(currentCard.word, 'Flashcards', true)}>
                    <BookOpen className="h-3.5 w-3.5" />
                    Cambridge
                  </Button>
                </div>
                <div className="mt-5 text-xs text-[#94A3B8]">
                  Bấm trực tiếp vào thẻ (hoặc phím Space) để lật
                </div>
              </div>

              {/* Back */}
              <div className="absolute inset-0 flex flex-col justify-center overflow-y-auto rounded-xl bg-white p-8 text-left rotate-y-180 backface-hidden dark:bg-[#161B22]">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      {currentCard.word}
                    </span>
                    {currentCard.ipa && (
                      <span className="ml-2 font-mono text-xs text-[#64748B] dark:text-[#8B949E]">
                        {currentCard.ipa}
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-[#64748B] dark:text-[#8B949E]">{currentCard.partOfSpeech}</span>
                </div>
                <div className="mt-4 text-lg font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                  {currentCard.meaningVi}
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
                {(currentCard.synonyms.length > 0 || currentCard.antonyms.length > 0) && (
                  <div className="mt-3 text-xs text-[#64748B] dark:text-[#8B949E]">
                    {currentCard.synonyms.length > 0 && <span>Đồng nghĩa: {currentCard.synonyms.join(', ')}</span>}
                    {currentCard.synonyms.length > 0 && currentCard.antonyms.length > 0 && <span> · </span>}
                    {currentCard.antonyms.length > 0 && <span>Trái nghĩa: {currentCard.antonyms.join(', ')}</span>}
                  </div>
                )}
                {currentCard.notes && (
                  <div className="mt-3 text-xs text-[#475569] dark:text-[#94A3B8]">
                    Ghi chú: {currentCard.notes}
                  </div>
                )}
                {currentCard.attachmentRelativePath && (
                  <div className="mt-3" onClick={(e) => e.stopPropagation()}>
                    <a
                      href={getMediaUrl('flashcards', currentCard.attachmentRelativePath)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#60A5FA]"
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
              {[
                { key: 'again' as const, label: 'Quên', sub: '1 · 10 phút', cls: 'border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] dark:border-[#7F1D1D] dark:text-[#FCA5A5]' },
                { key: 'hard' as const, label: 'Khó', sub: '2 · 1–3 ngày', cls: 'border-[#FDE68A] text-[#B45309] hover:bg-[#FFFBEB] dark:border-[#78350F] dark:text-[#FCD34D]' },
                { key: 'good' as const, label: 'Nhớ', sub: '3 · 6 ngày', cls: 'border-[#BBF7D0] text-[#15803D] hover:bg-[#F0FDF4] dark:border-[#14532D] dark:text-[#86EFAC]' },
                { key: 'easy' as const, label: 'Rất dễ', sub: '4 · 10+ ngày', cls: 'border-[#BFDBFE] text-[#1D4ED8] hover:bg-[#EFF6FF] dark:border-[#1E3A8A] dark:text-[#93C5FD]' },
              ].map((btn) => (
                <button
                  key={btn.key}
                  onClick={() => {
                    void recordOutcome(currentCard.id, btn.key);
                    markCardResult(currentCard.id, btn.key !== 'again');
                    goNext();
                  }}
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
      )}

      {/* 2. Multiple Choice */}
      {mode === 'mcq' && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 space-y-6 dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="text-center">
            <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Chọn nghĩa tiếng Việt đúng cho từ</div>
            <div className="mt-2 font-display text-3xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {currentCard.word}
            </div>
            <button
              onClick={() => playCardAudio(currentCard)}
              className="mt-2 inline-flex items-center gap-1 text-xs text-[#1D4ED8] dark:text-[#60A5FA] cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" /> {currentCard.ipa || 'Nghe phát âm'}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {mcqOptions.map((opt) => {
              const chosen = selectedOption === opt.id;
              const isCorrect = opt.id === currentCard.id;
              return (
                <button
                  key={opt.id}
                  disabled={Boolean(selectedOption)}
                  onClick={() => {
                    setSelectedOption(opt.id);
                    markCardResult(currentCard.id, isCorrect);
                    void recordOutcome(currentCard.id, isCorrect ? 'good' : 'again');
                  }}
                  className={cn(
                    'rounded-xl border p-4 text-left text-sm font-medium transition-colors cursor-pointer',
                    !selectedOption &&
                      'border-[#E2E8F0] hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/40 dark:border-[#30363D] dark:hover:border-[#60A5FA]',
                    selectedOption && isCorrect && 'border-[#16A34A] bg-[#F0FDF4] text-[#166534] dark:bg-[#052E16] dark:text-[#86EFAC]',
                    chosen && !isCorrect && 'border-[#DC2626] bg-[#FEF2F2] text-[#991B1B] dark:bg-[#450A0A] dark:text-[#FCA5A5]'
                  )}
                >
                  {opt.meaningVi || opt.definitionEn}
                </button>
              );
            })}
          </div>
          {selectedOption && (
            <div className="flex justify-end">
              <Button variant="primary" onClick={goNext}>
                Câu tiếp theo
              </Button>
            </div>
          )}
        </div>
      )}

      {/* 3, 4, 5. Matching Modes */}
      {isMatchMode && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4 dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
            Chọn một từ bên trái rồi ghép với thẻ tương ứng bên phải ({matchedIds.length}/{matchBatch.length}).
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2.5">
              {matchBatch.map((c) => {
                const done = matchedIds.includes(c.id);
                const selected = pickedLeft === c.id;
                return (
                  <button
                    key={c.id}
                    disabled={done}
                    onClick={() => setPickedLeft(c.id)}
                    className={cn(
                      'w-full rounded-lg border px-4 py-3 text-left text-sm font-semibold transition-colors cursor-pointer',
                      done && 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] opacity-60 dark:border-[#14532D] dark:bg-[#052E16]/40',
                      !done && selected && 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#1D4ED8]/20 dark:text-[#93C5FD]',
                      !done && !selected && 'border-[#E2E8F0] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:hover:bg-[#1C2128]'
                    )}
                  >
                    {c.word}
                    {c.ipa && <span className="ml-2 font-mono text-[11px] font-normal text-[#64748B]">{c.ipa}</span>}
                  </button>
                );
              })}
            </div>
            <div className="space-y-2.5">
              {matchRightOrder.map((c) => {
                const done = matchedIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    disabled={done || !pickedLeft}
                    onClick={() => handleMatchRightPick(c)}
                    className={cn(
                      'w-full rounded-lg border px-4 py-3 text-left text-xs transition-colors cursor-pointer disabled:cursor-default',
                      done && 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] opacity-60 dark:border-[#14532D] dark:bg-[#052E16]/40',
                      !done && wrongPairFlash && 'border-[#FCA5A5]',
                      !done && !wrongPairFlash && 'border-[#E2E8F0] hover:border-[#1D4ED8] dark:border-[#30363D] dark:hover:border-[#60A5FA]'
                    )}
                  >
                    {mode === 'match-meaning' && (c.meaningVi || c.definitionEn)}
                    {mode === 'match-example' && (c.example || c.definitionEn)}
                    {mode === 'match-image' && (
                      <div className="flex items-center gap-3">
                        {c.imageRelativePath ? (
                          <img
                            src={getMediaUrl('flashcards', c.imageRelativePath)}
                            alt="hint"
                            className="h-12 w-12 rounded object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-[#F1F5F9] font-mono text-[10px] text-[#64748B] dark:bg-[#21262D]">
                            {c.partOfSpeech.slice(0, 4)}
                          </div>
                        )}
                        <span className="text-xs text-[#475569] dark:text-[#94A3B8]">
                          {c.imageRelativePath ? c.meaningVi : c.definitionEn || c.meaningVi}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 6, 7, 8, 10. Typing / Rewrite / Cloze / Dictation */}
      {(mode === 'type-word' || mode === 'rewrite-sentence' || mode === 'cloze' || mode === 'dictation') && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 space-y-5 dark:border-[#262D38] dark:bg-[#161B22]">
          <div>
            <div className="text-xs font-medium text-[#64748B] dark:text-[#8B949E]">
              {mode === 'type-word' && 'Gõ từ tiếng Anh tương ứng với nghĩa sau'}
              {mode === 'rewrite-sentence' && 'Viết lại câu ví dụ tiếng Anh từ bản dịch'}
              {mode === 'cloze' && 'Điền từ còn thiếu vào chỗ trống'}
              {mode === 'dictation' && 'Nghe phát âm và chép lại chính xác từ vựng'}
            </div>

            {mode === 'type-word' && (
              <div className="mt-2 space-y-1">
                <div className="font-display text-xl font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  {currentCard.meaningVi}
                </div>
                <p className="text-sm text-[#64748B] dark:text-[#8B949E]">{currentCard.definitionEn}</p>
              </div>
            )}

            {mode === 'rewrite-sentence' && (
              <div className="mt-2 text-lg font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                {currentCard.exampleTranslation || `Đặt câu với từ "${currentCard.word}" (${currentCard.meaningVi}).`}
              </div>
            )}

            {mode === 'cloze' && (
              <div className="mt-2 space-y-2">
                <div className="text-lg font-medium text-[#0F172A] dark:text-[#F8FAFC]">{clozeSentence()}</div>
                <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Gợi ý: {currentCard.meaningVi}</div>
              </div>
            )}

            {mode === 'dictation' && (
              <div className="mt-4 flex items-center gap-3">
                <Button variant="primary" onClick={() => playCardAudio(currentCard)}>
                  <Volume2 className="h-4 w-4" />
                  Nghe phát âm
                </Button>
                <span className="text-xs text-[#64748B] dark:text-[#8B949E]">
                  Nhấn để nghe lại trước khi nhập đáp án.
                </span>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (checkedState !== 'idle') {
                goNext();
                return;
              }
              if (!typedInput.trim()) return;
              const target = mode === 'rewrite-sentence' ? currentCard.example || currentCard.word : currentCard.word;
              checkTypedAnswer(target);
            }}
            className="flex flex-wrap gap-2"
          >
            <Input
              value={typedInput}
              onChange={(e) => setTypedInput(e.target.value)}
              disabled={checkedState !== 'idle'}
              placeholder="Nhập câu trả lời của bạn..."
              autoFocus
            />
            {checkedState === 'idle' ? (
              <Button type="submit" variant="primary">
                Kiểm tra
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                {checkedState === 'wrong' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setTypedInput('');
                      setCheckedState('idle');
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Thử lại
                  </Button>
                )}
                <Button type="button" variant="primary" onClick={goNext}>
                  Tiếp theo
                </Button>
              </div>
            )}
          </form>

          {checkedState !== 'idle' && (
            <div
              className={cn(
                'flex items-start gap-2 rounded-lg border px-4 py-3 text-sm',
                checkedState === 'correct'
                  ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] dark:border-[#14532D] dark:bg-[#052E16] dark:text-[#86EFAC]'
                  : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A] dark:text-[#FCA5A5]'
              )}
            >
              {checkedState === 'correct' ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <X className="mt-0.5 h-4 w-4 shrink-0" />}
              <div>
                <div className="font-semibold">{checkedState === 'correct' ? 'Chính xác!' : 'Chưa đúng'}</div>
                <div className="text-xs mt-0.5">
                  Đáp án chuẩn:{' '}
                  <strong>{mode === 'rewrite-sentence' ? currentCard.example || currentCard.word : currentCard.word}</strong>
                  {currentCard.ipa ? ` ${currentCard.ipa}` : ''}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 9. Word Order Scramble */}
      {mode === 'scramble' && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 space-y-5 dark:border-[#262D38] dark:bg-[#161B22]">
          <div>
            <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Sắp xếp các từ sau thành câu hoàn chỉnh</div>
            <div className="mt-1 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              {currentCard.exampleTranslation || currentCard.meaningVi}
            </div>
          </div>

          <div className="min-h-[64px] flex flex-wrap gap-2 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-3 dark:border-[#30363D] dark:bg-[#0D1117]">
            {pickedTokens.length === 0 && (
              <span className="text-xs text-[#94A3B8]">Nhấn vào các từ bên dưới để ghép câu...</span>
            )}
            {pickedTokens.map((tok) => (
              <button
                key={tok.id}
                onClick={() => setPickedTokens((prev) => prev.filter((t) => t.id !== tok.id))}
                className="rounded-md bg-[#1D4ED8] px-2.5 py-1 text-xs font-medium text-white cursor-pointer dark:bg-[#3B82F6]"
              >
                {tok.text}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {scrambleTokens.map((tok) => {
              const used = pickedTokens.some((p) => p.id === tok.id);
              return (
                <button
                  key={tok.id}
                  disabled={used || checkedState !== 'idle'}
                  onClick={() => setPickedTokens((prev) => [...prev, tok])}
                  className={cn(
                    'rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] cursor-pointer dark:border-[#30363D] dark:bg-[#21262D] dark:text-[#E6EDF3]',
                    used && 'opacity-30'
                  )}
                >
                  {tok.text}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2">
            {checkedState === 'idle' ? (
              <Button
                variant="primary"
                disabled={pickedTokens.length === 0}
                onClick={() => {
                  const target = (currentCard.example || currentCard.word).replace(/[.!?]+$/, '').trim().toLowerCase();
                  const attempt = pickedTokens.map((t) => t.text).join(' ').trim().toLowerCase();
                  const ok = attempt === target;
                  setCheckedState(ok ? 'correct' : 'wrong');
                  markCardResult(currentCard.id, ok);
                  void recordOutcome(currentCard.id, ok ? 'good' : 'again');
                  pushToast(ok ? 'Ghép câu chính xác!' : `Câu đúng: ${currentCard.example || currentCard.word}`, ok ? 'success' : 'error');
                }}
              >
                Kiểm tra câu
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                {checkedState === 'wrong' && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setPickedTokens([]);
                      setCheckedState('idle');
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Thử lại
                  </Button>
                )}
                <Button variant="primary" onClick={goNext}>
                  Câu tiếp theo
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 11. Speaking Practice */}
      {mode === 'speaking' && (
        <SpeakingPracticePanel
          card={currentCard}
          alreadyGraded={cardGradedMap[currentCard.id] || 'idle'}
          onGraded={(passed) => {
            markCardResult(currentCard.id, passed);
            void recordOutcome(currentCard.id, passed ? 'good' : 'again');
          }}
          onNext={goNext}
        />
      )}
    </div>
  );
}
