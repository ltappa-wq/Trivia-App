// Fact labels: the meaning half of duplicate detection.
//
// The model states, for every question, the single fact it tests as a short
// sentence that names both the subject and the answer — "Paris is the capital
// of France". Two questions that test the same fact produce near-identical fact
// statements however they are worded, and so do *flipped* questions ("Capital
// of France?" → Paris vs "Paris is the capital of which country?" → France),
// which neither the exact-prompt key nor the answer anchor can catch.
//
// Comparison is lexical and offline (content-token Sørensen–Dice), like the
// prompt check in ./similarity, so it is deterministic and unit-testable. Fact
// statements include the answer, so they are answer-key data: they live only in
// server-side tables and never reach a client.

import { contentTokens } from "./similarity";

/** Longest fact statement kept; longer ones are treated as missing. */
export const MAX_FACT_LENGTH = 160;

/**
 * Two fact statements at or above this similarity test the same fact. Fact
 * statements are short and dense with the two entities that matter, so a high
 * bar still catches rewordings ("France's capital is Paris" vs "Paris is the
 * capital of France" → 1.0) while different facts about one subject stay apart
 * ("Paris is the capital of France" vs "France borders Spain" → 0.4).
 */
export const FACT_DUPLICATE_THRESHOLD = 0.75;

/** A model-supplied fact statement, or null when missing or unusable. */
export function normalizeFact(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/\s+/g, " ");
  if (!text || text.length > MAX_FACT_LENGTH || /[\x00-\x1f\x7f]/.test(text)) return null;
  return contentTokens(text).size > 0 ? text : null;
}

// Fact lists can hold a couple of thousand banked facts compared against every
// candidate, so token sets are cached rather than recomputed per comparison.
const tokenCache = new Map<string, Set<string>>();
function tokensOf(text: string): Set<string> {
  let tokens = tokenCache.get(text);
  if (!tokens) {
    if (tokenCache.size > 20_000) tokenCache.clear();
    tokens = contentTokens(text);
    tokenCache.set(text, tokens);
  }
  return tokens;
}

export function factSimilarity(a: string, b: string): number {
  const ta = tokensOf(a);
  const tb = tokensOf(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return (2 * shared) / (ta.size + tb.size);
}

/** Whether `fact` restates any fact in `known`. */
export function isDuplicateFact(
  fact: string,
  known: readonly string[],
  threshold: number = FACT_DUPLICATE_THRESHOLD,
): boolean {
  return known.some((k) => factSimilarity(fact, k) >= threshold);
}
