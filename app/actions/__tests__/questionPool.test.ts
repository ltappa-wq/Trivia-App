import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ from: vi.fn(), limit: vi.fn(async () => true), calls: [] as Array<[string, ...unknown[]]> }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ from: m.from }) }));
vi.mock("@/lib/rateLimit", () => ({ checkSharedRateLimit: m.limit }));
vi.mock("@/lib/serverRequest", () => ({ callerIp: async () => "1.2.3.4" }));
import { listPool, setPoolStatus } from "../questionPool";

/** A chainable query that records each call and resolves to `result`. */
function chain(result: unknown) {
  const q: Record<string, unknown> = {};
  for (const name of ["select", "is", "eq", "order", "range", "update"]) {
    q[name] = (...args: unknown[]) => { m.calls.push([name, ...args]); return q; };
  }
  q.then = (resolve: (v: unknown) => void) => resolve(result);
  return q;
}
beforeEach(() => { vi.stubEnv("QUESTION_POOL_PASSWORD", "correct horse"); m.calls.length = 0; });
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it("is off until a review password is set", async () => {
  vi.stubEnv("QUESTION_POOL_PASSWORD", "");
  await expect(listPool("anything", "unreviewed")).rejects.toThrow("is off");
  expect(m.from).not.toHaveBeenCalled();
});

it("refuses a wrong password and a throttled caller before reading anything", async () => {
  await expect(listPool("guess", "unreviewed")).rejects.toThrow("Wrong password");
  expect(m.limit).toHaveBeenCalledWith(expect.anything(), "pool:1.2.3.4", expect.any(Number), expect.any(Number));
  m.limit.mockResolvedValueOnce(false);
  await expect(listPool("correct horse", "unreviewed")).rejects.toThrow("Too many requests");
  expect(m.from).not.toHaveBeenCalled();
});

it("lists unreviewed questions that weren't reported, with counts", async () => {
  m.from.mockImplementation(() => chain({ data: [{ id: "x" }], error: null, count: 4 }));
  const page = await listPool("correct horse", "unreviewed");
  expect(page.items).toEqual([{ id: "x" }]);
  expect(page.counts).toEqual({ unreviewed: 4, approved: 4, available: 4, rejected: 4 });
  expect(m.calls).toEqual(expect.arrayContaining([["is", "pool_status", null], ["eq", "repeat_reports", 0], ["range", 0, 24]]));
});

it("saves a decision, and an undo clears it", async () => {
  m.from.mockImplementation(() => chain({ error: null }));
  const id = "0b7f3a52-1d3e-4f55-9a7c-2b1f0e6c9d10";
  await setPoolStatus("correct horse", id, "approved");
  expect(m.calls[0]).toEqual(["update", expect.objectContaining({ pool_status: "approved", pool_reviewed_at: expect.any(String) })]);
  await setPoolStatus("correct horse", id, null);
  expect(m.calls).toContainEqual(["update", { pool_status: null, pool_reviewed_at: null }]);
  await expect(setPoolStatus("correct horse", "not-an-id", "approved")).rejects.toThrow("Unknown question");
});
