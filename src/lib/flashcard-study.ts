import type { CardProgress, Flashcard } from '../types/app';

export type MasteryGroup = 'unlearned' | 'review' | 'mastered';

export const MASTERY_GROUP_META: Record<
  MasteryGroup,
  { label: string; shortLabel: string; desc: string; textClass: string; borderClass: string; bgClass: string }
> = {
  unlearned: {
    label: 'Chưa nhớ',
    shortLabel: 'Chưa nhớ',
    desc: 'Thẻ mới, chưa từng học hoặc trả lời sai nhiều lần',
    textClass: 'text-[#B91C1C] dark:text-[#FCA5A5]',
    borderClass: 'border-[#FECACA] dark:border-[#7F1D1D]',
    bgClass: 'bg-[#FEF2F2] dark:bg-[#450A0A]/40',
  },
  review: {
    label: 'Cần ôn',
    shortLabel: 'Cần ôn',
    desc: 'Đang nhớ nhưng còn ngập ngừng hoặc sắp/đã đến hạn ôn',
    textClass: 'text-[#B45309] dark:text-[#FCD34D]',
    borderClass: 'border-[#FDE68A] dark:border-[#78350F]',
    bgClass: 'bg-[#FFFBEB] dark:bg-[#451A03]/40',
  },
  mastered: {
    label: 'Đã thuộc',
    shortLabel: 'Đã thuộc',
    desc: 'Đã lặp lại đúng nhiều lần (mức nhớ 4–5/5)',
    textClass: 'text-[#15803D] dark:text-[#86EFAC]',
    borderClass: 'border-[#BBF7D0] dark:border-[#14532D]',
    bgClass: 'bg-[#F0FDF4] dark:bg-[#052E16]/40',
  },
};

export function classifyCardMastery(prog?: CardProgress, nowMs = Date.now()): MasteryGroup {
  if (!prog) return 'unlearned';
  if (prog.lastResult === 'again' || prog.mastery <= 1) return 'unlearned';
  const isDue = prog.nextReviewAt ? new Date(prog.nextReviewAt).getTime() <= nowMs : false;
  if (prog.mastery >= 4 && !isDue && prog.wrongCount <= prog.correctCount) return 'mastered';
  return 'review';
}

export function groupCardsByMastery(
  cards: Flashcard[],
  progressMap: Record<string, CardProgress>
): Record<MasteryGroup, Flashcard[]> {
  const nowMs = Date.now();
  const grouped: Record<MasteryGroup, Flashcard[]> = {
    unlearned: [],
    review: [],
    mastered: [],
  };
  for (const card of cards) {
    grouped[classifyCardMastery(progressMap[card.id], nowMs)].push(card);
  }
  return grouped;
}

/**
 * Spaced Repetition priority sorter: pushes weakest, lapsed, and overdue cards to the front.
 */
export function sortCardsForSmartSrs(
  cards: Flashcard[],
  progressMap: Record<string, CardProgress>
): Flashcard[] {
  const nowMs = Date.now();
  const rank = (card: Flashcard): [number, number, number] => {
    const p = progressMap[card.id];
    const grp = classifyCardMastery(p, nowMs);
    const grpOrder = grp === 'unlearned' ? 0 : grp === 'review' ? 1 : 2;
    if (!p) return [grpOrder, 0, 0];
    const dueTime = p.nextReviewAt ? new Date(p.nextReviewAt).getTime() : 0;
    const isOverdue = dueTime <= nowMs ? 0 : 1;
    // Lower mastery, higher wrongCount, earlier nextReviewAt come first
    const weakness = p.mastery * 10 - (p.wrongCount - p.correctCount) + (p.easeFactor || 2.5);
    return [grpOrder, isOverdue, weakness + dueTime / 1e14];
  };

  return [...cards].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
  });
}

export function suggestStrategyForDeck(cardCount: number): 'flash-check' | 'small-batch' | 'smart-srs' {
  if (cardCount <= 1) return 'flash-check';
  if (cardCount <= 20) return 'small-batch';
  return 'smart-srs';
}

export function formatTimerSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Generates 1–2 short offline story scaffolds linking a small batch (5–20 cards) together.
 */
export function buildStoryScaffold(cards: Flashcard[]): string {
  if (cards.length === 0) return '';
  const fmt = (c: Flashcard) => (c.meaningVi ? `${c.word} (${c.meaningVi})` : c.word);
  const mid = Math.ceil(cards.length / 2);
  const firstHalf = cards.slice(0, mid);
  const secondHalf = cards.slice(mid);

  const lines: string[] = [];
  if (firstHalf.length > 0) {
    const joined = firstHalf.map(fmt).join(' → ');
    lines.push(
      `Câu chuyện 1 (bối cảnh mở đầu): Sáng nay mình gặp một tình huống có ${joined}. Hãy nối chúng thành 2–3 câu ngắn có hình ảnh hài hước hoặc gần gũi với bạn.`
    );
  }
  if (secondHalf.length > 0) {
    const joined = secondHalf.map(fmt).join(' → ');
    lines.push(
      `Câu chuyện 2 (diễn biến & kết quả): Sau đó sự việc dẫn đến ${joined}. Thử đọc to câu chuyện bằng cả tiếng Việt và chèn nguyên từ gốc để nhớ sâu hơn.`
    );
  }
  return lines.join('\n\n');
}
