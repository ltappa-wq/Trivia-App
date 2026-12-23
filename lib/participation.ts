// Pure helper for the host's review-screen player list (see managePlayers).
// For each active player: did they answer the current question, and how many
// questions in a row (counting back from the current one) have they left
// unanswered since their last answer. Questions before a player's first answer
// are not counted, since a late joiner wasn't there for them; such a player is
// reported as having no answers yet instead.

export interface PlayerParticipation {
  id: string;
  username: string;
  answeredCurrent: boolean;
  /** Consecutive unanswered questions ending at the current one; 0 if they answered it. */
  missedInARow: number;
  /** True when the player hasn't answered any question yet. */
  noAnswersYet: boolean;
}

export function participationFrom(
  players: { id: string; username: string }[],
  questions: { id: string; index: number }[],
  answers: { question_id: string; player_id: string }[],
  currentIndex: number,
): PlayerParticipation[] {
  const indexById = new Map(questions.map((q) => [q.id, q.index]));
  const answeredByPlayer = new Map<string, Set<number>>();
  for (const a of answers) {
    const index = indexById.get(a.question_id);
    if (index === undefined) continue;
    const set = answeredByPlayer.get(a.player_id) ?? new Set<number>();
    set.add(index);
    answeredByPlayer.set(a.player_id, set);
  }
  const rows = players.map((p) => {
    const answered = answeredByPlayer.get(p.id) ?? new Set<number>();
    let missed = 0;
    for (let i = currentIndex; i >= 0 && !answered.has(i); i--) missed++;
    const noAnswersYet = answered.size === 0;
    return {
      id: p.id,
      username: p.username,
      answeredCurrent: answered.has(currentIndex),
      missedInARow: noAnswersYet ? 0 : missed,
      noAnswersYet,
    };
  });
  // Least engaged first, so the players a host is looking for are on top.
  const weight = (r: PlayerParticipation) => (r.noAnswersYet ? 1_000 : r.missedInARow);
  return rows.sort((a, b) => weight(b) - weight(a) || a.username.localeCompare(b.username));
}

/** A short, plain description of a player's recent participation. */
export function participationLabel(p: PlayerParticipation): string {
  if (p.noAnswersYet) return "No answers yet";
  if (p.answeredCurrent) return "Answered";
  return p.missedInARow === 1 ? "Didn’t answer this one" : `Missed the last ${p.missedInARow}`;
}
