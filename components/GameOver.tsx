"use client";
// Unified end screen for host and player. Ordered so a phone shows what
// matters first: the winner on the podium and your placement, then the next
// actions (play again, share, new game) in one column of same-width buttons,
// then the full standings, with the recap, feedback form and tip jar further
// down. Sounds & Haptics lives only in the settings gear in the page header.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { GameRecap } from "@/components/GameRecap";
import { ShareResult } from "@/components/ShareResult";
import { gameSound } from "@/lib/sound";
import { ordinal, rankMovement, rankedStandings } from "@/lib/roundRecap";
import { Podium } from "@/components/Podium";
import type { LeaderboardEntry } from "@/lib/db/types";
import { formatNumber, formatScore } from "@/lib/formatScore";
import { describeWinners } from "@/lib/results";
import { tipJar } from "@/lib/tipJar";
import { submitFeedback } from "@/app/actions/submitFeedback";

export function GameOver({
  recapToken,
  standings,
  myPlayerId,
  roomCode,
  playAgain,
}: {
  recapToken?: string | null;
  standings: LeaderboardEntry[];
  myPlayerId?: string | null;
  roomCode?: string;
  /** The page's rematch control, shown with the other next-step actions. */
  playAgain?: ReactNode;
}) {
  const summaryId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const sorted = rankedStandings(standings);
  const { winnerIds, label } = describeWinners(sorted);
  const myRank = (myPlayerId && rankMovement(sorted, null, myPlayerId)?.rank) || 0;
  useEffect(() => { gameSound.play("gameOver", `ended:${roomCode ?? "results"}`); }, [roomCode]);
  const iWon = myPlayerId ? winnerIds.has(myPlayerId) : false;
  const myName = myPlayerId ? sorted.find((p) => p.id === myPlayerId)?.username ?? null : null;

  const [feedback, setFeedback] = useState("");
  const [fbStatus, setFbStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [fbError, setFbError] = useState<string | null>(null);

  async function sendFeedback(e: React.FormEvent) {
    e.preventDefault();
    setFbStatus("sending");
    setFbError(null);
    try {
      await submitFeedback({
        message: feedback,
        roomCode: roomCode ?? null,
        token: recapToken ?? null,
      });
      setFbStatus("sent");
      setFeedback("");
    } catch (err) {
      setFbStatus("error");
      setFbError(err instanceof Error ? err.message : "Could not send feedback");
    }
  }

  return (
    <section className="game-over">
      <h1 ref={heading} tabIndex={-1} aria-describedby={summaryId}>Final results</h1>
      <p id={summaryId} className="game-over__summary" role="status" aria-atomic="true">
        {label ? `${label} 🎉` : "No winner — nobody scored."}
      </p>

      <Podium standings={sorted} />

      {myRank > 0 && (
        <div className={`placement-card${iWon ? " placement-card--winner" : ""}`}>
          <span className="placement-card__rank">
            {iWon ? "🏆 You won!" : `You placed ${ordinal(myRank)}!`}
          </span>
          <p className="placement-card__sub">
            out of {formatNumber(sorted.length)} player
            {sorted.length === 1 ? "" : "s"}
          </p>
        </div>
      )}

      <div className="game-over__actions">
        {playAgain}
        <ShareResult standings={standings} playerId={myPlayerId} />
        <Link className="game-over__new-game" href="/">
          Start a new game
        </Link>
      </div>

      <h2 className="game-over__standings-title">Final standings</h2>
      <ol className="results-list">
        {sorted.map((p) => (
          <li
            value={p.rank}
            key={p.id}
            className={`${p.id === myPlayerId ? "is-you " : ""}${
              winnerIds.has(p.id) ? "is-winner" : ""
            }`.trim()}
          >
            <span>
              {formatNumber(p.rank)}. {p.username} — {formatScore(p.score)}
            </span>
            {winnerIds.has(p.id) && <span> ★ winner</span>}
            {p.id === myPlayerId && <span> (you)</span>}
          </li>
        ))}
      </ol>

      {recapToken && <GameRecap token={recapToken} />}

      <form className="feedback-form" onSubmit={(e) => void sendFeedback(e)}>
        <h3>Send feedback</h3>
        <p className="field__hint">Ideas, bugs, or how the game felt — we read every note.</p>
        {myName && <p className="feedback-form__sender">Sending as <strong>{myName}</strong></p>}
        <label>
          Your feedback
          <textarea
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            maxLength={2000}
            rows={4}
            required
            disabled={fbStatus === "sending" || fbStatus === "sent"}
            placeholder="What should we improve?"
          />
        </label>
        {fbError && <p role="alert">{fbError}</p>}
        {fbStatus === "sent" ? (
          <p className="feedback-form__thanks" aria-live="polite">
            Thanks — feedback sent!
          </p>
        ) : (
          <button type="submit" disabled={fbStatus === "sending" || !feedback.trim()}>
            {fbStatus === "sending" ? "Sending…" : "Submit feedback"}
          </button>
        )}
      </form>
      {(tipJar.venmo || tipJar.stripe) && (
        <section className="tip-jar" aria-label="Tip jar">
          <h2>Enjoyed the game?</h2>
          <p>BUZZR is free to play. If you had fun, you can leave a tip to help keep it running.</p>
          <div className="tip-jar__links">
            {tipJar.venmo && (
              <a href={tipJar.venmo} target="_blank" rel="noopener noreferrer" aria-label="Tip with Venmo (opens Venmo)">
                Tip with Venmo
              </a>
            )}
            {tipJar.stripe && (
              <a href={tipJar.stripe} target="_blank" rel="noopener noreferrer" aria-label="Tip with card (opens Stripe)">
                Tip with card
              </a>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
