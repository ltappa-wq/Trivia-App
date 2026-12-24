// U3 / R3 / KTD5. Scoped, bounded reads of the durable question bank.
//
// The read this replaces was `select("prompt_norm, prompt")` with no filter, no
// order and no limit. That does not mean "everything": PostgREST applies its own
// max-rows ceiling, so once the bank outgrows it the exclusion set silently
// becomes an arbitrary subset — and the code cannot tell "the bank has 800 rows"
// from "I was handed the first 1,000 of 40,000". Dedup then gets *weaker* the
// more the product is used, which is the worst possible failure curve.
//
// So: filter to the categories actually in play, order deterministically, and
// carry an explicit limit we chose rather than one the transport picked for us.
//
import type { QuestionMode } from "@/lib/db/types";
import { answerAliases } from "./answerAliases";
import { answerKey, normalizedAnswerKey } from "./answerKey";
import { normalizePrompt } from "./dedup";

// No "server-only" import here on purpose — the client is injected, which keeps
// the whole module unit-testable without a live Supabase project.

/**
 * Row ceiling for the whole bank read. Every category is read (a repeat is a
 * repeat whatever category it was first asked under), so this is sized for the
 * whole bank: at ~20 questions per game it is hundreds of games deep. If it ever
 * binds, the log line below says so explicitly rather than degrading in silence.
 */
export const BANK_QUERY_LIMIT = 10_000;

/**
 * Rows per request. Supabase caps a single response (1,000 rows by default),
 * so the read pages explicitly instead of trusting one request to return
 * everything asked for.
 */
export const BANK_PAGE_SIZE = 1000;

/**
 * How many banked prompts are handed to the model as an avoid-list. The cap is
 * a prompt-budget constraint, not a correctness one: the real dedup gates see
 * every fetched row. Questions from the categories in play go first.
 */
export const MODEL_AVOID_PROMPT_CAP = 40;

/**
 * How many already-used *facts* are handed to the model as an avoid-list. Facts
 * are one short line each, so far more fit in the same prompt budget than full
 * questions; reported repeats go first so they are never the ones cut.
 */
export const MODEL_AVOID_FACT_CAP = 150;

/** Ceiling on the global read of questions players reported as repeats. */
export const FLAGGED_QUERY_LIMIT = 500;

/** The bank columns duplicate detection needs. */
export interface BankEntry {
  prompt: string;
  prompt_norm: string;
  answer_norm: string | null;
  /** The fact the question tests (migration 0028); null on older rows. */
  fact_key?: string | null;
  /** Categories the question was banked under; used only to order the avoid-lists. */
  categories?: readonly string[] | null;
  /**
   * The correct answer as written, for reported repeats read straight from a
   * game, so alias forms ("Paris, France" -> "paris") can be blocked too.
   */
  answer_text?: string | null;
}

export interface BankExclusions {
  /** Normalized prompts already banked — the cheap exact-match pre-filter. */
  seen: ReadonlySet<string>;
  /**
   * Normalized answer → the normalized prompts banked under it. The anchor
   * index for U4: a candidate looks up its own answer here and compares against
   * only these prompts, which is nearly always an empty list.
   */
  promptsByAnswer: ReadonlyMap<string, readonly string[]>;
  /** Original prompt text for the model's avoid-list, category-scoped and capped. */
  avoidPrompts: readonly string[];
  /** Every known fact statement: the fact-label duplicate gate compares against all of them. */
  facts?: readonly string[];
  /** Facts for the model's avoid-list: reported repeats first, then most recent; capped. */
  avoidFacts?: readonly string[];
  /**
   * Normalized correct answers of reported repeats (with alias forms). A
   * candidate with any of these answers is rejected outright, in any wording.
   */
  blockedAnswers?: ReadonlySet<string>;
}

/** Shape of a bank read result, distinguishing "nothing banked" from "read failed". */
export interface BankReadResult {
  entries: BankEntry[];
  /**
   * True when the read errored. Callers still proceed (a bank outage must not
   * block a game) but this keeps the degraded state nameable rather than
   * indistinguishable from an empty bank.
   */
  failed: boolean;
}

type BankPage = PromiseLike<{ data: BankEntry[] | null; error: { message: string } | null }>;
interface BankOrdered {
  order(column: string, options: { ascending: boolean }): BankOrdered;
  range(from: number, to: number): BankPage;
}

/** The slice of the Supabase query builder this module uses. Injectable for tests. */
export interface BankQueryClient {
  from(table: string): {
    select(columns: string): {
      order(column: string, options: { ascending: boolean }): BankOrdered;
    };
  };
}

/**
 * Read the banked questions, every category, most recent first.
 *
 * Every category on purpose: a question first asked under "Geography" is just
 * as much a repeat in a "World Capitals" game, and scoping the read to the
 * categories in play let exactly that kind of repeat through.
 *
 * Best-effort by design: a bank read failure logs and returns empty rather than
 * blocking a game the host is waiting on. The log distinguishes a failure from
 * an empty bank so a persistent outage that has quietly disabled dedup is
 * detectable in production instead of looking like a cold start.
 */
export async function fetchBankEntries(
  client: BankQueryClient,
  options: { limit?: number; pageSize?: number; log?: (message: string) => void } = {},
): Promise<BankReadResult> {
  const limit = options.limit ?? BANK_QUERY_LIMIT;
  const pageSize = Math.max(1, Math.min(options.pageSize ?? BANK_PAGE_SIZE, limit));
  const log = options.log ?? ((m: string) => console.error(m));

  // Deterministic order (newest first, id as tie-break) so pages never overlap
  // or skip, and if the limit ever binds it keeps the most recent questions.
  const page = (columns: string, from: number) => client
    .from("question_bank")
    .select(columns)
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range(from, Math.min(from + pageSize, limit) - 1);

  let columns = "prompt, prompt_norm, answer_norm, categories, fact_key";
  const entries: BankEntry[] = [];
  while (entries.length < limit) {
    let { data, error } = await page(columns, entries.length);
    // Before migration 0028 the fact column doesn't exist; keep the older dedup
    // working rather than losing the whole bank read.
    if (error && columns.includes("fact_key") && /fact_key/.test(error.message)) {
      columns = "prompt, prompt_norm, answer_norm, categories";
      ({ data, error } = await page(columns, entries.length));
    }
    if (error) {
      log(`[generate] question_bank read FAILED; dedup disabled for this game: ${error.message}`);
      return { entries: [], failed: true };
    }
    const rows = data ?? [];
    entries.push(...rows);
    if (rows.length < Math.min(pageSize, limit - (entries.length - rows.length))) break;
  }

  if (entries.length >= limit) {
    log(`[generate] question_bank read hit the ${limit}-row limit; exclusion set is bounded, consider raising BANK_QUERY_LIMIT`);
  }
  return { entries: entries.slice(0, limit), failed: false };
}

/**
 * Shape fetched rows into the lookups generation needs. Pure.
 *
 * The duplicate gates (exact prompt, answer anchor, fact labels) see every row,
 * whatever its category. Only the model's avoid-lists are capped, and they put
 * reported repeats first, then questions from the categories in play.
 */
export function buildBankExclusions(
  entries: readonly BankEntry[],
  avoidPromptCap: number = MODEL_AVOID_PROMPT_CAP,
  flagged: readonly BankEntry[] = [],
  avoidFactCap: number = MODEL_AVOID_FACT_CAP,
  options: { categories?: readonly string[] } = {},
): BankExclusions {
  const seen = new Set<string>();
  const promptsByAnswer = new Map<string, string[]>();
  const avoidPrompts: string[] = [];
  const facts: string[] = [];
  const avoidFacts: string[] = [];
  const factSet = new Set<string>();
  const blockedAnswers = new Set<string>();
  const addFact = (fact: string | null | undefined, toAvoid: boolean) => {
    if (!fact) return;
    if (!factSet.has(fact)) { factSet.add(fact); facts.push(fact); }
    if (toAvoid && avoidFacts.length < avoidFactCap && !avoidFacts.includes(fact)) avoidFacts.push(fact);
  };
  const anchor = (entry: BankEntry) => {
    if (!entry.answer_norm || !entry.prompt_norm) return;
    const bucket = promptsByAnswer.get(entry.answer_norm);
    if (!bucket) promptsByAnswer.set(entry.answer_norm, [entry.prompt_norm]);
    else if (!bucket.includes(entry.prompt_norm)) bucket.push(entry.prompt_norm);
  };
  const avoidPrompt = (prompt: string) => {
    if (avoidPrompts.length < avoidPromptCap && !avoidPrompts.includes(prompt)) avoidPrompts.push(prompt);
  };

  // Reported repeats apply to every game, whatever its categories, and lead
  // the avoid-lists so a cap never drops them. They anchor rewordings, and
  // their answers are blocked outright: no question may have that answer again.
  for (const entry of flagged) {
    if (entry.prompt_norm) seen.add(entry.prompt_norm);
    addFact(entry.fact_key, true);
    anchor(entry);
    if (entry.answer_norm) blockedAnswers.add(entry.answer_norm);
    if (entry.answer_text) for (const alias of answerAliases(entry.answer_text)) blockedAnswers.add(alias);
    if (entry.prompt) avoidPrompt(entry.prompt);
  }

  const inPlay = new Set((options.categories ?? []).map((c) => c.toLowerCase()));
  const isInPlay = (entry: BankEntry) =>
    inPlay.size === 0 || (entry.categories ?? []).some((c) => inPlay.has(c.toLowerCase()));

  for (const entry of entries) {
    if (entry.prompt_norm) seen.add(entry.prompt_norm);
    // Null answer_norm never anchors: a row we can't key is a row that can't
    // manufacture a false match.
    anchor(entry);
    const relevant = isInPlay(entry);
    addFact(entry.fact_key, relevant);
    if (relevant && entry.prompt) avoidPrompt(entry.prompt);
  }
  // Leftover avoid-list room goes to the most recent questions from other categories.
  for (const entry of entries) {
    if (isInPlay(entry)) continue;
    addFact(entry.fact_key, true);
    if (entry.prompt) avoidPrompt(entry.prompt);
  }

  return { seen, promptsByAnswer, avoidPrompts, facts, avoidFacts, blockedAnswers };
}

/** The slice of the query builder the flagged-repeats read uses. Injectable for tests. */
export interface FlaggedQueryClient {
  from(table: string): {
    select(columns: string): {
      gt(column: string, value: number): {
        order(column: string, options: { ascending: boolean }): {
          limit(count: number): PromiseLike<{ data: BankEntry[] | null; error: { message: string } | null }>;
        };
      };
    };
  };
}

/**
 * Questions players reported as "seen before", across all categories. Best
 * effort: before migration 0028, or on any error, this is simply empty.
 */
export async function fetchFlaggedEntries(
  client: FlaggedQueryClient,
  options: { limit?: number; log?: (message: string) => void } = {},
): Promise<BankEntry[]> {
  const log = options.log ?? ((m: string) => console.error(m));
  const { data, error } = await client
    .from("question_bank")
    .select("prompt, prompt_norm, answer_norm, fact_key")
    .gt("repeat_reports", 0)
    .order("repeat_reports", { ascending: false })
    .limit(options.limit ?? FLAGGED_QUERY_LIMIT);
  if (error) {
    log(`[generate] reported-repeats read skipped: ${error.message}`);
    return [];
  }
  return data ?? [];
}

/** The slice of the query builder the reported-questions read uses. Injectable for tests. */
export interface ReportedQueryClient {
  from(table: string): {
    select(columns: string): {
      order(column: string, options: { ascending: boolean }): {
        limit(count: number): PromiseLike<{ data: ReportedRow[] | null; error: { message: string } | null }>;
      };
    };
  };
}

interface ReportedQuestion {
  prompt: string;
  mode: QuestionMode;
  options: string[] | null;
  correct_option: number | null;
  accepted_variants: string[] | null;
}
interface ReportedRow { questions: ReportedQuestion | ReportedQuestion[] | null }

/**
 * Questions players reported, read straight from the games they were asked in.
 *
 * This does not depend on the report having marked a bank row: older reports
 * could miss their bank row when its stored wording differed slightly, and a
 * question that was never banked has no row to mark. Best effort: before
 * migration 0028, or on any error, this is simply empty.
 */
export async function fetchReportedQuestions(
  client: ReportedQueryClient,
  options: { limit?: number; log?: (message: string) => void } = {},
): Promise<BankEntry[]> {
  const log = options.log ?? ((m: string) => console.error(m));
  const { data, error } = await client
    .from("repeat_reports")
    .select("questions(prompt, mode, options, correct_option, accepted_variants)")
    .order("created_at", { ascending: false })
    .limit(options.limit ?? FLAGGED_QUERY_LIMIT);
  if (error) {
    log(`[generate] repeat_reports read skipped: ${error.message}`);
    return [];
  }
  const out: BankEntry[] = [];
  for (const row of data ?? []) {
    const question = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!question?.prompt) continue;
    out.push({
      prompt: question.prompt,
      prompt_norm: normalizePrompt(question.prompt),
      answer_norm: normalizedAnswerKey(question),
      answer_text: question.mode === "true_false" ? null : answerKey(question),
      fact_key: null,
    });
  }
  return out;
}
