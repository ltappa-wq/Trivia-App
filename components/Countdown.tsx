"use client";
// Countdown ring: a conic-gradient progress ring that shifts to red and shakes
// in the final seconds. Presentational only — the server-anchored `remaining`
// milliseconds are computed by useQuestionCountdown (KTD9) and passed in. The
// accessible seconds count is preserved via aria-label so screen readers and the
// existing e2e selectors keep working.

import { timeWarning } from "@/lib/accessibility";

const URGENT_SECONDS = 3;

export function Countdown({
  remaining,
  total,
}: {
  remaining: number;
  total: number;
}) {
  const seconds = Math.ceil(remaining / 1000);
  const pct = total > 0 ? Math.max(0, Math.min(100, (remaining / total) * 100)) : 0;
  const urgent = seconds <= URGENT_SECONDS;

  // One timer for assistive tech; two visuals. Phones in the player view show a
  // slim bar so the answer buttons fit on screen; everywhere else keeps the ring.
  return (
    <>
    <p className="sr-only" role="status" aria-atomic="true">{timeWarning(remaining)}</p>
    <div
      className={`countdown${urgent ? " is-urgent" : ""}`}
      style={{ ["--pct" as string]: pct }}
      role="timer"
      aria-label={`${seconds} seconds remaining`}
    >
      <div className={`countdown-ring${urgent ? " is-urgent" : ""}`} aria-hidden="true">
        <span className="countdown-ring__face">{seconds}s</span>
      </div>
      <div className="countdown-bar" aria-hidden="true">
        <span className="countdown-bar__fill" />
        <span className="countdown-bar__label">{seconds}s</span>
      </div>
    </div>
    </>
  );
}
