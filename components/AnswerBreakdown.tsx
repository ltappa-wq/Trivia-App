"use client";
// Review-phase "your pick vs the correct answer" for a player. Lists every
// option with the correct one and the player's own pick marked, so a phone shows
// at a glance what they chose and what was right. Type-answer questions have no
// options, so they show the player's typed answer instead. Presentational only:
// the correct answer comes from the phase-gated reveal, the pick from my_answer.

import { TILE_SHAPES } from "@/lib/answerShapes";
import type { MyAnswer, RevealedAnswer } from "@/lib/db/types";

export function AnswerBreakdown({ reveal, myAnswer }: {
  reveal: RevealedAnswer | null;
  myAnswer: MyAnswer | null | undefined;
}) {
  if (!reveal) return null;
  if (reveal.mode === "type_answer" || !reveal.options) {
    return (
      <p className="answer-breakdown__typed">
        {myAnswer ? `Your answer: ${myAnswer.raw_answer}` : "You didn’t answer this one."}
      </p>
    );
  }
  const picked = myAnswer ? Number(myAnswer.raw_answer) : null;
  // A correction from an upheld challenge can override the stored key; then
  // only the pick is marked, and the corrected answer stays in AnswerReveal.
  const correct = reveal.correction ? null : reveal.correct_option;
  return (
    <div className="answer-breakdown">
      <ul className="answer-breakdown__list" aria-label="Answer options">
        {reveal.options.map((opt, i) => {
          const isCorrect = i === correct;
          const isPick = i === picked;
          const cls = ["answer-breakdown__option",
            isCorrect ? "is-correct" : "",
            isPick ? (myAnswer?.is_correct ? "is-pick is-pick--right" : "is-pick is-pick--wrong") : ""]
            .filter(Boolean).join(" ");
          return (
            <li key={i} className={cls}>
              <span className="answer-tile__shape" aria-hidden="true">{TILE_SHAPES[i % TILE_SHAPES.length]}</span>
              <span className="answer-breakdown__text">{opt}</span>
              {isCorrect && <span className="answer-breakdown__tag answer-breakdown__tag--correct">✓ Correct</span>}
              {isPick && <span className="answer-breakdown__tag">Your pick</span>}
            </li>
          );
        })}
      </ul>
      {!myAnswer && <p className="answer-breakdown__typed">You didn’t answer this one.</p>}
    </div>
  );
}
