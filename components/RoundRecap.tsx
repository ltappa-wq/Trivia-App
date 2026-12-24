"use client";

import { useState } from "react";
import type { HydratedState } from "@/lib/db/types";
import { observeRound, rankMovement, recapText, type RoundSnapshot } from "@/lib/roundRecap";
import { CountUp } from "@/components/CountUp";

/** Kept outside ReviewStage to avoid coupling recap to answer explanations. */
export function useRoundSnapshot(state: HydratedState | null, phase: string) {
  const [observed, setObserved] = useState<{ state: HydratedState; phase: string; snapshot: RoundSnapshot } | null>(null);
  if (!state) return null;
  if (observed?.state !== state || observed.phase !== phase) {
    const previous = observed?.state.game.id === state.game.id ? observed.snapshot : null;
    const snapshot = observeRound(previous, state.game.current_index, phase, state.leaderboard);
    setObserved({ state, phase, snapshot });
    return snapshot.baseline;
  }
  return observed.snapshot.baseline;
}

export function RoundRecap({ state, baseline }: {
  state: HydratedState;
  baseline: HydratedState["leaderboard"] | null;
}) {
  if (state.role === "spectator" || !state.player) return null;
  const voided = state.current_question?.voided ?? false;
  const points = voided ? 0 : state.my_answer?.points ?? 0;
  const movement = rankMovement(state.leaderboard, baseline, state.player.id);
  return <>
    {/* Visual only: the points count up and a rank change bounces in. The
        status line below carries the same facts for screen readers. */}
    {points > 0 && <div className="points-burst" aria-hidden="true">
      +<CountUp value={points} /> <span className="points-burst__unit">pts</span>
      {(movement?.delta ?? 0) > 0 && <span className="points-burst__rank">↑{movement?.delta}</span>}
    </div>}
    <p className="round-recap" role="status">
      {recapText(state.my_answer?.points ?? 0, movement, voided)}
    </p>
  </>;
}
