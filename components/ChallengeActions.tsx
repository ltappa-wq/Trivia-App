"use client";
// Shared challenge controls for review (and live) on player + host-as-player.
// During a live question they sit behind a small "Problem with this question?"
// disclosure so they don't crowd the answer buttons on a phone; in review they
// stay out in the open.

import type { ChallengeKind } from "@/lib/challenge";

export function ChallengeActions({
  challenging,
  challengeError,
  showAnswerDispute,
  onChallenge,
  collapsed = false,
}: {
  challenging: boolean;
  challengeError: string | null;
  /** True when the player was marked wrong on this question. */
  showAnswerDispute: boolean;
  onChallenge: (type: ChallengeKind) => void;
  /** Tuck the controls behind a disclosure (live question). */
  collapsed?: boolean;
}) {
  const controls = (
    <div className="challenge-actions">
      {challengeError && <p role="alert">{challengeError}</p>}
      <p className="challenge-actions__hint">Think this question is unfair or wrong?</p>
      <button
        type="button"
        className="challenge-actions__primary"
        disabled={challenging}
        onClick={() => onChallenge("question")}
      >
        {challenging ? "Sending…" : "Challenge this question"}
      </button>
      {showAnswerDispute && (
        <button
          type="button"
          className="ghost"
          disabled={challenging}
          onClick={() => onChallenge("answer")}
        >
          My answer was wrongly marked
        </button>
      )}
    </div>
  );
  if (!collapsed) return controls;
  return (
    // An error opens it so the message is never hidden.
    <details className="challenge-disclosure" open={challengeError ? true : undefined}>
      <summary>Problem with this question?</summary>
      {controls}
    </details>
  );
}
