import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { feedbackSender } from "@/lib/feedbackSender";

function client(row: { role: string; player_id: string | null } | null, username = "Ada") {
  const maybeSingle = vi.fn(async () => ({ data: { username }, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const rpc = vi.fn(async () => ({ data: row ? [row] : [], error: null }));
  return { supabase: { rpc, from: vi.fn(() => ({ select })) } as unknown as SupabaseClient, rpc, eq };
}

describe("feedbackSender", () => {
  it("resolves a player's username from their own token", async () => {
    const { supabase, rpc, eq } = client({ role: "player", player_id: "p1" });
    await expect(feedbackSender(supabase, "tok")).resolves.toBe("Ada");
    expect(rpc).toHaveBeenCalledWith("resolve_token", { p_token: "tok" });
    expect(eq).toHaveBeenCalledWith("id", "p1");
  });

  it("labels a host-only gamemaster as Host", async () => {
    await expect(feedbackSender(client({ role: "host", player_id: null }).supabase, "h")).resolves.toBe("Host");
  });

  it("returns null without a token, for unknown tokens and for the TV display", async () => {
    const { supabase, rpc } = client(null);
    await expect(feedbackSender(supabase, null)).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    await expect(feedbackSender(supabase, "nope")).resolves.toBeNull();
    await expect(feedbackSender(client({ role: "display", player_id: null }).supabase, "d")).resolves.toBeNull();
  });

  it("never throws when the lookup fails", async () => {
    const supabase = { rpc: vi.fn(async () => { throw new Error("down"); }) } as unknown as SupabaseClient;
    await expect(feedbackSender(supabase, "tok")).resolves.toBeNull();
  });
});
