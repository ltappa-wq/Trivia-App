"use client";
// "Challenge this question" and "Seen this question before?", rendered by each
// page at the very bottom of the screen so they never sit between a player and
// the question, the answers or the results.

import { ChallengeActions } from "@/components/ChallengeActions";
import { RepeatReport } from "@/components/RepeatReport";
import type { ChallengeKind } from "@/lib/challenge";
import type { GamePhase } from "@/lib/gamePhase";

export interface QuestionHelpProps {
  phase: GamePhase;
  currentIndex: number;
  /** A player credential; absent for a host-only gamemaster. */
  playerToken: string | null;
  spectating: boolean;
  challenging: boolean;
  challengeError: string | null;
  showAnswerDispute: boolean;
  onChallenge: (type: ChallengeKind) => void;
}

export function QuestionHelp({ phase, currentIndex, playerToken, spectating, challenging, challengeError, showAnswerDispute, onChallenge }: QuestionHelpProps) {
  if (playerToken === null) return null;
  const challenge = { challenging, challengeError, showAnswerDispute, onChallenge };

  if (phase.phase === "question") {
    // Live-phase challenges stay open while a question is answerable.
    if (phase.voided || spectating) return null;
    return <section className="question-help"><ChallengeActions {...challenge} collapsed /></section>;
  }
  if (phase.phase === "review") {
    // A spectator has no stake in this question and nothing to dispute.
    const canChallenge = !spectating;
    // Anyone with a seat can say they've seen it before; keyed per question.
    const canReport = !phase.voided;
    if (!canChallenge && !canReport) return null;
    return (
      <section className="question-help">
        {canChallenge && <ChallengeActions {...challenge} />}
        {canReport && <RepeatReport key={currentIndex} token={playerToken} />}
      </section>
    );
  }
  return null;
}
