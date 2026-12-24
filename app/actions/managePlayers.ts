"use server";
// Host-only player management on the review screen: see who is taking part and
// drop a player who isn't. Both actions authorize the host token (KTD7); the
// removal itself is the atomic, host-checked remove_player RPC (migration 0027),
// which only acts while the room is reviewing and not paused.

import { getServiceClient } from "@/lib/supabase/server";
import { authorizeHostByCode } from "@/lib/serverAuth";
import { broadcastToRoom } from "@/lib/realtime/broadcast";
import { ROOM_EVENTS } from "@/lib/realtime/events";
import { participationFrom, type PlayerParticipation } from "@/lib/participation";

export async function reviewParticipation(
  code: string,
  hostToken: string,
): Promise<PlayerParticipation[]> {
  const supabase = getServiceClient();
  const game = await authorizeHostByCode(supabase, code, hostToken);
  if (game.status !== "active" || !game.reviewing || game.current_index < 0) return [];

  const [{ data: players, error: pErr }, { data: questions, error: qErr }] = await Promise.all([
    supabase.from("players").select("id, username").eq("game_id", game.id).eq("is_spectator", false),
    supabase.from("questions").select("id, index").eq("game_id", game.id).lte("index", game.current_index),
  ]);
  if (pErr || qErr) throw new Error("Could not load players");
  const questionIds = (questions ?? []).map((q) => q.id as string);
  const { data: answers, error: aErr } = questionIds.length
    ? await supabase.from("answers").select("question_id, player_id").in("question_id", questionIds)
    : { data: [], error: null };
  if (aErr) throw new Error("Could not load answers");

  return participationFrom(
    (players ?? []) as { id: string; username: string }[],
    (questions ?? []) as { id: string; index: number }[],
    (answers ?? []) as { question_id: string; player_id: string }[],
    game.current_index,
  );
}

export async function removePlayer(
  code: string,
  hostToken: string,
  playerId: string,
): Promise<{ removed: boolean }> {
  const supabase = getServiceClient();
  const { data, error } = await supabase.rpc("remove_player", {
    p_token: hostToken,
    p_code: code,
    p_player_id: playerId,
  });
  if (error) throw new Error(error.message);
  const removed = data === true;
  // Everyone reconciles: the roster and standings drop the player, and the
  // removed device's token stops resolving.
  if (removed) await broadcastToRoom(code, ROOM_EVENTS.leaderboard, {});
  return { removed };
}
