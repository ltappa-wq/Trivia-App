import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ from: vi.fn(), limit: vi.fn(async () => true), generate: vi.fn(), calls: [] as Array<[string, ...unknown[]]> }));
vi.mock("@/lib/generation/xai", () => ({ generateQuestions: m.generate, GenerationError: class extends Error {}, generationFailureMessage: () => "The AI could not produce enough questions." }));
vi.mock("@/lib/generation/bankQuery", () => ({ fetchBankEntries: vi.fn(async () => ({ entries: [] })), fetchFlaggedEntries: vi.fn(async () => []), fetchReportedQuestions: vi.fn(async () => []), buildBankExclusions: vi.fn(() => ({ seen: new Set(), promptsByAnswer: new Map(), avoidPrompts: [] })) }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ from: m.from }) }));
vi.mock("@/lib/rateLimit", () => ({ checkSharedRateLimit: m.limit }));
vi.mock("@/lib/serverRequest", () => ({ callerIp: async () => "1.2.3.4" }));
import { listPool, setPoolStatus, writePoolQuestions } from "../questionPool";

/** A chainable query that records each call and resolves to `result`. */
function chain(result: unknown) {
  const q: Record<string, unknown> = {};
  for (const name of ["select", "is", "eq", "order", "range", "update", "upsert"]) {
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

it("lists only unreviewed questions written for the pool, with counts", async () => {
  m.from.mockImplementation(() => chain({ data: [{ id: "x" }], error: null, count: 4 }));
  const page = await listPool("correct horse", "unreviewed");
  expect(page.items).toEqual([{ id: "x" }]);
  expect(page.counts).toEqual({ unreviewed: 4, approved: 4, available: 4, rejected: 4 });
  expect(m.calls).toEqual(expect.arrayContaining([["eq", "pool_candidate", true], ["is", "pool_status", null], ["eq", "repeat_reports", 0], ["range", 0, 24]]));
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

describe("writing new pool questions", () => {
  const request = { category: "Geography", difficulty: "easy" as const, mode: "multiple_choice" as const, count: 2 };
  it("writes them checked against the whole bank and saves them as pool candidates", async () => {
    vi.stubEnv("XAI_API_KEY", "k");
    m.generate.mockResolvedValue([
      { prompt: "Which river is longest?", mode: "multiple_choice", options: ["Nile", "Amazon"], correct_option: 0, difficulty: "easy", explanation: null, fact: "The Nile is the longest river" },
    ]);
    m.from.mockImplementation(() => chain({ data: [{ id: "new" }], error: null }));
    await expect(writePoolQuestions("correct horse", request)).resolves.toEqual({ written: 1 });
    expect(m.generate.mock.calls[0]![0]).toEqual({ categories: ["Geography"], count: 2, mode: "multiple_choice", difficulty: "easy" });
    const upsert = m.calls.find(([name]) => name === "upsert")!;
    expect(upsert[1]).toEqual([expect.objectContaining({ prompt_norm: "which river is longest", answer_norm: "nile",
      categories: ["Geography"], fact_key: "The Nile is the longest river", pool_candidate: true })]);
    expect(upsert[2]).toEqual({ onConflict: "prompt_norm", ignoreDuplicates: true });
    expect(m.limit).toHaveBeenCalledWith(expect.anything(), "pool-write:1.2.3.4", expect.any(Number), expect.any(Number));
  });
  it("checks the request before spending an AI call", async () => {
    vi.stubEnv("XAI_API_KEY", "k");
    await expect(writePoolQuestions("correct horse", { ...request, count: 99 })).rejects.toThrow("1 to 25");
    await expect(writePoolQuestions("correct horse", { ...request, category: "" })).rejects.toThrow("category");
    await expect(writePoolQuestions("correct horse", { ...request, mode: "mixed" as never })).rejects.toThrow("answer type");
    await expect(writePoolQuestions("guess", request)).rejects.toThrow("Wrong password");
    expect(m.generate).not.toHaveBeenCalled();
  });
});
