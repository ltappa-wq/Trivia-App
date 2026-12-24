import { describe, expect, it, vi } from "vitest";
import { buildBankExclusions } from "../bankQuery";
import { generateQuestions } from "../xai";
import { backfillFactLabels, labelFacts, type BackfillClient, type UnlabeledRow } from "../factBackfill";
import type { GenerationParams } from "../schema";

const params: GenerationParams = { categories: ["World Capitals"], count: 2, mode: "multiple_choice", difficulty: "easy" };
const mcq = (prompt: string, answer: string) => ({ prompt, options: [answer, "x-wrong", "y-wrong", "z-wrong"], correct_option: 0, difficulty: "easy" });
function scripted(payloads: unknown[]) {
  let call = 0;
  return vi.fn(async (_url: string, _init?: { body: string }) => {
    const content = payloads[Math.min(call++, payloads.length - 1)];
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) } as unknown as Response;
  });
}
const resolved = { apiKey: "k", baseUrl: "https://x", model: "m", timeoutMs: 1000 };

describe("reported answers are blocked outright", () => {
  const reported = [{ prompt: "What is the capital of Australia?", prompt_norm: "what is the capital of australia",
    answer_norm: "canberra", answer_text: "Canberra, ACT" }];

  it("collects the answer and its alias forms", () => {
    const { blockedAnswers } = buildBankExclusions([], 40, reported);
    expect([...blockedAnswers!]).toEqual(expect.arrayContaining(["canberra", "canberra act"]));
  });

  it("rejects any question with that answer, however differently it is worded", async () => {
    const fetchImpl = scripted([{ questions: [
      mcq("Which city was purpose-built in 1913 to host Parliament House?", "Canberra"),
      mcq("Largest ocean?", "Pacific"), mcq("Longest river?", "Nile")] }]);
    const out = await generateQuestions(params, { apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch }, buildBankExclusions([], 40, reported));
    expect(out.map((q) => q.prompt)).toEqual(["Largest ocean?", "Longest river?"]);
    const body = JSON.parse(fetchImpl.mock.calls[0]![1]!.body);
    expect(body.messages[1].content).toContain("- canberra");
  });

  it("never blocks true/false questions by their answer", () => {
    const { blockedAnswers } = buildBankExclusions([], 40,
      [{ prompt: "The sun is a star.", prompt_norm: "the sun is a star", answer_norm: null, answer_text: null }]);
    expect(blockedAnswers!.size).toBe(0);
  });
});

describe("fact labels for older questions", () => {
  const row = (id: string, over: Partial<UnlabeledRow> = {}): UnlabeledRow => ({
    id, prompt: `Q ${id}?`, mode: "multiple_choice", options: [`A ${id}`, "B"], correct_option: 0, accepted_variants: null, ...over });

  it("asks for one fact per question and keeps only usable ones", async () => {
    const fetchImpl = scripted([{ facts: [{ index: 0, fact: "Canberra is the capital of Australia" }, { index: 1, fact: "x".repeat(300) }, { index: 9, fact: "Out of range" }] }]);
    const facts = await labelFacts([row("a"), row("b", { mode: "type_answer", options: null, correct_option: null, accepted_variants: ["Nile"] })],
      { ...resolved, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect([...facts]).toEqual([["a", "Canberra is the capital of Australia"]]);
    const user = JSON.parse(JSON.parse(fetchImpl.mock.calls[0]![1]!.body).messages[1].content);
    expect(user.questions).toEqual([{ index: 0, question: "Q a?", correct_answer: "A a" }, { index: 1, question: "Q b?", correct_answer: "Nile" }]);
  });

  function fakeClient(scopedRows: UnlabeledRow[], otherRows: UnlabeledRow[]) {
    const updates: Array<[string, string]> = [];
    const reads: boolean[] = [];
    const client = {
      from: () => ({
        select: () => {
          let scoped = false;
          const q = {
            is: () => q,
            overlaps: () => { scoped = true; return q; },
            order: () => q,
            limit: async (n: number) => { reads.push(scoped); return { data: (scoped ? scopedRows : [...scopedRows, ...otherRows]).slice(0, n), error: null }; },
          };
          return q;
        },
        update: (values: { fact_key: string }) => {
          let id = "";
          const u = { eq: (_c: string, v: string) => { id = v; return u; }, is: async () => { updates.push([id, values.fact_key]); return { error: null }; } };
          return u;
        },
      }),
    } as unknown as BackfillClient;
    return { client, updates, reads };
  }

  it("labels the game's categories first, then others, within the per-game limit, filling only empty labels", async () => {
    const { client, updates, reads } = fakeClient([row("s1"), row("s2")], [row("o1"), row("o2")]);
    const fetchImpl = vi.fn(async (_url: string, init?: { body: string }) => {
      const user = JSON.parse(JSON.parse(init!.body).messages[1].content);
      const facts = user.questions.map((q: { index: number; question: string }) => ({ index: q.index, fact: `Fact about ${q.question}` }));
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ facts }) } }] }) } as unknown as Response;
    });
    const written = await backfillFactLabels(client, ["World Capitals"], { ...resolved, fetchImpl: fetchImpl as unknown as typeof fetch },
      { limit: 3, batchSize: 2, log: () => {} });
    expect(reads).toEqual([true, false]);
    expect(written).toBe(3);
    expect(updates.map(([id]) => id)).toEqual(["s1", "s2", "o1"]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the read fails, and survives a failed AI batch", async () => {
    const broken = { from: () => ({ select: () => { const q = { is: () => q, overlaps: () => q, order: () => q,
      limit: async () => ({ data: null, error: { message: "column fact_key does not exist" } }) }; return q; } }) } as unknown as BackfillClient;
    expect(await backfillFactLabels(broken, ["X"], { ...resolved, fetchImpl: vi.fn() as unknown as typeof fetch }, { log: () => {} })).toBe(0);
    const { client, updates } = fakeClient([row("s1")], []);
    const down = vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch;
    expect(await backfillFactLabels(client, ["X"], { ...resolved, fetchImpl: down }, { log: () => {} })).toBe(0);
    expect(updates).toEqual([]);
  });
});
