import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ rpc: m.rpc }) }));
import { reportRepeat } from "../reportRepeat";
beforeEach(() => vi.clearAllMocks());
it("passes only the caller's token to the checked RPC", async () => {
  m.rpc.mockResolvedValue({ data: { reported: true, count: 2 }, error: null });
  await expect(reportRepeat("tok")).resolves.toEqual({ reported: true, count: 2 });
  expect(m.rpc).toHaveBeenCalledWith("report_repeat", { p_token: "tok" });
});
it("surfaces a refusal", async () => {
  m.rpc.mockResolvedValue({ data: null, error: { message: "Not authorized" } });
  await expect(reportRepeat("bad")).rejects.toThrow("Not authorized");
});
