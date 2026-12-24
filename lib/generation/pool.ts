// The hand-checked question pool (migration 0030).
//
// The owner approves banked questions on the private review page. A new game
// draws unused approved questions first, matching its categories, answer mode
// and difficulty, and the AI only writes the rest. Each approved question is
// used at most once, so a pool question can never repeat.
//
// No "server-only" import: the client is injected for tests.

import type { Difficulty, QuestionMode } from "@/lib/db/types";
import type { GeneratedQuestion } from "./schema";

/** A row as claim_pool_questions returns it. */
export interface PoolRow {
  id: string;
  prompt: string;
  mode: string;
  options: string[] | null;
  correct_option: number | null;
  accepted_variants: string[] | null;
  difficulty: string;
  explanation: string | null;
  fact_key: string | null;
}

/** The slice of the Supabase client this module uses. Injectable for tests. */
export interface PoolClient {
  rpc(name: "claim_pool_questions", args: { p_categories: string[]; p_mode: string; p_difficulty: string; p_count: number }):
    PromiseLike<{ data: PoolRow[] | null; error: { message: string } | null }>;
  from(table: "question_bank"): {
    update(values: { pool_used_at: null }): {
      in(column: "id", values: string[]): PromiseLike<{ error: { message: string } | null }>;
    };
  };
}

export interface PoolDraw {
  /** Drawn questions per answer mode. */
  byMode: Map<QuestionMode, GeneratedQuestion[]>;
  /** Bank ids drawn, so a failed game can put them back. */
  ids: string[];
}

function toQuestion(row: PoolRow, difficulty: Difficulty): GeneratedQuestion | null {
  const base = { prompt: row.prompt, difficulty, explanation: row.explanation ?? null, fact: row.fact_key ?? null };
  if (row.mode === "type_answer") {
    return row.accepted_variants?.length ? { ...base, mode: "type_answer", accepted_variants: row.accepted_variants } : null;
  }
  if (row.mode === "multiple_choice" || row.mode === "true_false") {
    const options = row.mode === "true_false" ? ["True", "False"] : row.options;
    const index = row.correct_option;
    if (!options?.length || typeof index !== "number" || index < 0 || index >= options.length) return null;
    return { ...base, mode: row.mode, options, correct_option: index };
  }
  return null;
}

/**
 * Draw up to `need` approved questions for each mode. Best effort: an error
 * (including a database without migration 0030) draws nothing for that mode,
 * and the AI writes those questions instead.
 */
export async function drawPoolQuestions(
  client: PoolClient,
  categories: readonly string[],
  difficulty: Difficulty,
  need: ReadonlyMap<QuestionMode, number>,
  log: (message: string) => void = (m) => console.error(m),
): Promise<PoolDraw> {
  const byMode = new Map<QuestionMode, GeneratedQuestion[]>();
  const ids: string[] = [];
  if (categories.length === 0) return { byMode, ids };
  for (const [mode, count] of need) {
    if (count <= 0) continue;
    let data: PoolRow[] | null = null;
    try {
      const result = await client.rpc("claim_pool_questions", {
        p_categories: [...categories], p_mode: mode, p_difficulty: difficulty, p_count: count,
      });
      if (result.error) throw new Error(result.error.message);
      data = result.data;
    } catch (err) {
      log(`[pool] draw skipped: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const drawn: GeneratedQuestion[] = [];
    for (const row of data ?? []) {
      ids.push(row.id);
      const question = toQuestion(row, difficulty);
      if (question && drawn.length < count) drawn.push(question);
    }
    if (drawn.length) byMode.set(mode, drawn);
  }
  return { byMode, ids };
}

/** Put drawn questions back when the game they were drawn for failed to start. */
export async function releasePoolQuestions(client: PoolClient, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const { error } = await client.from("question_bank").update({ pool_used_at: null }).in("id", [...ids]);
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error(`[pool] release failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Fisher–Yates, injectable random for tests. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
