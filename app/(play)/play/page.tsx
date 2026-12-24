"use client";
// U6 / U7. Player view — phone-first (UI conventions). This page owns the
// player's shell: identity header, the lobby waiting state, the leaderboard and
// the end screen. Everything between get-ready and review is rendered by the
// shared GameStage, from the phase derived in lib/gamePhase — the same module
// and the same components the host uses, so the two can no longer drift (R5).
//
// The game-ended path renders GameOver in place rather than pushing to
// /results (R6): the redirect was the only way a player reached the final
// screen, so it depended on this view being mounted and reconciling in time,
// and it re-mounted and re-hydrated the whole app to show standings this page
// already holds. /results remains for direct links and refreshes.

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { LobbyAccessibility } from "@/components/LobbyAccessibility";
import { useSearchParams } from "next/navigation";
import { useScopedState } from "@/lib/useScopedState";
import { challenge } from "@/app/actions/challenge";
import type { SubmitResult } from "@/app/actions/submitAnswer";
import { usePlayerCredential } from "@/lib/usePlayerCredential";
import { questionResults, revealAnswer } from "@/lib/realtime/channel";
import { useIsGetReady, useQuestionCountdown, useRoomState } from "@/lib/realtime/hooks";
import { answerTimerMs, questionMultiplier } from "@/lib/gameConfig";
import { useAutoAdvance } from "@/lib/realtime/useAutoAdvance";
import { useAutoClose } from "@/lib/realtime/useAutoClose";
import { AnswerProgress } from "@/components/AnswerProgress";
import { derivePhase } from "@/lib/gamePhase";
import { formatNumber } from "@/lib/formatScore";
import { Rematch } from "@/components/Rematch";
import { GameOver } from "@/components/GameOver";
import { GameFeedback } from "@/components/GameFeedback";
import { SettingsMenu } from "@/components/SettingsMenu";
import { QuestionHelp } from "@/components/QuestionHelp";
import { questionProgressLabel } from "@/lib/questionProgress";
import { RoundRecap, useRoundSnapshot } from "@/components/RoundRecap";
import { GameStage } from "@/components/GameStage";
import { PlayerLeaderboard } from "@/components/PlayerLeaderboard";
import { ConnectionNotice } from "@/components/ConnectionNotice";
import { useWakeLock } from "@/lib/useWakeLock";
import type { ChallengeKind } from "@/lib/challenge";
import type { QuestionResults as QuestionResultsData, RevealedAnswer } from "@/lib/db/types";

function PlayView() {
  const params = useSearchParams();
  const code = (params.get("code") ?? "").toUpperCase();
  const { credential: cred, ready: credentialReady } = usePlayerCredential(code);
  const token = cred?.token ?? null;

  const { state, offset, error, loading, connected } = useRoomState(code, token);

  const game = state?.game ?? null;
  const [result, setResult] = useScopedState<SubmitResult | null>(`${token}:${game?.current_index}`, null);
  const [challengeError, setChallengeError] = useState<string | null>(null);
  const [challenging, setChallenging] = useState(false);
  const reviewScope = `${token}:${game?.current_index}:${game?.reviewing}`;
  const [reveal, setReveal] = useScopedState<RevealedAnswer | null>(reviewScope, null);
  const [results, setResults] = useScopedState<QuestionResultsData | null>(reviewScope, null);
  const remaining = useQuestionCountdown(game, offset, state?.current_question);
  useAutoAdvance(code, token, game, offset);
  useAutoClose(code, token, game, offset, false, state?.current_question);

  const reviewing = game?.reviewing ?? false;
  const spectating = state?.role === "spectator";
  const currentIndex = game?.current_index ?? -1;
  // Ticking heartbeat: re-renders this view when the 3s get-ready window ends so
  // derivePhase below is re-evaluated and the question appears. The hook is the
  // clock; derivePhase remains the authority on which phase that means.
  useIsGetReady(game && currentIndex >= 0 ? game.reveal_at : null, offset);

  // The player was marked wrong on their answer -> offer the "wrongly marked"
  // challenge variant. A spectator's non-scoring result doesn't count.
  const markedWrong = !spectating && (result !== null
    ? !result.correct && !result.spectating
    : state?.my_answer?.is_correct === false);

  // R1. Once the room enters review, fetch the correct answer (gated RPC) to show
  // it; clear it when the question changes or review ends so it never bleeds into
  // the next question. R5: reset the persisted submit result on a new question so
  // `markedWrong` reflects this question, not a stale prior answer.
  useEffect(() => {
    if (!token || !reviewing) return;
    let active = true;
    revealAnswer(token)
      .then((r) => {
        if (active) setReveal(r);
      })
      .catch(() => {});
    // Who got it right + right/wrong counts (migration 0026). A failure just
    // leaves the results block out of the review.
    questionResults(token)
      .then((r) => {
        if (active) setResults(r);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token, reviewing, currentIndex, setReveal, setResults]);

  async function raiseChallenge(type: ChallengeKind) {
    if (!token) return;
    setChallenging(true);
    setChallengeError(null);
    try {
      await challenge(token, type);
    } catch (err) {
      setChallengeError(err instanceof Error ? err.message : "Could not challenge");
    } finally {
      setChallenging(false);
    }
  }

  const experiencePhase = game ? derivePhase(game, state?.current_question ?? null, offset).phase : "lobby";
  const roundBaseline = useRoundSnapshot(state, experiencePhase);

  // Phone-first: when a new question (or its 3-2-1) appears, bring the page
  // back to the top so the prompt is the first thing on screen, even if the
  // player had scrolled down to the leaderboard during the last review.
  const questionOnScreen = experiencePhase === "get_ready" || experiencePhase === "question";
  // Keep the phone awake from the lobby until the game ends.
  useWakeLock(Boolean(game) && experiencePhase !== "ended");
  useEffect(() => {
    if (questionOnScreen && typeof window !== "undefined" && typeof window.scrollTo === "function") {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
      } catch {
        /* jsdom and older browsers: scrolling is best-effort */
      }
    }
  }, [questionOnScreen, currentIndex]);

  if (!credentialReady) return <main aria-busy="true"><p>Loading…</p></main>;
  if (!cred) {
    return (
      <main>
        <h1>Not in this game</h1>
        <p>Use the browser where you joined to recover your seat, or join this room below.</p>
        <Link href={`/join?code=${code}`}>Join room {code}</Link> · <Link href="/">Home</Link>
      </main>
    );
  }
  if (loading) return <main aria-busy="true"><p>Loading…</p></main>;
  if (error) return <main><p role="alert">{error}</p></main>;
  if (!game) return <main><h1>You’re no longer in this game</h1><p>The host may have removed you, or this seat has expired. You can join the room again with a new name.</p><Link href={`/join?code=${code}`}>Join room {code}</Link> · <Link href="/">Home</Link></main>;

  const question = state?.current_question ?? null;
  const phase = derivePhase(game, question, offset);
  const started = phase.phase !== "lobby";
  const leaderboard = state?.leaderboard ?? [];
  // While a question is live the identity header shrinks to one thin row so the
  // question sits at the very top of a phone screen.
  const live = started && phase.phase !== "ended";
  const progress = questionProgressLabel(game.current_index, game.question_count);

  return (
    <main className={live ? "play-view play-view--live" : "play-view"}>
      <ConnectionNotice connected={connected} />
      <header className={live ? "game-header play-header play-header--compact" : "game-header play-header"}>
        <div className="game-header__text">
          <h1 tabIndex={-1}>{cred.username}</h1>
          <p>
            <span>Room {game.code}</span>
            {/* How far through the game the room is, on every live screen. */}
            {live && progress && <> · <span className="game-header__progress">{progress}</span></>}
          </p>
        </div>
        <SettingsMenu />
      </header>
      {phase.phase === "lobby" && <LobbyAccessibility code={game.code} />}
      <GameFeedback phase={phase.phase} remaining={remaining}
        roundKey={`${game.id}:${game.current_index}`} answer={state?.my_answer ?? null}
        voided={state?.current_question?.voided ?? false} spectating={state?.role === "spectator" || !state?.player} />

      {phase.phase === "lobby" && (
        <div className="waiting" aria-live="polite">
          <span className="waiting__emoji" aria-hidden="true">
            🎮
          </span>
          <p>
            Waiting for the host to start
            <span className="waiting__dots" aria-hidden="true">
              <span className="waiting__dot" />
              <span className="waiting__dot" />
              <span className="waiting__dot" />
            </span>
          </p>
        </div>
      )}
      {phase.phase === "lobby" && (
        // Outside the live region above, so each join isn't read aloud.
        <section className="lobby-roster-section">
          {/* Who's here so far, so a waiting player knows the room is filling up. */}
          <p className="lobby-roster__count">
            {leaderboard.length === 1 ? "1 player in the room" : `${formatNumber(leaderboard.length)} players in the room`}
          </p>
          {leaderboard.length > 0 && (
            <ul className="lobby-roster" aria-label="Players in the room">
              {leaderboard.map((p) => (
                <li key={p.id} className={p.id === state?.player?.id ? "is-you" : undefined}>
                  {p.username}{p.id === state?.player?.id ? " (you)" : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <GameStage
        timerMs={answerTimerMs(game, question)}
        doublePoints={questionMultiplier(game) === 2}
        phase={phase}
        question={question}
        currentIndex={game.current_index}
        questionCount={game.question_count}
        revealAt={game.reveal_at}
        offset={offset}
        remaining={remaining}
        isHost={false}
        spectating={spectating}
        myAnswer={state?.my_answer}
        playerToken={cred.token}
        reveal={reveal}
        distribution={null}
        results={results?.index === game.current_index ? results : null}
        onResult={setResult}
      />

      {/* Below the stage, so it never pushes the question down. */}
      {phase.phase === "question" && <AnswerProgress state={state} token={token} />}

      {phase.phase === "review" && state && <RoundRecap state={state} baseline={roundBaseline} />}

      {started && phase.phase !== "ended" && (
        <section>
          <h2>Leaderboard</h2>
          <PlayerLeaderboard standings={leaderboard} myPlayerId={state?.player?.id} />
        </section>
      )}

      {/* Challenge and "seen before" sit at the very bottom of the screen. */}
      <QuestionHelp
        phase={phase}
        currentIndex={game.current_index}
        playerToken={cred.token}
        spectating={spectating}
        challenging={challenging}
        challengeError={challengeError}
        showAnswerDispute={markedWrong}
        onChallenge={(t) => void raiseChallenge(t)}
      />

      {phase.phase === "ended" && (
        <>
          <GameOver
            recapToken={token}
            standings={leaderboard}
            myPlayerId={state?.player?.id}
            roomCode={game.code}
            playAgain={<Rematch code={game.code} rematchCode={state?.game.rematch_code} />}
          />
        </>
      )}
    </main>
  );
}

export default function PlayPage() {
  return (
    <Suspense>
      <PlayView />
    </Suspense>
  );
}
