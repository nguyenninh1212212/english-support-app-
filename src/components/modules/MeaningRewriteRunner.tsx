import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Lightbulb,
  ListOrdered,
  RotateCcw,
  Shuffle,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  buildMeaningQuizItems,
  evaluateMeaningAnswer,
  normalizeMeaningText,
} from '../../lib/meaning-quiz';
import { cn, getMediaUrl, shuffleArray, speakEnglishWord } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { CardProgress, Flashcard } from '../../types/app';
import { Button, Input } from '../ui/primitives';

function buildFirstLettersHint(text: string): string {
  return text
    .trim()
    .split(/\s+/)
    .map((w) => (w.length <= 1 ? w : `${w[0]}${'_'.repeat(Math.min(4, w.length - 1))}`))
    .join(' ');
}

export function MeaningRewriteRunner({
  deckId,
  deckTitle,
  cards,
  onExit,
  onProgressUpdated,
}: {
  deckId: string;
  deckTitle: string;
  cards: Flashcard[];
  onExit: () => void;
  onProgressUpdated: (cardId: string, prog: CardProgress) => void;
}) {
  const pushToast = useStudioStore((s) => s.pushToast);

  const [isShuffled, setIsShuffled] = useState(false);
  const [shuffledOrder, setShuffledOrder] = useState<string[] | null>(null);
  const [retryOnlyIds, setRetryOnlyIds] = useState<string[] | null>(null);
  const [wrongItemIds, setWrongItemIds] = useState<string[]>([]);
  const [gradedMap, setGradedMap] = useState<Record<string, 'correct' | 'wrong'>>({});
  const [matchedByGroup, setMatchedByGroup] = useState<Record<string, string[]>>({});

  const [index, setIndex] = useState(0);
  const [typedInput, setTypedInput] = useState('');
  const [checkState, setCheckState] = useState<'idle' | 'correct' | 'accent-warning' | 'duplicate' | 'wrong'>('idle');
  const [lastMatchedMeaning, setLastMatchedMeaning] = useState<string | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [finished, setFinished] = useState(false);

  const baseItems = useMemo(() => buildMeaningQuizItems(cards, 'word'), [cards]);

  const filteredItems = useMemo(() => {
    if (!retryOnlyIds) return baseItems;
    const allowed = new Set(retryOnlyIds);
    return baseItems.filter((item) => allowed.has(item.itemId));
  }, [baseItems, retryOnlyIds]);

  const quizPool = useMemo(() => {
    if (!isShuffled || !shuffledOrder) return filteredItems;
    const byId = new Map(filteredItems.map((it) => [it.itemId, it]));
    const ordered = shuffledOrder.map((id) => byId.get(id)).filter((it): it is typeof filteredItems[number] => Boolean(it));
    const missing = filteredItems.filter((it) => !shuffledOrder.includes(it.itemId));
    return [...ordered, ...missing];
  }, [filteredItems, isShuffled, shuffledOrder]);

  const currentItem = quizPool[index] || quizPool[0];
  const groupKey = currentItem ? `${currentItem.cardId}::${currentItem.kind}` : '';
  const alreadyMatchedInGroup = groupKey ? matchedByGroup[groupKey] || [] : [];

  const totalAnswered = Object.keys(gradedMap).length;
  const totalCorrect = Object.values(gradedMap).filter((v) => v === 'correct').length;

  const resetQuestionInputs = () => {
    setTypedInput('');
    setCheckState('idle');
    setLastMatchedMeaning(null);
    setShowHint(false);
  };

  const triggerShuffle = () => {
    const ids = filteredItems.map((it) => it.itemId);
    const nextOrder = shuffleArray(ids);
    if (ids.length > 1 && nextOrder.every((id, i) => id === ids[i])) {
      [nextOrder[0], nextOrder[1]] = [nextOrder[1], nextOrder[0]];
    }
    setIsShuffled(true);
    setShuffledOrder(nextOrder);
    setIndex(0);
    setFinished(false);
    resetQuestionInputs();
    pushToast(`Đã đảo ngẫu nhiên ${filteredItems.length} câu nghĩa từ vựng.`, 'info');
  };

  const resetOrder = () => {
    setIsShuffled(false);
    setShuffledOrder(null);
    setIndex(0);
    setFinished(false);
    resetQuestionInputs();
    pushToast('Đã xếp lại theo thứ tự gốc.', 'info');
  };

  const startRetryWrong = () => {
    if (wrongItemIds.length === 0) return;
    const wrongSet = new Set(wrongItemIds);
    setRetryOnlyIds([...wrongItemIds]);
    setGradedMap((prev) => {
      const next: Record<string, 'correct' | 'wrong'> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!wrongSet.has(k)) next[k] = v;
      }
      return next;
    });
    setIndex(0);
    setFinished(false);
    resetQuestionInputs();
    pushToast(`Đang viết lại ${wrongItemIds.length} từ sai.`, 'info');
  };

  const recordOutcome = async (cardId: string, passed: boolean) => {
    try {
      const updated = await api.reviewCard(deckId, cardId, passed ? 'good' : 'again');
      onProgressUpdated(cardId, updated);
    } catch {
      // keep UI responsive even on transient error
    }
  };

  const goNext = () => {
    if (index + 1 >= quizPool.length) {
      setFinished(true);
    } else {
      setIndex((i) => i + 1);
      resetQuestionInputs();
    }
  };

  const handleCheck = () => {
    if (!currentItem || !typedInput.trim()) return;
    const res = evaluateMeaningAnswer(typedInput, currentItem, alreadyMatchedInGroup);
    setCheckState(res.status);
    setLastMatchedMeaning(res.matchedMeaning || null);

    if (res.status === 'duplicate') {
      // Prompt user to enter another meaning without marking the card failed
      return;
    }

    const passed = res.status === 'correct';
    setGradedMap((prev) => ({ ...prev, [currentItem.itemId]: passed ? 'correct' : 'wrong' }));
    setWrongItemIds((prev) => {
      if (passed) return prev.filter((id) => id !== currentItem.itemId);
      return prev.includes(currentItem.itemId) ? prev : [...prev, currentItem.itemId];
    });

    if (passed && res.matchedMeaning) {
      const normMatched = normalizeMeaningText(res.matchedMeaning);
      setMatchedByGroup((prev) => {
        const list = prev[groupKey] || [];
        if (list.some((m) => normalizeMeaningText(m) === normMatched)) return prev;
        return { ...prev, [groupKey]: [...list, res.matchedMeaning!] };
      });
    }

    void recordOutcome(currentItem.cardId, passed);
  };

  const handleSkipUnknown = () => {
    if (!currentItem) return;
    const matched = matchedByGroup[`${currentItem.cardId}::${currentItem.kind}`] || [];
    const remaining = currentItem.siblingMeanings.filter(
      (m) => !matched.some((used) => normalizeMeaningText(used) === normalizeMeaningText(m))
    );
    const expectedList = remaining.length > 0 ? remaining : currentItem.siblingMeanings;

    setGradedMap((prev) => ({ ...prev, [currentItem.itemId]: 'wrong' }));
    setWrongItemIds((prev) => (prev.includes(currentItem.itemId) ? prev : [...prev, currentItem.itemId]));
    void recordOutcome(currentItem.cardId, false);
    pushToast(`Đã bỏ qua "${currentItem.promptText}" · Nghĩa đúng: ${expectedList.join(' · ')}`, 'info');
    goNext();
  };

  const playPromptAudio = () => {
    if (!currentItem) return;
    if (currentItem.card.audioRelativePath) {
      const audio = new Audio(getMediaUrl('flashcards', currentItem.card.audioRelativePath));
      audio.play().catch(() => speakEnglishWord(currentItem.promptText));
      return;
    }
    speakEnglishWord(currentItem.promptText);
  };

  const remainingMeanings = currentItem
    ? currentItem.siblingMeanings.filter(
        (m) => !alreadyMatchedInGroup.some((used) => normalizeMeaningText(used) === normalizeMeaningText(m))
      )
    : [];

  const hintSource = remainingMeanings[0] || currentItem?.expectedMeaning || '';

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

        <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
          {quizPool.length > 1 && (
            <button
              type="button"
              onClick={triggerShuffle}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                isShuffled
                  ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6]/60 dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                  : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#C9D1D9] dark:hover:bg-[#21262D]'
              )}
            >
              <Shuffle className="h-3.5 w-3.5" />
              {isShuffled ? 'Đảo lại' : 'Đảo câu'}
            </button>
          )}
          {isShuffled && (
            <button
              type="button"
              onClick={resetOrder}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#C9D1D9] dark:hover:bg-[#21262D] cursor-pointer whitespace-nowrap"
            >
              <ListOrdered className="h-3.5 w-3.5" />
              Xếp lại như cũ
            </button>
          )}
          {!retryOnlyIds && wrongItemIds.length > 0 && (
            <button
              type="button"
              onClick={startRetryWrong}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#F59E0B]/50 bg-[#FFFBEB] px-2.5 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7] dark:border-[#F59E0B]/40 dark:bg-[#451A03]/40 dark:text-[#FCD34D] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Viết lại từ sai ({wrongItemIds.length})
            </button>
          )}
          <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">Viết lại nghĩa</span>
          {quizPool.length > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Câu {index + 1}/{quizPool.length}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Info row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
        <span>Chỉ luyện nghĩa của từ vựng (tự tách thẻ có nhiều nghĩa thành các câu nhỏ)</span>
        <span className="tabular-nums">
          {baseItems.length} câu từ {cards.length} thẻ
        </span>
      </div>

      {retryOnlyIds && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3.5 py-2 text-xs text-[#92400E] dark:border-[#F59E0B]/30 dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
          <span className="tabular-nums">
            Đang viết lại <strong>{quizPool.length}</strong> từ sai / đã bỏ qua
          </span>
          <button
            type="button"
            onClick={() => {
              setRetryOnlyIds(null);
              setIndex(0);
              setFinished(false);
              resetQuestionInputs();
            }}
            className="font-medium underline underline-offset-2 hover:opacity-80 cursor-pointer"
          >
            Hiện tất cả từ
          </button>
        </div>
      )}

      {/* Progress line */}
      {quizPool.length > 0 && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#21262D]">
          <div
            className="h-full bg-[#1D4ED8] transition-all duration-200 dark:bg-[#60A5FA]"
            style={{ width: `${((index + 1) / Math.max(1, quizPool.length)) * 100}%` }}
          />
        </div>
      )}

      {/* Empty state when no word meanings available */}
      {!currentItem ? (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center dark:border-[#262D38] dark:bg-[#161B22]">
          <p className="text-sm text-[#475569] dark:text-[#94A3B8]">
            Bộ thẻ này chưa có nghĩa từ vựng tiếng Việt để tạo bài viết lại nghĩa.
          </p>
        </div>
      ) : finished ? (
        <div className="mx-auto max-w-xl rounded-xl border border-[#E2E8F0] bg-white p-8 text-center dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F0FDF4] text-[#15803D] dark:bg-[#052E16] dark:text-[#4ADE80]">
            <Check className="h-6 w-6" />
          </div>
          <h3 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Hoàn thành bài viết lại nghĩa
          </h3>
          <p className="mt-1 text-sm text-[#64748B] dark:text-[#8B949E]">
            {deckTitle} · {baseItems.length} câu nghĩa
          </p>
          {totalAnswered > 0 && (
            <div className="mt-4 font-display text-3xl font-bold tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
              {totalCorrect}/{totalAnswered} đúng
            </div>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {wrongItemIds.length > 0 && (
              <Button variant="primary" onClick={startRetryWrong}>
                <RotateCcw className="h-4 w-4" />
                Viết lại từ sai ({wrongItemIds.length})
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                setRetryOnlyIds(null);
                setWrongItemIds([]);
                setGradedMap({});
                setMatchedByGroup({});
                setIndex(0);
                setFinished(false);
                resetQuestionInputs();
                if (isShuffled) triggerShuffle();
              }}
            >
              <RotateCcw className="h-4 w-4" />
              Học lại từ đầu
            </Button>
            <Button variant={wrongItemIds.length > 0 ? 'outline' : 'primary'} onClick={onExit}>
              Quay về bộ thẻ
            </Button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 space-y-5 dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
              <span>
                Viết lại nghĩa tiếng Việt của từ sau
                {currentItem.partTotal > 1 && (
                  <strong className="ml-1.5 text-[#1D4ED8] dark:text-[#60A5FA] tabular-nums">
                    (Nghĩa {currentItem.partIndex}/{currentItem.partTotal})
                  </strong>
                )}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={playPromptAudio}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  Nghe phát âm
                </button>
                <button
                  type="button"
                  onClick={() => setShowHint((h) => !h)}
                  className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:text-[#F8FAFC] cursor-pointer"
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  {showHint ? 'Ẩn gợi ý' : 'Gợi ý chữ đầu'}
                </button>
              </div>
            </div>

            <div className="font-display text-3xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {currentItem.promptText}
            </div>

            {(currentItem.card.ipa || currentItem.card.partOfSpeech) && (
              <div className="font-mono text-xs text-[#64748B] dark:text-[#8B949E]">
                {[currentItem.card.ipa, currentItem.card.partOfSpeech].filter(Boolean).join(' · ')}
              </div>
            )}

            {currentItem.partTotal > 1 && alreadyMatchedInGroup.length > 0 && checkState !== 'correct' && (
              <div className="text-xs text-[#15803D] dark:text-[#4ADE80]">
                Đã nhập trước đó: <strong>{alreadyMatchedInGroup.join(', ')}</strong> — hãy nhập 1 nghĩa khác!
              </div>
            )}

            {showHint && hintSource && (
              <div className="font-mono text-xs text-[#64748B] dark:text-[#8B949E]">
                Gợi ý: {buildFirstLettersHint(hintSource)}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (checkState === 'correct' || checkState === 'wrong' || checkState === 'accent-warning') {
                goNext();
                return;
              }
              handleCheck();
            }}
            className="flex flex-wrap gap-2"
          >
            <Input
              value={typedInput}
              onChange={(e) => setTypedInput(e.target.value)}
              disabled={checkState === 'correct' || checkState === 'wrong' || checkState === 'accent-warning'}
              placeholder={
                currentItem.partTotal > 1
                  ? 'Nhập 1 nghĩa tiếng Việt của từ...'
                  : 'Nhập nghĩa tiếng Việt của từ...'
              }
              autoFocus
            />
            {checkState === 'idle' || checkState === 'duplicate' ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" disabled={!typedInput.trim()}>
                  Kiểm tra
                </Button>
                <Button type="button" variant="outline" onClick={handleSkipUnknown}>
                  <SkipForward className="h-3.5 w-3.5" />
                  Không biết · Câu tiếp
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                {checkState !== 'correct' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={resetQuestionInputs}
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

          {checkState !== 'idle' && (
            <div
              className={cn(
                'flex items-start gap-2 rounded-lg border px-4 py-3 text-sm',
                checkState === 'correct'
                  ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] dark:border-[#14532D] dark:bg-[#052E16] dark:text-[#86EFAC]'
                  : checkState === 'accent-warning' || checkState === 'duplicate'
                    ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]'
                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A] dark:text-[#FCA5A5]'
              )}
            >
              {checkState === 'correct' ? (
                <Check className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <X className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {checkState === 'correct' && 'Chính xác!'}
                  {checkState === 'accent-warning' && 'Gần đúng — lưu ý dấu tiếng Việt'}
                  {checkState === 'duplicate' && 'Bạn đã nhập nghĩa này rồi — hãy nhập nghĩa khác'}
                  {checkState === 'wrong' && 'Chưa đúng'}
                </div>
                {checkState === 'correct' && lastMatchedMeaning && (
                  <div className="text-xs">
                    Khớp nghĩa: <strong>{lastMatchedMeaning}</strong>
                    {currentItem.partTotal > 1 && currentItem.siblingMeanings.length > 1 && (
                      <span className="opacity-80">
                        {' '}
                        (Tất cả {currentItem.partTotal} nghĩa: {currentItem.siblingMeanings.join(' · ')})
                      </span>
                    )}
                  </div>
                )}
                {checkState !== 'correct' && checkState !== 'duplicate' && (
                  <div className="text-xs">
                    {lastMatchedMeaning ? (
                      <>
                        Viết chuẩn: <strong>{lastMatchedMeaning}</strong>
                      </>
                    ) : (
                      <>
                        Đáp án chấp nhận:{' '}
                        <strong>
                          {(remainingMeanings.length > 0 ? remainingMeanings : currentItem.siblingMeanings).join(' · ')}
                        </strong>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
