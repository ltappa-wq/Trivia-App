"use client";
// U10 / R3. End-game podium, shared by the host, player and TV end screens.
// Reveals the top-three steps one at a time, 3rd -> 2nd -> 1st (R3.1); tied
// players share a step and its medal (R3.4); fewer than three scoring groups
// render fewer steps, with 1st always in the centre column, and nobody-scored
// renders nothing (R3.3). Ranking is pure (lib/results.podium); this component
// only lays the steps out and sequences the reveal. The full standings still
// render alongside (R3.2).

import { useEffect, useMemo, useState } from "react";
import { formatScore } from "@/lib/formatScore";
import { podium } from "@/lib/results";
import type { LeaderboardEntry } from "@/lib/db/types";

const REVEAL_STEP_MS = 900;
const MEDALS = {
  1: { metal: "gold", place: "1st place" },
  2: { metal: "silver", place: "2nd place" },
  3: { metal: "bronze", place: "3rd place" },
} as const;

export function Podium({ standings }: { standings: LeaderboardEntry[] }) {
  const steps = useMemo(() => podium(standings), [standings]);
  // Stable signature so a re-hydrate with identical results doesn't replay the
  // reveal (an upheld challenge that rescored would change it and replay — the
  // intended behavior).
  const signature = steps.map((s) => `${s.rank}:${s.score}:${s.players.map((p) => p.id).join(",")}`).join("|");
  return <PodiumReveal key={signature} steps={steps} />;
}

function PodiumReveal({ steps: initialSteps }: { steps: ReturnType<typeof podium> }) {
  const [steps] = useState(initialSteps);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());

  useEffect(() => {
    // Reveal by descending rank first: 3rd, then 2nd, then 1st.
    const order = [...steps].sort((a, b) => b.rank - a.rank);
    const timers = order.map((s, i) =>
      setTimeout(() => {
        setRevealed((prev) => new Set(prev).add(s.rank));
      }, (i + 1) * REVEAL_STEP_MS),
    );
    return () => timers.forEach(clearTimeout);
  }, [steps]);

  if (steps.length === 0) return null;

  // DOM order stays 1st, 2nd, 3rd for screen readers; the grid places 2nd on
  // the left, 1st in the middle and 3rd on the right (see .podium-step--N).
  return (
    <ol className="podium" aria-label="Top finishers">
      {steps.map((step) => {
        const medal = MEDALS[step.rank];
        return (
          <li
            key={step.rank}
            className={`podium-step podium-step--${step.rank}${
              revealed.has(step.rank) ? " is-revealed" : ""
            }`}
          >
            <span className="sr-only">{medal.place}, {medal.metal} medal: </span>
            {/* Drawn in CSS rather than an emoji, so every device shows the same
                gold, silver and bronze. */}
            <span className={`podium-medal podium-medal--${medal.metal}`} aria-hidden="true">
              <span className="podium-medal__ribbon" />
              <span className="podium-medal__disc">{step.rank}</span>
            </span>
            <span className="podium-step__names">
              {step.players.map((p, i) => (
                <span key={p.id} className="podium-step__name">
                  {p.username}
                  {i < step.players.length - 1 && <span className="sr-only">, </span>}
                </span>
              ))}
            </span>
            <span className="podium-step__score">{formatScore(step.score)}</span>
            <span className="podium-step__block" aria-hidden="true">
              {step.rank}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
