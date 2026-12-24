import { describe, expect, it, vi } from "vitest";
import { factSimilarity, isDuplicateFact, normalizeFact } from "../factKey";
import { answerAliases } from "../answerAliases";
import { aiDuplicateFilter, buildMessages, generateQuestions, planSubtopics } from "../xai";
import { buildBankExclusions, fetchFlaggedEntries, fetchReportedQuestions, type FlaggedQueryClient, type ReportedQueryClient } from "../bankQuery";
import type { BankExclusions } from "../bankQuery";
import type { GenerationParams } from "../schema";

const params: GenerationParams = { categories: ["Geography"], count: 2, mode: "multiple_choice", difficulty: "easy" };

function mcq(prompt: string, answer: string, fact?: string) {
  return { prompt, options: [answer, "x-wrong", "y-wrong", "z-wrong"], correct_option: 0, difficulty: "easy", ...(fact ? { fact } : {}) };
}
/** One scripted completion per call; extra calls reuse the last payload. */
function scripted(payloads: unknown[]) {
  let call = 0;
  return vi.fn(async () => {
    const content = payloads[Math.min(call++, payloads.length - 1)];
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) } as unknown as Response;
  });
}
const noBank = (over: Partial<BankExclusions> = {}): BankExclusions => ({ seen: new Set(), promptsByAnswer: new Map(), avoidPrompts: [], ...over });
const resolved = { apiKey: "k", baseUrl: "https://x", model: "m", timeoutMs: 1000 };

describe("fact labels", () => {
  it("treat reworded and flipped questions as the same fact, and different facts as different", () => {
    expect(isDuplicateFact("France's capital city is Paris", ["Paris is the capital of France"])).toBe(true);
    expect(factSimilarity("Paris is the capital of France", "France borders Spain")).toBeLessThan(0.75);
    expect(isDuplicateFact("The Eiffel Tower is in Paris", ["Paris is the capital of France"])).toBe(false);
  });
  it("drop missing, overlong or control-character facts", () => {
    expect(normalizeFact("  Paris is   the capital of France ")).toBe("Paris is the capital of France");
    expect(normalizeFact(42)).toBeNull();
    expect(normalizeFact("x".repeat(200))).toBeNull();
    expect(normalizeFact("bad\u0007fact")).toBeNull();
  });
});

describe("answer aliases", () => {
  it("match qualified and article forms", () => {
    expect(answerAliases("Paris, France")).toContain("paris");
    expect(answerAliases("The Beatles")).toContain("beatles");
    expect(answerAliases("Springfield (Illinois)")).toContain("springfield");
    expect(answerAliases("Jupiter")).toEqual(["jupiter"]);
  });
});

describe("generation duplicate checks", () => {
  it("rejects a flipped question that tests a fact already in this game", async () => {
    const fetchImpl = scripted([
      { questions: [mcq("What is the capital of France?", "Paris", "Paris is the capital of France"),
        mcq("Paris is the capital of which country?", "France", "France's capital is Paris")] },
      { questions: [mcq("Which planet is largest?", "Jupiter", "Jupiter is the largest planet")] },
    ]);
    const out = await generateQuestions(params, { apiKey: "k", fetchImpl });
    expect(out.map((q) => q.prompt)).toEqual(["What is the capital of France?", "Which planet is largest?"]);
  });

  it("rejects a fact used in a past game or reported as a repeat", async () => {
    const fetchImpl = scripted([
      { questions: [mcq("Name France's capital.", "Paris", "Paris is the capital of France"),
        mcq("Largest ocean?", "Pacific", "The Pacific is the largest ocean"), mcq("Longest river?", "Nile", "The Nile is the longest river")] },
    ]);
    const out = await generateQuestions(params, { apiKey: "k", fetchImpl }, noBank({ facts: ["Paris is the capital of France"] }));
    expect(out.map((q) => q.prompt)).toEqual(["Largest ocean?", "Longest river?"]);
  });

  it("rejects a reworded question in this game even when its answer differs", async () => {
    const fetchImpl = scripted([
      { questions: [mcq("Which river is the longest in Africa?", "Nile"),
        mcq("Which is the longest river in Africa?", "The Nile River"), mcq("Tallest mountain?", "Everest")] },
    ]);
    const out = await generateQuestions(params, { apiKey: "k", fetchImpl });
    expect(out.map((q) => q.prompt)).toEqual(["Which river is the longest in Africa?", "Tallest mountain?"]);
  });

  it("treats 'Paris, France' as the same answer as 'Paris' within a game", async () => {
    const fetchImpl = scripted([
      { questions: [mcq("Where is the Louvre?", "Paris"), mcq("Which city hosted the 1900 Olympics?", "Paris, France"), mcq("Tallest mountain?", "Everest")] },
    ]);
    const out = await generateQuestions(params, { apiKey: "k", fetchImpl });
    expect(out.map((q) => q.prompt)).toEqual(["Where is the Louvre?", "Tallest mountain?"]);
  });

  it("asks the AI for facts, avoids used facts and spreads across planned subtopics", () => {
    const [, user] = buildMessages(params, 4, [], [], { avoidFacts: ["Paris is the capital of France"], subtopics: ["rivers of Asia", "deserts"] });
    expect(user.content).toContain('"fact"');
    expect(user.content).toContain("- Paris is the capital of France");
    expect(user.content).toContain("- rivers of Asia");
    expect(user.content).toContain("flipped");
  });

  it("drops what the AI duplicate check flags, and keeps everything if the check fails", async () => {
    const candidates = [mcq("A?", "a"), mcq("B?", "b"), mcq("C?", "c")];
    const ok = await aiDuplicateFilter(candidates, ["earlier"], { ...resolved, fetchImpl: scripted([{ duplicates: [1, 9] }]) });
    expect(ok.kept).toEqual([candidates[0], candidates[2]]);
    expect(ok.rejected).toBe(1);
    const broken = vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch;
    const fallback = await aiDuplicateFilter(candidates, [], { ...resolved, fetchImpl: broken });
    expect(fallback.kept).toEqual(candidates);
  });

  it("runs the AI duplicate check per batch when enabled", async () => {
    const fetchImpl = scripted([
      { questions: [mcq("Q1?", "a1"), mcq("Q2?", "a2"), mcq("Q3?", "a3")] },
      { duplicates: [0] },
    ]);
    const rejected = vi.fn();
    const out = await generateQuestions(params, { apiKey: "k", fetchImpl, aiDuplicateCheck: true, onDuplicateRejections: rejected });
    expect(out.map((q) => q.prompt)).toEqual(["Q2?", "Q3?"]);
    expect(rejected).toHaveBeenCalledWith(1);
  });

  it("plans subtopics once, best effort", async () => {
    const topics = await planSubtopics(params, 6, { ...resolved, fetchImpl: scripted([{ subtopics: ["Rivers", "rivers", "Deserts", 7] }]) });
    expect(topics).toEqual(["Rivers", "Deserts"]);
    const broken = vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch;
    expect(await planSubtopics(params, 6, { ...resolved, fetchImpl: broken })).toEqual([]);
  });

  it("sends planned subtopics to generation when enabled", async () => {
    const fetchImpl = scripted([
      { subtopics: ["Volcanoes", "Glaciers"] },
      { questions: [mcq("Q1?", "a1"), mcq("Q2?", "a2")] },
    ]);
    await generateQuestions(params, { apiKey: "k", fetchImpl, planSubtopics: true });
    const body = JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, { body: string }])[1].body);
    expect(body.messages[1].content).toContain("- Volcanoes");
  });
});

describe("reported repeats", () => {
  it("lead the fact avoid-list and block their prompts in every game", () => {
    const ex = buildBankExclusions(
      [{ prompt: "Recent?", prompt_norm: "recent", answer_norm: "r", fact_key: "Recent fact" }],
      40,
      [{ prompt: "Reported?", prompt_norm: "reported", answer_norm: "x", fact_key: "Reported fact" }],
    );
    expect(ex.avoidFacts?.[0]).toBe("Reported fact");
    expect(ex.facts).toEqual(["Reported fact", "Recent fact"]);
    expect(ex.seen.has("reported")).toBe(true);
  });
  it("reads them across all categories and degrades to none on error", async () => {
    const limit = vi.fn(async () => ({ data: null, error: { message: "column repeat_reports does not exist" } }));
    const client = { from: () => ({ select: () => ({ gt: () => ({ order: () => ({ limit }) }) }) }) } as unknown as FlaggedQueryClient;
    expect(await fetchFlaggedEntries(client, { log: () => {} })).toEqual([]);
  });
  it("anchor rewordings, so the same answer with similar wording is rejected", async () => {
    const ex = buildBankExclusions([], 40,
      [{ prompt: "What is the capital of Australia?", prompt_norm: "what is the capital of australia", answer_norm: "canberra" }]);
    expect(ex.promptsByAnswer.get("canberra")).toEqual(["what is the capital of australia"]);
    const fetchImpl = scripted([
      { questions: [mcq("Which city is the capital of Australia?", "Canberra"),
        mcq("Largest ocean?", "Pacific"), mcq("Longest river?", "Nile")] },
    ]);
    const out = await generateQuestions(params, { apiKey: "k", fetchImpl }, ex);
    expect(out.map((q) => q.prompt)).toEqual(["Largest ocean?", "Longest river?"]);
  });
  it("are also read straight from the reports, so an unmarked bank row can't hide one", async () => {
    const limit = vi.fn(async () => ({ data: [
      { questions: { prompt: "What is the capital of Australia??", mode: "multiple_choice", options: ["Sydney", "Canberra"], correct_option: 1, accepted_variants: null } },
      { questions: null },
    ], error: null }));
    const select = vi.fn(() => ({ order: () => ({ limit }) }));
    const client = { from: vi.fn(() => ({ select })) } as unknown as ReportedQueryClient;
    expect(await fetchReportedQuestions(client, { log: () => {} })).toEqual([
      { prompt: "What is the capital of Australia??", prompt_norm: "what is the capital of australia", answer_norm: "canberra", answer_text: "Canberra", fact_key: null },
    ]);
    expect(client.from).toHaveBeenCalledWith("repeat_reports");
    const broken = { from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: null, error: { message: "relation does not exist" } }) }) }) }) } as unknown as ReportedQueryClient;
    expect(await fetchReportedQuestions(broken, { log: () => {} })).toEqual([]);
  });
});
