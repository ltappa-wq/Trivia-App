"use client";
// Phone-sized leaderboard for the player view: the top five, plus the player's
// own row pinned underneath when they are further down, with a toggle to see
// everyone. Keeps the full standings one tap away without making a phone
// scroll past a long list after every question.

import { useState } from "react";
import type { LeaderboardEntry } from "@/lib/db/types";
import { rankedStandings } from "@/lib/roundRecap";
import { formatNumber, formatScore } from "@/lib/formatScore";

const TOP = 5;

export function PlayerLeaderboard({ standings, myPlayerId }: {
  standings: LeaderboardEntry[];
  myPlayerId?: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const ranked = rankedStandings(standings);
  const collapsible = ranked.length > TOP + 1;
  const top = showAll || !collapsible ? ranked : ranked.slice(0, TOP);
  const me = myPlayerId ? ranked.find((p) => p.id === myPlayerId) ?? null : null;
  const pinMe = me !== null && !top.some((p) => p.id === me.id);

  const row = (p: (typeof ranked)[number]) => (
    <li key={p.id} value={p.rank} className={p.id === myPlayerId ? "is-you" : undefined}>
      {p.username} — {formatScore(p.score)}
      {p.id === myPlayerId && <span className="player-leaderboard__you"> (you)</span>}
    </li>
  );

  return (
    <div className="player-leaderboard">
      <ol>{top.map(row)}</ol>
      {pinMe && me && (
        <ol className="player-leaderboard__me" aria-label="Your position">{row(me)}</ol>
      )}
      {collapsible && (
        <button type="button" className="ghost player-leaderboard__toggle"
          aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show top 5" : `Show all ${formatNumber(ranked.length)} players`}
        </button>
      )}
    </div>
  );
}
