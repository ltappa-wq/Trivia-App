import { formatNumber } from "@/lib/formatScore";

/** "Question 3 of 10" for the live header; null before the first question. */
export function questionProgressLabel(currentIndex: number, questionCount?: number | null): string | null {
  if (currentIndex < 0 || !questionCount) return null;
  return `Question ${formatNumber(currentIndex + 1)} of ${formatNumber(questionCount)}`;
}
