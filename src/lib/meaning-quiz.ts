import type { Flashcard } from '../types/app';

export type MeaningQuizScope = 'both' | 'word' | 'sentence';

export interface MeaningQuizItem {
  itemId: string;
  cardId: string;
  card: Flashcard;
  kind: 'word' | 'sentence';
  promptText: string;
  expectedMeaning: string;
  partIndex: number; // 1-based index within the card's split meanings of this kind
  partTotal: number; // total split meanings of this kind for the card
  siblingMeanings: string[]; // all split meanings of this kind for the card
}

export function normalizeMeaningText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[“”"'`.,!?;:()[\]{}…—–]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripVietnameseDiacritics(text: string): string {
  return normalizeMeaningText(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function splitOutsideParens(input: string, separators: Set<string>): string[] {
  const parts: string[] = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(' || ch === '[') {
      depth++;
      buf += ch;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (depth === 0 && separators.has(ch)) {
      parts.push(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  parts.push(buf);
  return parts;
}

function cleanMeaningPart(raw: string): string {
  return raw
    .trim()
    .replace(/^[-•*+]\s+/, '')
    .replace(/^\d{1,2}[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .replace(/^[,;|/]+|[,;|/]+$/g, '')
    .trim();
}

/**
 * Splits a card's meaning string into individual small meanings.
 * - For word meanings: splits on newline, `;`, `|`, `/`, `,` (ignoring separators inside parentheses) and numbered markers (`1.`, `2)`).
 * - For sentence translations: preserves commas so natural sentences stay intact; splits only on newline, `;`, `|`, and numbered markers.
 */
export function splitMeanings(raw: string, kind: 'word' | 'sentence' = 'word'): string[] {
  if (!raw || !raw.trim()) return [];
  // Break inline numbered meanings like "1. chạy 2. điều hành"
  const preSplit = raw.replace(/\s+(?=\d{1,2}[.)]\s+)/g, '\n');
  const seps =
    kind === 'word'
      ? new Set(['\n', '\r', ';', '；', '|', '/', ',', '，'])
      : new Set(['\n', '\r', ';', '；', '|']);

  const rawParts = splitOutsideParens(preSplit, seps);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of rawParts) {
    const cleaned = cleanMeaningPart(part);
    if (!cleaned) continue;
    const key = normalizeMeaningText(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

/**
 * Builds the list of "Viết lại nghĩa" quiz items from a list of flashcards.
 * Cards with multiple meanings automatically expand into multiple small quiz items.
 */
export function buildMeaningQuizItems(cards: Flashcard[], scope: MeaningQuizScope = 'both'): MeaningQuizItem[] {
  const items: MeaningQuizItem[] = [];

  for (const card of cards) {
    if (scope === 'both' || scope === 'word') {
      const wordMeanings = splitMeanings(card.meaningVi || '', 'word');
      if (wordMeanings.length > 0) {
        wordMeanings.forEach((meaning, idx) => {
          items.push({
            itemId: `${card.id}::word::${idx}`,
            cardId: card.id,
            card,
            kind: 'word',
            promptText: card.word,
            expectedMeaning: meaning,
            partIndex: idx + 1,
            partTotal: wordMeanings.length,
            siblingMeanings: wordMeanings,
          });
        });
      } else if (scope === 'word' && card.definitionEn?.trim()) {
        items.push({
          itemId: `${card.id}::word::0`,
          cardId: card.id,
          card,
          kind: 'word',
          promptText: card.word,
          expectedMeaning: card.definitionEn.trim(),
          partIndex: 1,
          partTotal: 1,
          siblingMeanings: [card.definitionEn.trim()],
        });
      }
    }

    if (scope === 'both' || scope === 'sentence') {
      const hasSentence = Boolean(card.example?.trim() && card.exampleTranslation?.trim());
      if (hasSentence) {
        const sentenceMeanings = splitMeanings(card.exampleTranslation.trim(), 'sentence');
        sentenceMeanings.forEach((meaning, idx) => {
          items.push({
            itemId: `${card.id}::sentence::${idx}`,
            cardId: card.id,
            card,
            kind: 'sentence',
            promptText: card.example.trim(),
            expectedMeaning: meaning,
            partIndex: idx + 1,
            partTotal: sentenceMeanings.length,
            siblingMeanings: sentenceMeanings,
          });
        });
      }
    }
  }

  return items;
}

export interface MeaningCheckResult {
  status: 'correct' | 'accent-warning' | 'duplicate' | 'wrong';
  matchedMeaning?: string;
}

/**
 * Checks a user's typed meaning against a quiz item's sibling meanings.
 * When a card has multiple meanings split across separate items, any unentered
 * valid meaning is accepted so users aren't penalized for entering meanings in a different order.
 */
export function evaluateMeaningAnswer(
  attempt: string,
  item: MeaningQuizItem,
  alreadyMatchedNorms: string[] = []
): MeaningCheckResult {
  const attemptNorm = normalizeMeaningText(attempt);
  if (!attemptNorm) return { status: 'wrong' };

  const attemptPlain = stripVietnameseDiacritics(attempt);
  const usedSet = new Set(alreadyMatchedNorms.map((s) => normalizeMeaningText(s)));

  // 1. Exact match against an unused valid meaning
  for (const candidate of item.siblingMeanings) {
    const cNorm = normalizeMeaningText(candidate);
    if (attemptNorm === cNorm) {
      if (item.partTotal > 1 && usedSet.has(cNorm)) {
        return { status: 'duplicate', matchedMeaning: candidate };
      }
      return { status: 'correct', matchedMeaning: candidate };
    }
  }

  // 2. Match ignoring Vietnamese diacritics -> helpful accent warning
  for (const candidate of item.siblingMeanings) {
    const cNorm = normalizeMeaningText(candidate);
    if (item.partTotal > 1 && usedSet.has(cNorm)) continue;
    if (attemptPlain && attemptPlain === stripVietnameseDiacritics(candidate)) {
      return { status: 'accent-warning', matchedMeaning: candidate };
    }
  }

  // 3. Single-meaning card: allow full raw meaning text fallback
  if (item.partTotal === 1) {
    const rawExpected = item.kind === 'sentence' ? item.card.exampleTranslation : item.card.meaningVi;
    if (rawExpected && attemptNorm === normalizeMeaningText(rawExpected)) {
      return { status: 'correct', matchedMeaning: rawExpected.trim() };
    }
  }

  return { status: 'wrong' };
}
