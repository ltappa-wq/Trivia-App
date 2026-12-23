import "server-only";
// Resolves who sent end-of-game feedback from their own game token. Kept out of
// the "use server" module so it is not itself a client-callable action.

import type { SupabaseClient } from "@supabase/supabase-js";

/** Who sent the feedback, from their token: a player's username, "Host" for a
 * host-only gamemaster, or null when the token is absent or unknown. Lookup
 * failures never block the feedback itself. */
export async function feedbackSender(
  supabase: SupabaseClient,
  token: string | null | undefined,
): Promise<string | null> {
  if (!token) return null;
  try {
    const { data, error } = await supabase.rpc("resolve_token", { p_token: token });
    const row = (data as { role?: string; player_id?: string | null }[] | null)?.[0];
    if (error || !row) return null;
    if (row.role === "host") return "Host";
    if (row.role === "display" || !row.player_id) return null;
    const { data: player } = await supabase
      .from("players")
      .select("username")
      .eq("id", row.player_id)
      .maybeSingle();
    const name = (player?.username as string | undefined)?.trim();
    return name || null;
  } catch {
    return null;
  }
}
