import { forgetToken } from "@/lib/clientSession";
// U6. Client-side realtime: hydrate-then-delta (KTD8).
// A client hydrates authoritative state from Postgres through the token-validated
// security-definer RPC (never a direct table read — anon is default-deny, U2),
// then subscribes to the per-room Broadcast channel and treats each event as a
// signal to reconcile. Because Broadcast is best-effort, a dropped event simply
// means the next hydrate corrects it.

import { getBrowserClient } from "@/lib/supabase/browser";
import { roomChannel, type RoomEvent } from "./events";
import type {
  AnswerDistribution,
  HydratedState,
  OpenChallenge,
  QuestionResults as QuestionResultsData,
  RevealedAnswer,
} from "@/lib/db/types";
import type { SuggestionRow } from "@/lib/suggestions";

export async function hydrate(token: string): Promise<HydratedState | null> {
  const { data, error } = await getBrowserClient().rpc("hydrate_game_state", {
    p_token: token,
  });
  if (error) throw new Error(error.message);
  const state = (data as HydratedState | null) ?? null;
  // Ended games still need identity for standings, placement and feedback.
  if (!state) forgetToken(token);
  return state;
}

/** Host-only: authoritative open challenges for the adjudication panel (U8). */
/**
 * U10 / R8. This room's player category suggestions, host-gated. The RPC returns
 * an empty list for any non-host token rather than an error, so it never becomes
 * an oracle for whether a token is a host token.
 */
export async function listCategorySuggestions(token: string): Promise<SuggestionRow[]> {
  const { data, error } = await getBrowserClient().rpc("list_category_suggestions", {
    p_token: token,
  });
  if (error) throw new Error(error.message);
  return (data as SuggestionRow[] | null) ?? [];
}

export async function listOpenChallenges(token: string): Promise<OpenChallenge[]> {
  const { data, error } = await getBrowserClient().rpc("list_open_challenges", {
    p_token: token,
  });
  if (error) throw new Error(error.message);
  return (data as OpenChallenge[] | null) ?? [];
}

/**
 * R1. Current question's answer key, returned only when the room is reviewing or
 * the game has ended (the RPC gates on phase). Null while a question is still
 * answerable, so this can never help a player who could still submit.
 */
export async function revealAnswer(token: string): Promise<RevealedAnswer | null> {
  const { data, error } = await getBrowserClient().rpc("reveal_answer", {
    p_token: token,
  });
  if (error) throw new Error(error.message);
  return (data as RevealedAnswer | null) ?? null;
}

/**
 * R5. Per-option answer counts for the current question, returned only when the
 * room is reviewing or the game has ended (the RPC gates on phase, like
 * revealAnswer). Null while a question is still answerable, so it can never leak
 * the popular answer to a player who could still submit.
 */
export async function answerDistribution(
  token: string,
): Promise<AnswerDistribution | null> {
  const { data, error } = await getBrowserClient().rpc("answer_distribution", {
    p_token: token,
  });
  if (error) throw new Error(error.message);
  return (data as AnswerDistribution | null) ?? null;
}

/**
 * Who answered the current question correctly, plus right / wrong / unanswered
 * counts. Gated like answerDistribution: null until the room is reviewing or the
 * game has ended. Readable with any participant token. The RPC arrives in
 * migration 0026, so callers treat a failure as "no results to show".
 */
export async function questionResults(
  token: string,
): Promise<QuestionResultsData | null> {
  const { data, error } = await getBrowserClient().rpc("question_results", {
    p_token: token,
  });
  if (error) throw new Error(error.message);
  return (data as QuestionResultsData | null) ?? null;
}

export type RoomHandlers = Partial<
  Record<RoomEvent, (payload: Record<string, unknown>) => void>
>;

/**
 * Subscribe to a room's Broadcast channel. `onSubscribed` fires on every
 * SUBSCRIBED transition — including after a dropped connection reconnects — so
 * the caller re-hydrates authoritative state and recovers any deltas missed
 * while offline (KTD8; plan DoD: hydrate on subscribe/reconnect). `onStatus`
 * reports whether the live channel is currently connected, so pages can show a
 * reconnecting notice. Returns an unsubscribe function.
 */
export function subscribeToRoom(
  code: string,
  handlers: RoomHandlers,
  onSubscribed?: () => void,
  onStatus?: (connected: boolean) => void,
): () => void {
  const supabase = getBrowserClient();
  const channel = supabase.channel(roomChannel(code));
  for (const [event, handler] of Object.entries(handlers)) {
    if (!handler) continue;
    channel.on(
      "broadcast",
      { event },
      (message: { payload: Record<string, unknown> }) => handler(message.payload),
    );
  }
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") onSubscribed?.();
    if (status === "SUBSCRIBED") onStatus?.(true);
    else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") onStatus?.(false);
  });
  return () => {
    void supabase.removeChannel(channel);
  };
}
