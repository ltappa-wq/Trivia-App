import { describe, expect, it, vi } from "vitest";
import {
  BANK_PAGE_SIZE,
  BANK_QUERY_LIMIT,
  MODEL_AVOID_PROMPT_CAP,
  buildBankExclusions,
  fetchBankEntries,
  type BankEntry,
  type BankQueryClient,
} from "../bankQuery";

// U3 / R3. The point of this unit is that the exclusion set is *knowable*:
// covering every category, ordered deterministically, paged, and bounded by a
// limit we chose. The old unbounded select could not tell a small bank from a
// truncated one, so these tests assert the query shape itself, not just results.

interface Recorded {
  table?: string;
  columns: string[];
  orders: Array<[string, boolean]>;
  ranges: Array<[number, number]>;
}

/** Serves `rows` page by page through .range(), the way PostgREST does. */
function fakeClient(result: {
  data?: BankEntry[] | null;
  error?: { message: string } | null;
}): { client: BankQueryClient; recorded: Recorded } {
  const recorded: Recorded = { columns: [], orders: [], ranges: [] };
  const client: BankQueryClient = {
    from(table) {
      recorded.table = table;
      return {
        select(columns) {
          recorded.columns.push(columns);
          const ordered = {
            order(column: string, options: { ascending: boolean }) {
              recorded.orders.push([column, options.ascending]);
              return ordered;
            },
            range(from: number, to: number) {
              recorded.ranges.push([from, to]);
              return Promise.resolve({
                data: result.data ? result.data.slice(from, to + 1) : null,
                error: result.error ?? null,
              });
            },
          };
          return ordered;
        },
      };
    },
  };
  return { client, recorded };
}

function entry(over: Partial<BankEntry> & { prompt_norm: string }): BankEntry {
  return {
    prompt: over.prompt ?? over.prompt_norm,
    prompt_norm: over.prompt_norm,
    answer_norm: over.answer_norm ?? null,
  };
}

describe("fetchBankEntries (every category)", () => {
  it("reads the whole bank, not just the categories in play", async () => {
    const { client, recorded } = fakeClient({ data: [] });
    await fetchBankEntries(client, { log: () => {} });

    expect(recorded.table).toBe("question_bank");
    expect(recorded.columns[0]).toContain("categories");
  });

  it("selects answer_norm alongside the prompt so U4 needs no second round trip", async () => {
    const { client, recorded } = fakeClient({ data: [] });
    await fetchBankEntries(client, { log: () => {} });

    expect(recorded.columns[0]).toContain("answer_norm");
    expect(recorded.columns[0]).toContain("prompt_norm");
    expect(recorded.columns[0]).toContain("prompt");
  });

  it("orders newest first with a tie-break and pages within an explicit limit", async () => {
    const { client, recorded } = fakeClient({ data: [] });
    await fetchBankEntries(client, { log: () => {} });

    expect(recorded.orders).toEqual([["created_at", false], ["id", true]]);
    expect(recorded.ranges).toEqual([[0, BANK_PAGE_SIZE - 1]]);
    expect(BANK_QUERY_LIMIT).toBeGreaterThan(BANK_PAGE_SIZE);
  });

  it("pages past the per-request cap until a short page", async () => {
    const rows = Array.from({ length: 7 }, (_, i) => entry({ prompt_norm: `q${i}` }));
    const { client, recorded } = fakeClient({ data: rows });

    const result = await fetchBankEntries(client, { pageSize: 3, log: () => {} });

    expect(result.entries.map((e) => e.prompt_norm)).toEqual(rows.map((r) => r.prompt_norm));
    expect(recorded.ranges).toEqual([[0, 2], [3, 5], [6, 8]]);
  });

  it("returns exactly the limit and says so when the bank is larger than the bound", async () => {
    const oversized = Array.from({ length: 8 }, (_, i) => entry({ prompt_norm: `q${i}` }));
    const { client, recorded } = fakeClient({ data: oversized });
    const log = vi.fn();

    const result = await fetchBankEntries(client, { limit: 5, pageSize: 3, log });

    expect(result.entries).toHaveLength(5);
    expect(recorded.ranges).toEqual([[0, 2], [3, 4]]);
    expect(result.failed).toBe(false);
    // A bound that binds must be visible.
    expect(log).toHaveBeenCalledWith(expect.stringContaining("hit the 5-row limit"));
  });

  it("degrades to an empty exclusion set on a read error and logs it distinguishably", async () => {
    const { client } = fakeClient({ error: { message: "connection reset" } });
    const log = vi.fn();

    const result = await fetchBankEntries(client, { log });

    expect(result.entries).toEqual([]);
    expect(result.failed).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("FAILED"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("connection reset"));
  });

  it("treats an empty bank as a success with no error path taken", async () => {
    const { client } = fakeClient({ data: [] });
    const log = vi.fn();

    const result = await fetchBankEntries(client, { log });

    expect(result.entries).toEqual([]);
    expect(result.failed).toBe(false);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("buildBankExclusions (U3, R3)", () => {
  it("indexes banked prompts by their answer so a candidate can look up its own anchor", () => {
    const { promptsByAnswer } = buildBankExclusions([
      entry({ prompt_norm: "what is the capital of france", answer_norm: "paris" }),
      entry({ prompt_norm: "which city hosts the louvre", answer_norm: "paris" }),
      entry({ prompt_norm: "who wrote hamlet", answer_norm: "shakespeare" }),
    ]);

    // R2: multiple banked questions per answer is expected, not an error.
    expect(promptsByAnswer.get("paris")).toEqual([
      "what is the capital of france",
      "which city hosts the louvre",
    ]);
    expect(promptsByAnswer.get("shakespeare")).toEqual(["who wrote hamlet"]);
  });

  it("builds the exact-match pre-filter from every banked prompt norm", () => {
    const { seen } = buildBankExclusions([
      entry({ prompt_norm: "a", answer_norm: "x" }),
      entry({ prompt_norm: "b", answer_norm: null }),
    ]);

    expect(seen.has("a")).toBe(true);
    // A row with no answer key still blocks its exact prompt.
    expect(seen.has("b")).toBe(true);
  });

  it("never anchors on a null answer key", () => {
    const { promptsByAnswer } = buildBankExclusions([
      entry({ prompt_norm: "a", answer_norm: null }),
      entry({ prompt_norm: "b", answer_norm: null }),
    ]);

    // Two unkeyable rows must not collapse onto a shared bucket.
    expect(promptsByAnswer.size).toBe(0);
  });

  it("caps the model avoid-list while leaving the anchor index complete", () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      entry({ prompt_norm: `q${i}`, answer_norm: `a${i}` }),
    );

    const { avoidPrompts, promptsByAnswer, seen } = buildBankExclusions(many, 3);

    expect(avoidPrompts).toHaveLength(3);
    // The cap is a prompt-budget limit; the real gate still sees everything.
    expect(promptsByAnswer.size).toBe(100);
    expect(seen.size).toBe(100);
  });

  it("defaults the avoid-list cap to MODEL_AVOID_PROMPT_CAP", () => {
    const many = Array.from({ length: MODEL_AVOID_PROMPT_CAP + 10 }, (_, i) =>
      entry({ prompt_norm: `q${i}` }),
    );

    expect(buildBankExclusions(many).avoidPrompts).toHaveLength(MODEL_AVOID_PROMPT_CAP);
  });

  it("returns empty lookups for an empty bank", () => {
    const { seen, promptsByAnswer, avoidPrompts } = buildBankExclusions([]);
    expect(seen.size).toBe(0);
    expect(promptsByAnswer.size).toBe(0);
    expect(avoidPrompts).toEqual([]);
  });
});

describe("fact labels in the bank read (migration 0028)", () => {
  it("reads fact_key, and falls back to the older columns before the migration", async () => {
    const calls: string[] = [];
    const client = {
      from: () => ({
        select: (columns: string) => {
          calls.push(columns);
          const ordered = {
            order: () => ordered,
            range: async () => columns.includes("fact_key")
              ? { data: null, error: { message: "column question_bank.fact_key does not exist" } }
              : { data: [{ prompt: "P", prompt_norm: "p", answer_norm: "a" }], error: null },
          };
          return ordered;
        },
      }),
    } as unknown as BankQueryClient;
    const result = await fetchBankEntries(client, { log: () => {} });
    expect(calls).toEqual(["prompt, prompt_norm, answer_norm, categories, fact_key", "prompt, prompt_norm, answer_norm, categories"]);
    expect(result).toEqual({ entries: [{ prompt: "P", prompt_norm: "p", answer_norm: "a" }], failed: false });
  });
});

describe("avoid-lists across every category", () => {
  it("put the categories in play first, then fill from other categories", () => {
    const ex = buildBankExclusions([
      { prompt: "Other?", prompt_norm: "other", answer_norm: "o", categories: ["Music"], fact_key: "Other fact" },
      { prompt: "Mine?", prompt_norm: "mine", answer_norm: "m", categories: ["Geography"], fact_key: "Mine fact" },
    ], 40, [], 150, { categories: ["geography"] });
    expect(ex.avoidPrompts).toEqual(["Mine?", "Other?"]);
    expect(ex.avoidFacts).toEqual(["Mine fact", "Other fact"]);
    // The gates see everything regardless.
    expect(ex.seen.has("other")).toBe(true);
    expect(ex.promptsByAnswer.get("o")).toEqual(["other"]);
  });
});
