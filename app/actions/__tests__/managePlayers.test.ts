import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn(), broadcast: vi.fn(), authorize: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ rpc: m.rpc }) }));
vi.mock("@/lib/serverAuth", () => ({ authorizeHostByCode: m.authorize }));
vi.mock("@/lib/realtime/broadcast", () => ({ broadcastToRoom: m.broadcast }));
import { removePlayer, reviewParticipation } from "../managePlayers";
beforeEach(() => vi.clearAllMocks());

it("removes through the host-checked RPC and tells the room to reconcile", async () => {
  m.rpc.mockResolvedValue({ data: true, error: null });
  await expect(removePlayer("12345", "host", "p1")).resolves.toEqual({ removed: true });
  expect(m.rpc).toHaveBeenCalledWith("remove_player", { p_token: "host", p_code: "12345", p_player_id: "p1" });
  expect(m.broadcast).toHaveBeenCalledWith("12345", "leaderboard", {});
});

it("surfaces a refusal and broadcasts nothing", async () => {
  m.rpc.mockResolvedValue({ data: null, error: { message: "Players can be removed only on the review screen" } });
  await expect(removePlayer("12345", "host", "p1")).rejects.toThrow("only on the review screen");
  expect(m.broadcast).not.toHaveBeenCalled();
});

it("does not broadcast when the player was already gone", async () => {
  m.rpc.mockResolvedValue({ data: false, error: null });
  await expect(removePlayer("12345", "host", "p1")).resolves.toEqual({ removed: false });
  expect(m.broadcast).not.toHaveBeenCalled();
});

it("lists nothing outside review and requires the host token", async () => {
  m.authorize.mockResolvedValue({ id: "g", status: "active", reviewing: false, current_index: 1 });
  await expect(reviewParticipation("12345", "host")).resolves.toEqual([]);
  m.authorize.mockRejectedValue(new Error("Not authorized"));
  await expect(reviewParticipation("12345", "player")).rejects.toThrow("Not authorized");
});
