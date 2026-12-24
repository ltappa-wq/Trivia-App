import "server-only";
// U3. Server-side generation + persistence helper. Deliberately NOT a
// client-callable server action ("use server") — an anonymous generation
// endpoint would be a cost-DoS on the paid xAI budget. Generation is invoked
// only from createGame (U4), which carries the per-IP rate limit and
// question-count ceiling abuse guard (KTD10).

import { after } from "next/server";
import { getServiceClient } from "@/lib/supabase/server";
import { backfillFactLabels, type BackfillClient } from "@/lib/generation/factBackfill";
import { fixtureGenerationEnabled, fixtureQuestions, fixtureSafetyFetch } from "@/lib/generation/fixture";
import { DEFAULT_BASE_URL, DEFAULT_MODEL, generateQuestions, type XaiConfig } from "@/lib/generation/xai";
import { drawPoolQuestions, releasePoolQuestions, shuffled, type PoolClient } from "@/lib/generation/pool";
import { mixedModeAt } from "@/lib/generation/mix";
import { normalizePrompt } from "@/lib/generation/dedup";
import { normalizedAnswerKey } from "@/lib/generation/answerKey";
import { buildBankExclusions, type BankExclusions, fetchBankEntries, fetchFlaggedEntries, fetchReportedQuestions, type BankQueryClient, type FlaggedQueryClient, type ReportedQueryClient } from "@/lib/generation/bankQuery";
import type { GeneratedQuestion, GenerationParams } from "@/lib/generation/schema";
import type { QuestionMode } from "@/lib/db/types";

/**
 * Generate a calibrated question set and persist it to `questions` for a game.
 * Throws on generation or persistence failure so createGame can surface the
 * error state and leave no half-initialized game (U4).
 *
 * De-dup (R7): the durable question_bank is consulted before generation so
 * previously-asked prompts are excluded, and every new question is appended to
 * the bank afterward so future games skip it too.
 */
export async function generateAndPersistQuestions(
  gameId: string,
  params: GenerationParams,
  onProgress?: (completed: number) => Promise<void>,
  replacement?: { existing: GeneratedQuestion[]; fixtureOffset: number; persist: (question: GeneratedQuestion) => Promise<void> },
  budgetMs?: number,
): Promise<number> {
  const deadline = params.familyFriendly ? Date.now() + (budgetMs ?? 240_000) : undefined;
  const fixture = fixtureGenerationEnabled();
  if (fixture) console.warn("[E2E FIXTURE MODE ACTIVE] Serving canned questions; xAI and question bank are bypassed.");
  const apiKey = process.env.XAI_API_KEY;
  if (!fixture && !apiKey) throw new Error("Missing XAI_API_KEY");

  const supabase = getServiceClient();

  // Exclusion set from the durable bank: every category, newest first, paged
  // and explicitly bounded, so a question first asked under another category
  // still counts as a repeat. Best-effort — a bank read failure logs and
  // generates without exclusions rather than blocking a game the host is
  // waiting on.
  const [{ entries }, flaggedBank, reported] = fixture ? [{ entries: [] }, [], []] : await Promise.all([
    fetchBankEntries(supabase as unknown as BankQueryClient),
    // Questions players reported as "seen before", whatever their category:
    // the marked bank rows, and the reported questions themselves, so a report
    // that never reached a bank row still counts.
    fetchFlaggedEntries(supabase as unknown as FlaggedQueryClient),
    fetchReportedQuestions(supabase as unknown as ReportedQueryClient),
  ]);
  const exclusions = buildBankExclusions(entries, undefined, [...flaggedBank, ...reported], undefined,
    { categories: params.categories });

  let safetyRejections = 0;
  const aiConfig: XaiConfig = {
    apiKey: fixture ? "fixture" : apiKey!,
    ...(fixture ? { fetchImpl: fixtureSafetyFetch(params, replacement?.fixtureOffset) } : {}),
    onSafetyRejections: (count) => { safetyRejections += count; },
    onProgress,
    budgetMs: deadline === undefined ? budgetMs : deadline - Date.now(),
    baseUrl: process.env.XAI_BASE_URL,
    model: process.env.XAI_MODEL,
    // Extra AI passes that cut repeats: on by default, off in fixture mode
    // (canned questions) or when the owner turns them off to save cost.
    planSubtopics: !fixture && !replacement && process.env.QUESTION_SUBTOPIC_PLANNING !== "off",
    aiDuplicateCheck: !fixture && process.env.QUESTION_AI_DUPLICATE_CHECK !== "off",
  };

  // Hand-checked pool first (migration 0030). Not for a single replacement, and
  // not for family-friendly games, whose questions must pass the AI safety check.
  const usePool = !fixture && !replacement && !params.familyFriendly && process.env.QUESTION_POOL !== "off";
  const plan: QuestionMode[] = Array.from({ length: params.count }, (_, i) => params.mode === "mixed" ? mixedModeAt(i) : params.mode as QuestionMode);
  const draw = usePool
    ? await drawPoolQuestions(supabase as unknown as PoolClient, params.categories, params.difficulty, countModes(plan))
    : { byMode: new Map<QuestionMode, GeneratedQuestion[]>(), ids: [] as string[] };

  let questions: GeneratedQuestion[];
  try {
    if (draw.ids.length > 0) {
      questions = await withPoolQuestions(plan, draw.byMode, params, aiConfig, exclusions);
    } else {
      questions = fixture && !params.familyFriendly ? fixtureQuestions(params, replacement?.fixtureOffset) : await generateQuestions(
        params, aiConfig, exclusions, replacement?.existing);
    }

    if (fixture) await onProgress?.(questions.length);

    const rows = questions.map((q, index) => ({
      game_id: gameId,
      index,
      prompt: q.prompt,
      mode: q.mode,
      options: q.options ?? null,
      correct_option: q.correct_option ?? null,
      accepted_variants: q.accepted_variants ?? null,
      difficulty: q.difficulty,
      explanation: q.explanation ?? null,
    }));

    if (replacement) {
      await replacement.persist(questions[0]!);
    } else {
      const { error } = await supabase.from("questions").insert(rows);
      if (error) throw new Error(`Failed to persist questions: ${error.message}`);
    }
  } catch (err) {
    // The game didn't get its questions: put drawn pool questions back.
    await releasePoolQuestions(supabase as unknown as PoolClient, draw.ids);
    throw err;
  }

  if (params.familyFriendly) {
    const { data: game, error: readError } = await supabase.from("games").select("family_replaced_count").eq("id", gameId).single();
    if (readError) throw new Error("Could not save family-friendly summary. Please retry.");
    const { error } = await supabase.from("games").update({ family_replaced_count:
      (replacement ? game?.family_replaced_count ?? 0 : 0) + safetyRejections }).eq("id", gameId);
    if (error) throw new Error("Could not save family-friendly summary. Please retry.");
  }
  if (fixture) return questions.length;

  // Append to the durable bank (R7.1). Conflicts on prompt_norm are ignored so a
  // rare race can't fail the game; the game's own questions are already saved.
  const bankRows = questions.map((q) => ({
    prompt: q.prompt,
    prompt_norm: normalizePrompt(q.prompt),
    // The answer anchor future generations match against (U2). Application code
    // is the authority for this column — migration 0011 only backfilled rows
    // banked before it existed.
    answer_norm: normalizedAnswerKey(q),
    mode: q.mode,
    options: q.options ?? null,
    correct_option: q.correct_option ?? null,
    accepted_variants: q.accepted_variants ?? null,
    difficulty: q.difficulty,
    explanation: q.explanation ?? null,
    categories: params.categories,
    // The fact each question tests, for meaning-level dedup in future games.
    fact_key: q.fact ?? null,
  }));
  let { error: bankError } = await supabase
    .from("question_bank")
    .upsert(bankRows, { onConflict: "prompt_norm", ignoreDuplicates: true });
  // Before migration 0028 the fact column doesn't exist; bank the rest anyway.
  if (bankError && /fact_key/.test(bankError.message)) {
    ({ error: bankError } = await supabase
      .from("question_bank")
      .upsert(bankRows.map(({ fact_key: _fact, ...row }) => row), { onConflict: "prompt_norm", ignoreDuplicates: true }));
  }
  if (bankError) {
    // Non-fatal: the game is fully playable without the bank write. Log so a
    // persistent failure is detectable rather than silently degrading dedup.
    console.error(`[generate] question_bank upsert failed: ${bankError.message}`);
  }

  // Older banked questions have no fact label, so the fact check can't see
  // them. Label a few after each new game, once the host's wait is over.
  if (!replacement && process.env.QUESTION_FACT_BACKFILL !== "off") scheduleFactBackfill(params.categories, apiKey!);

  return questions.length;
}

function countModes(plan: readonly QuestionMode[]): Map<QuestionMode, number> {
  const need = new Map<QuestionMode, number>();
  for (const mode of plan) need.set(mode, (need.get(mode) ?? 0) + 1);
  return need;
}

/**
 * Fill the game's plan with drawn pool questions, have the AI write the rest of
 * each mode (checked against the pool questions too), and shuffle within each
 * mode so pool questions don't always come first.
 */
async function withPoolQuestions(
  plan: readonly QuestionMode[],
  pool: ReadonlyMap<QuestionMode, GeneratedQuestion[]>,
  params: GenerationParams,
  config: XaiConfig,
  exclusions: BankExclusions,
): Promise<GeneratedQuestion[]> {
  const need = countModes(plan);
  const fromPool = [...pool.values()].reduce((n, list) => n + list.length, 0);
  await config.onProgress?.(fromPool);
  const deadline = Date.now() + (config.budgetMs ?? 240_000);
  const accepted: GeneratedQuestion[] = [...pool.values()].flat();
  const byMode = new Map<QuestionMode, GeneratedQuestion[]>();
  let written = 0;
  let planned = false;
  for (const [mode, count] of need) {
    const drawn = pool.get(mode) ?? [];
    const missing = count - drawn.length;
    let fresh: GeneratedQuestion[] = [];
    if (missing > 0) {
      const before = written;
      fresh = await generateQuestions({ ...params, mode, count: missing }, {
        ...config,
        budgetMs: deadline - Date.now(),
        // Plan subtopics once, for the first mode the AI writes.
        planSubtopics: config.planSubtopics && !planned,
        onProgress: (n) => config.onProgress?.(fromPool + before + n),
      }, exclusions, [...accepted]);
      planned = true;
      written += fresh.length;
      accepted.push(...fresh);
    }
    byMode.set(mode, shuffled([...drawn, ...fresh]));
  }
  return plan.map((mode) => byMode.get(mode)!.shift()!);
}

/** Runs after the response is sent. Outside a request (tests, scripts) it is skipped. */
function scheduleFactBackfill(categories: readonly string[], apiKey: string): void {
  try {
    after(async () => {
      try {
        await backfillFactLabels(getServiceClient() as unknown as BackfillClient, categories, {
          apiKey,
          baseUrl: process.env.XAI_BASE_URL ?? DEFAULT_BASE_URL,
          model: process.env.XAI_MODEL ?? DEFAULT_MODEL,
          fetchImpl: fetch,
          timeoutMs: 30_000,
        });
      } catch (err) {
        console.error(`[facts] backfill failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  } catch {
    // No request scope to run after: nothing to schedule.
  }
}
