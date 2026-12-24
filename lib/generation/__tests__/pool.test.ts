import { describe, expect, it, vi } from "vitest";
import { drawPoolQuestions, releasePoolQuestions, shuffled, type PoolClient, type PoolRow } from "../pool";

const row = (id: string, over: Partial<PoolRow> = {}): PoolRow => ({
  id, prompt: `Q ${id}?`, mode: "multiple_choice", options: ["A", "B", "C", "D"], correct_option: 1,
  accepted_variants: null, difficulty: "easy", explanation: "Why.", fact_key: `Fact ${id}`, ...over });

function client(byMode: Record<string, PoolRow[] | Error>) {
  const rpc = vi.fn(async (_name: string, args: { p_mode: string }) => {
    const result = byMode[args.p_mode] ?? [];
    return result instanceof Error ? { data: null, error: { message: result.message } } : { data: result, error: null };
  });
  const ids: string[][] = [];
  const update = vi.fn(() => ({ in: async (_c: string, values: string[]) => { ids.push(values); return { error: null }; } }));
  return { client: { rpc, from: () => ({ update }) } as unknown as PoolClient, rpc, update, ids };
}

describe("drawing from the question pool", () => {
  it("asks for each mode's count in the game's categories and difficulty", async () => {
    const { client: c, rpc } = client({ multiple_choice: [row("a")], type_answer: [row("t", { mode: "type_answer", options: null, correct_option: null, accepted_variants: ["Nile"] })] });
    const draw = await drawPoolQuestions(c, ["Geography"], "easy", new Map([["multiple_choice", 2], ["type_answer", 1], ["true_false", 0]]));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledWith("claim_pool_questions", { p_categories: ["Geography"], p_mode: "multiple_choice", p_difficulty: "easy", p_count: 2 });
    expect(draw.ids).toEqual(["a", "t"]);
    expect(draw.byMode.get("multiple_choice")).toEqual([{ prompt: "Q a?", mode: "multiple_choice", options: ["A", "B", "C", "D"], correct_option: 1, difficulty: "easy", explanation: "Why.", fact: "Fact a" }]);
    expect(draw.byMode.get("type_answer")?.[0]).toMatchObject({ mode: "type_answer", accepted_variants: ["Nile"] });
  });

  it("gives true/false questions their fixed choices and drops malformed rows", async () => {
    const { client: c } = client({ true_false: [row("tf", { mode: "true_false", options: null, correct_option: 0 }), row("bad", { mode: "true_false", correct_option: 5 })] });
    const draw = await drawPoolQuestions(c, ["Science"], "easy", new Map([["true_false", 2]]));
    expect(draw.byMode.get("true_false")).toEqual([expect.objectContaining({ options: ["True", "False"], correct_option: 0 })]);
    // Both were claimed, so both are released if the game fails.
    expect(draw.ids).toEqual(["tf", "bad"]);
  });

  it("draws nothing before the database update, or with no categories", async () => {
    const { client: c } = client({ multiple_choice: new Error("Could not find the function public.claim_pool_questions") });
    expect((await drawPoolQuestions(c, ["X"], "easy", new Map([["multiple_choice", 3]]), () => {})).ids).toEqual([]);
    const { client: d, rpc } = client({});
    expect((await drawPoolQuestions(d, [], "easy", new Map([["multiple_choice", 3]]))).ids).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("puts drawn questions back, and does nothing when none were drawn", async () => {
    const { client: c, update, ids } = client({});
    await releasePoolQuestions(c, []);
    expect(update).not.toHaveBeenCalled();
    await releasePoolQuestions(c, ["a", "b"]);
    expect(update).toHaveBeenCalledWith({ pool_used_at: null });
    expect(ids).toEqual([["a", "b"]]);
  });

  it("shuffles without losing items", () => {
    expect(shuffled([1, 2, 3, 4], () => 0).sort()).toEqual([1, 2, 3, 4]);
  });
});
