// Looser answer matching for the "no two questions share an answer" rule.
//
// The exact key treats "Paris" and "Paris, France", or "The Beatles" and
// "Beatles", as different answers, so two questions about the same thing could
// both land in one game. These aliases are the extra forms an answer also
// counts as. Kept deliberately small: every alias widens what is rejected, and
// a too-clever alias rejects fair questions.

import { normalizeAnswer } from "./dedup";

const LEADING_ARTICLE = /^(the|a|an) /;

export function answerAliases(answer: string): string[] {
  const full = normalizeAnswer(answer);
  if (!full) return [];
  const forms = new Set<string>([full]);
  const noArticle = full.replace(LEADING_ARTICLE, "");
  if (noArticle) forms.add(noArticle);
  // "Paris, France" / "Springfield (Illinois)": the part before the qualifier.
  const head = normalizeAnswer(answer.split(/[,(]/)[0] ?? "");
  if (head && head !== full) {
    forms.add(head);
    forms.add(head.replace(LEADING_ARTICLE, ""));
  }
  forms.delete("");
  return [...forms];
}
