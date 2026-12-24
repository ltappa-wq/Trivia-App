"use client";
// U6 / R5. The one implementation of live-game content, for both roles.
//
// `app/(host)/host/page.tsx` and `app/(play)/play/page.tsx` keep their own
// shells — the host its room header, roster, pacing buttons and adjudication
// panel; the player its identity header and waiting state — and both delegate
// everything between get-ready and review to this component. Role differences
// are conditional affordances *inside* the shared stage, never parallel view
// trees, which is what stops the two from drifting apart again.
//
// Pacing authority deliberately stays on the host page and arrives here as the
// `controls` slot: deciding when to advance is not presentation.

import { useEffect, useRef, type ReactNode } from "react";
import { focusPhase, phaseAnnouncement } from "@/lib/accessibility";
import { GetReady } from "@/components/GetReady";
import { QuestionStage } from "@/components/QuestionStage";
import { ReviewStage } from "@/components/ReviewStage";
import type { GamePhase } from "@/lib/gamePhase";
import type { SubmitResult } from "@/app/actions/submitAnswer";
import type {
  AnswerDistribution as AnswerDistributionData,
  MyAnswer,
  ClientQuestion,
  QuestionResults as QuestionResultsData,
  RevealedAnswer,
} from "@/lib/db/types";

export interface GameStageProps {
  timerMs?: number;
  doublePoints?: boolean;
  phase: GamePhase;
  question: ClientQuestion | null;
  currentIndex: number;
  /** Total questions in the game. The pages show "Question X of Y" in their headers. */
  questionCount?: number;
  revealAt: string | null;
  /** Clock offset (serverNow - clientNow) for the server-anchored 3-2-1. */
  offset: number;
  remaining: number | null;
  isHost: boolean;
  spectating: boolean;
  playerToken: string | null;
  myAnswer?: MyAnswer | null;
  reveal: RevealedAnswer | null;
  distribution: AnswerDistributionData | null;
  /** Review-phase right/wrong results for the current question (both roles). */
  results?: QuestionResultsData | null;
  onResult?: (result: SubmitResult | null) => void;
  /** Host pacing controls (Next question / Finish game), rendered under the stage. */
  controls?: ReactNode;
}

export function GameStage(props: GameStageProps) {
  const container = useRef<HTMLDivElement>(null);
  const phase = props.phase.phase;
  const hasQuestion = props.question !== null;
  const hasReveal = Boolean(props.revealAt);
  useEffect(() => { focusPhase(container.current); }, [phase, props.currentIndex, hasQuestion, hasReveal]);
  if (phase === "lobby" || phase === "ended" ||
      (phase === "get_ready" ? !props.revealAt : !props.question)) return null;
  return <div ref={container} className="stage-accessibility">
    <p className="sr-only" role="status" aria-atomic="true">{phaseAnnouncement(phase, props.currentIndex)}</p>
    <GameStageContent {...props} />
  </div>;
}

function GameStageContent({
  phase,
  timerMs,
  doublePoints,
  question,
  currentIndex,
  revealAt,
  offset,
  remaining,
  isHost,
  spectating,
  playerToken,
  myAnswer,
  reveal,
  distribution,
  results,
  onResult,
  controls,
}: GameStageProps) {
  // lobby and ended are the pages' own territory: the host shows a roster and
  // share link, the player a waiting state, and both render GameOver at the end.
  if (phase.phase === "lobby" || phase.phase === "ended") return null;

  if (phase.phase === "get_ready") {
    if (!revealAt) return null;
    return (
      <section className="stage">
        <GetReady revealAt={revealAt} offset={offset} doublePoints={doublePoints} />
      </section>
    );
  }

  // Every remaining phase renders the current question; without one there is
  // nothing to show but the page shell.
  if (!question) return null;

  if (phase.phase === "review") {
    return (
      <section className="stage stage--review">
        <h2 tabIndex={-1}>Question review</h2>
        {/* Keep the question on screen while its answer is revealed. */}
        <div className="review-question">
          <p className="review-question__label">The question</p>
          <p className="review-question__prompt">{question.prompt}</p>
        </div>
        <ReviewStage
          voided={phase.voided}
          reveal={reveal}
          distribution={distribution}
          results={results ?? null}
          // Players see their own pick against the options; the host already
          // sees the room's distribution, and spectators had no pick.
          showMyPick={!isHost && playerToken !== null && !spectating}
          myAnswer={myAnswer ?? null}
          isHost={isHost}
        />
        {/* Challenge and "seen before" live at the bottom of the page (QuestionHelp). */}
        {controls}
      </section>
    );
  }

  const paused = phase.phase === "paused";
  // The paused phase carries no voided flag of its own (it is not a question
  // phase), but the question still knows whether it was voided.
  const voided = paused ? question.voided : phase.voided;

  return (
    // The question and its answer quadrant fill the screen below the header.
    <section className="stage stage--question">
      <QuestionStage
        question={question}
        timerMs={timerMs}
        currentIndex={currentIndex}
        remaining={remaining}
        voided={voided}
        paused={paused}
        spectating={spectating}
        playerToken={playerToken}
        myAnswer={myAnswer}
        onResult={onResult}
      />
      {controls}
    </section>
  );
}
