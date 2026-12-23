"use client";
// Review-phase results for the current question, shown on both the host and the
// player screens: who got it right, and how many got it right, wrong or didn't
// answer. Presentational only — the page fetches the phase-gated
// question_results RPC once the room is reviewing and passes the raw shape.
// Wrong answers are counted, never named.

import type { QuestionResults as QuestionResultsData } from "@/lib/db/types";
import { formatNumber } from "@/lib/formatScore";

/** Show at most this many names before collapsing the rest into "+N more". */
const MAX_NAMES = 12;

export function QuestionResults({ results }: { results: QuestionResultsData | null }) {
  if (!results || results.voided) return null;
  const { correct_count, wrong_count, unanswered_count, correct_players } = results;
  const shown = correct_players.slice(0, MAX_NAMES);
  const more = correct_players.length - shown.length;

  return (
    <div className="question-results" role="group" aria-label="Question results">
      <ul className="question-results__counts">
        <li className="question-results__count question-results__count--right">
          <strong>{formatNumber(correct_count)}</strong> right
        </li>
        <li className="question-results__count question-results__count--wrong">
          <strong>{formatNumber(wrong_count)}</strong> wrong
        </li>
        {unanswered_count > 0 && (
          <li className="question-results__count question-results__count--none">
            <strong>{formatNumber(unanswered_count)}</strong> no answer
          </li>
        )}
      </ul>
      {correct_players.length > 0 ? (
        <p className="question-results__names">
          <span className="question-results__label">Got it right:</span>{" "}
          {shown.join(", ")}
          {more > 0 && ` +${formatNumber(more)} more`}
        </p>
      ) : (
        <p className="question-results__names">Nobody got this one.</p>
      )}
    </div>
  );
}
