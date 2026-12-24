import { afterEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), generate: vi.fn(), insert: vi.fn(), upsert: vi.fn(), update: vi.fn(), released: [] as string[][] }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ from: m.from, rpc: m.rpc }) }));
vi.mock("@/lib/generation/xai", () => ({ generateQuestions: m.generate, DEFAULT_BASE_URL: "https://x", DEFAULT_MODEL: "m" }));
vi.mock("@/lib/generation/bankQuery", () => ({ fetchBankEntries: vi.fn(async () => ({ entries: [] })), fetchFlaggedEntries: vi.fn(async () => []), fetchReportedQuestions: vi.fn(async () => []), buildBankExclusions: vi.fn(() => ({ seen: new Set(), promptsByAnswer: new Map(), avoidPrompts: [] })) }));
import { generateAndPersistQuestions } from "../generate";

const poolRow = (id: string, mode = "multiple_choice") => ({ id, prompt: `Pool ${id}?`, mode, options: mode === "type_answer" ? null : ["A", "B"], correct_option: 0,
  accepted_variants: mode === "type_answer" ? ["word"] : null, difficulty: "easy", explanation: null, fact_key: null });
const ai = (prompt: string, mode = "multiple_choice") => ({ prompt, mode, options: ["X", "Y"], correct_option: 1, difficulty: "easy" });

function setup(insertError: { message: string } | null = null) {
  vi.stubEnv("GENERATION_MODE", "live"); vi.stubEnv("XAI_API_KEY", "k");
  m.insert.mockResolvedValue({ error: insertError });
  m.upsert.mockResolvedValue({ error: null });
  m.update.mockReturnValue({ in: async (_c: string, ids: string[]) => { m.released.push(ids); return { error: null }; } });
  m.from.mockImplementation((table: string) => table === "questions" ? { insert: m.insert } : { upsert: m.upsert, update: m.update });
}
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); m.released.length = 0; });

it("uses approved pool questions first and has the AI write only the rest, checked against them", async () => {
  setup();
  m.rpc.mockResolvedValue({ data: [poolRow("p1"), poolRow("p2")], error: null });
  m.generate.mockResolvedValue([ai("AI 1?")]);
  const progress = vi.fn(async () => {});
  expect(await generateAndPersistQuestions("g", { categories: ["Geography"], count: 3, mode: "multiple_choice", difficulty: "easy" }, progress)).toBe(3);
  expect(m.rpc).toHaveBeenCalledWith("claim_pool_questions", { p_categories: ["Geography"], p_mode: "multiple_choice", p_difficulty: "easy", p_count: 3 });
  const [params, , , existing] = m.generate.mock.calls[0]!;
  expect(params).toMatchObject({ mode: "multiple_choice", count: 1 });
  expect(existing.map((q: { prompt: string }) => q.prompt)).toEqual(["Pool p1?", "Pool p2?"]);
  const prompts = m.insert.mock.calls[0]![0].map((r: { prompt: string }) => r.prompt).sort();
  expect(prompts).toEqual(["AI 1?", "Pool p1?", "Pool p2?"]);
  expect(progress).toHaveBeenCalledWith(2);
});

it("needs no AI call when the pool covers the whole game", async () => {
  setup();
  m.rpc.mockResolvedValue({ data: [poolRow("p1"), poolRow("p2")], error: null });
  await generateAndPersistQuestions("g", { categories: ["Geography"], count: 2, mode: "multiple_choice", difficulty: "easy" });
  expect(m.generate).not.toHaveBeenCalled();
  expect(m.insert.mock.calls[0]![0]).toHaveLength(2);
});

it("keeps each mixed-mode slot's answer mode", async () => {
  setup();
  m.rpc.mockImplementation(async (_n: string, args: { p_mode: string }) => ({ data: args.p_mode === "type_answer" ? [poolRow("t1", "type_answer")] : [], error: null }));
  m.generate.mockImplementation(async (params: { mode: string; count: number }) =>
    Array.from({ length: params.count }, (_, i) => ai(`${params.mode} ${i}?`, params.mode)));
  await generateAndPersistQuestions("g", { categories: ["Geography"], count: 4, mode: "mixed", difficulty: "easy" });
  expect(m.insert.mock.calls[0]![0].map((r: { mode: string }) => r.mode)).toEqual(["multiple_choice", "type_answer", "true_false", "multiple_choice"]);
  expect(m.insert.mock.calls[0]![0][1].prompt).toBe("Pool t1?");
  expect(m.generate.mock.calls.map((c) => c[0].mode)).not.toContain("type_answer");
});

it("puts drawn questions back when the game's questions can't be saved", async () => {
  setup({ message: "insert failed" });
  m.rpc.mockResolvedValue({ data: [poolRow("p1")], error: null });
  m.generate.mockResolvedValue([ai("AI 1?")]);
  await expect(generateAndPersistQuestions("g", { categories: ["Geography"], count: 2, mode: "multiple_choice", difficulty: "easy" })).rejects.toThrow("insert failed");
  expect(m.released).toEqual([["p1"]]);
});

it("skips the pool for family-friendly games and single replacements", async () => {
  setup();
  m.generate.mockResolvedValue([ai("AI 1?")]);
  await generateAndPersistQuestions("g", { categories: ["Geography"], count: 1, mode: "multiple_choice", difficulty: "easy" }, undefined,
    { existing: [], fixtureOffset: 0, persist: async () => {} });
  m.from.mockImplementation((table: string) => table === "questions" ? { insert: m.insert }
    : table === "games" ? { select: () => ({ eq: () => ({ single: async () => ({ data: {}, error: null }) }) }), update: () => ({ eq: async () => ({ error: null }) }) }
    : { upsert: m.upsert });
  await generateAndPersistQuestions("g", { categories: ["Geography"], count: 1, mode: "multiple_choice", difficulty: "easy", familyFriendly: true });
  expect(m.rpc).not.toHaveBeenCalled();
});
