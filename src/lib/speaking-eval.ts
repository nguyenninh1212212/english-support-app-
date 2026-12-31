export interface SpeechTokenDiff {
  word: string;
  matched: boolean;
}

export interface SpeechEvalResult {
  target: string;
  transcript: string;
  accuracy: number;
  matchedCount: number;
  totalCount: number;
  tokens: SpeechTokenDiff[];
  passed: boolean;
}

export function normalizeSpeechText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitSpeechWords(text: string): string[] {
  const norm = normalizeSpeechText(text);
  return norm ? norm.split(' ') : [];
}

/**
 * Compares a spoken transcript against a target English word or sentence using
 * a multiset-aware LCS pass so word order is respected and missing/wrong words
 * are highlighted cleanly.
 */
export function evaluateSpokenText(
  target: string,
  transcript: string,
  passThreshold = 80
): SpeechEvalResult {
  const cleanTarget = target.trim();
  const displayTokens = cleanTarget
    .split(/\s+/)
    .map((raw) => raw.trim())
    .filter(Boolean);

  const targetNorms = displayTokens.map((t) => normalizeSpeechText(t)).filter(Boolean);
  const spokenNorms = splitSpeechWords(transcript);

  if (targetNorms.length === 0) {
    return {
      target: cleanTarget,
      transcript: transcript.trim(),
      accuracy: 0,
      matchedCount: 0,
      totalCount: 0,
      tokens: [],
      passed: false,
    };
  }

  // LCS matrix for order-preserving word matching
  const m = targetNorms.length;
  const n = spokenNorms.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (targetNorms[i] === spokenNorms[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const matchedFlags = new Array<boolean>(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (targetNorms[i] === spokenNorms[j]) {
      matchedFlags[i] = true;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }

  let matchedCount = 0;
  const tokens: SpeechTokenDiff[] = [];
  let normIdx = 0;
  for (const raw of displayTokens) {
    const norm = normalizeSpeechText(raw);
    if (!norm) continue;
    const matched = matchedFlags[normIdx] || false;
    if (matched) matchedCount++;
    tokens.push({ word: raw, matched });
    normIdx++;
  }

  const accuracy = Math.round((matchedCount / m) * 100);
  return {
    target: cleanTarget,
    transcript: transcript.trim(),
    accuracy,
    matchedCount,
    totalCount: m,
    tokens,
    passed: accuracy >= passThreshold,
  };
}
