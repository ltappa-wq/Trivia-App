"use server";
// The private review page for the hand-checked question pool (migration 0030).
// Every call carries the owner's review password, set as QUESTION_POOL_PASSWORD
// on the server; with no password set, the page is off. Calls are rate limited
// per IP, so the password can't be guessed by brute force.

import { createHash, timingSafeEqual } from "node:crypto";
import { getServiceClient } from "@/lib/supabase/server";
import { checkSharedRateLimit } from "@/lib/rateLimit";
import { callerIp } from "@/lib/serverRequest";
import { DIFFICULTIES, isValidCategory, normalizeCategory } from "@/lib/gameConfig";
import { GenerationError, generateQuestions, generationFailureMessage } from "@/lib/generation/xai";
import { normalizePrompt } from "@/lib/generation/dedup";
import { normalizedAnswerKey } from "@/lib/generation/answerKey";
import {
  buildBankExclusions, fetchBankEntries, fetchFlaggedEntries, fetchReportedQuestions,
  type BankQueryClient, type FlaggedQueryClient, type ReportedQueryClient,
} from "@/lib/generation/bankQuery";
import type { Difficulty, QuestionMode } from "@/lib/db/types";

const POOL_RATE_LIMIT = 120;
const POOL_RATE_WINDOW_MS = 60_000;
export type PoolView = "unreviewed" | "approved" | "rejected";
const PAGE_SIZE = 25;
// Writing questions costs an AI call, so it has its own, tighter limit.
const WRITE_RATE_LIMIT = 20;
const WRITE_RATE_WINDOW_MS = 60 * 60_000;
const WRITE_MAX = 25;
const WRITE_MODES: readonly QuestionMode[] = ["multiple_choice", "type_answer", "true_false"];

export interface PoolItem {
  id: string;
  prompt: string;
  mode: string;
  options: string[] | null;
  correct_option: number | null;
  accepted_variants: string[] | null;
  difficulty: string;
  explanation: string | null;
  categories: string[];
  pool_status: "approved" | "rejected" | null;
  pool_used_at: string | null;
  repeat_reports: number;
}

export interface PoolPage {
  items: PoolItem[];
  counts: { unreviewed: number; approved: number; available: number; rejected: number };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

async function authorize(password: string): Promise<ReturnType<typeof getServiceClient>> {
  const expected = process.env.QUESTION_POOL_PASSWORD;
  if (!expected) throw new Error("The question pool review page is off. Set QUESTION_POOL_PASSWORD to turn it on.");
  const supabase = getServiceClient();
  if (!(await checkSharedRateLimit(supabase, `pool:${await callerIp()}`, POOL_RATE_LIMIT, POOL_RATE_WINDOW_MS))) {
    throw new Error("Too many requests. Please wait a minute.");
  }
  if (typeof password !== "string" || !timingSafeEqual(digest(password), digest(expected))) {
    throw new Error("Wrong password");
  }
  return supabase;
}

const COLUMNS = "id, prompt, mode, options, correct_option, accepted_variants, difficulty, explanation, categories, pool_status, pool_used_at, repeat_reports";

export async function listPool(password: string, view: PoolView, offset = 0): Promise<PoolPage> {
  const supabase = await authorize(password);
  let query = supabase.from("question_bank").select(COLUMNS);
  // Only questions written for the pool are reviewed: anything a game already
  // asked would be a repeat for the people who played it.
  if (view === "unreviewed") query = query.eq("pool_candidate", true).is("pool_status", null).eq("repeat_reports", 0);
  else query = query.eq("pool_status", view);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range(Math.max(0, Math.floor(offset)), Math.max(0, Math.floor(offset)) + PAGE_SIZE - 1);
  if (error) throw new Error(/pool_status|pool_candidate/.test(error.message)
    ? "Apply database updates 0030 and 0031 to use the question pool."
    : "Could not load questions");

  const head = () => supabase.from("question_bank").select("id", { count: "exact", head: true });
  const count = async (build: (q: ReturnType<typeof head>) => ReturnType<typeof head>) => {
    const { count: n } = await build(head());
    return n ?? 0;
  };
  const [unreviewed, approved, available, rejected] = await Promise.all([
    count((q) => q.eq("pool_candidate", true).is("pool_status", null).eq("repeat_reports", 0)),
    count((q) => q.eq("pool_candidate", true).eq("pool_status", "approved")),
    count((q) => q.eq("pool_candidate", true).eq("pool_status", "approved").is("pool_used_at", null).eq("repeat_reports", 0)),
    count((q) => q.eq("pool_status", "rejected")),
  ]);
  return { items: (data ?? []) as PoolItem[], counts: { unreviewed, approved, available, rejected } };
}

/** Approve, reject, or (with null) send a question back to the review list. */
export async function setPoolStatus(password: string, id: string, status: "approved" | "rejected" | null): Promise<void> {
  const supabase = await authorize(password);
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Unknown question");
  if (status !== null && status !== "approved" && status !== "rejected") throw new Error("Unknown choice");
  const { error } = await supabase.from("question_bank")
    .update({ pool_status: status, pool_reviewed_at: status === null ? null : new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error("Could not save that choice");
}

export interface WriteRequest {
  category: string;
  difficulty: Difficulty;
  mode: QuestionMode;
  count: number;
}

/**
 * Have the AI write new questions for the pool, checked against every
 * question the app has ever stored, so none of them has been asked before.
 * They wait in the review list; nothing reaches a game until approved.
 */
export async function writePoolQuestions(password: string, request: WriteRequest): Promise<{ written: number }> {
  const supabase = await authorize(password);
  const category = normalizeCategory(String(request?.category ?? ""));
  if (!isValidCategory(category)) throw new Error("Enter a category of letters and numbers, up to 40 characters");
  if (!DIFFICULTIES.includes(request.difficulty)) throw new Error("Choose a difficulty");
  if (!WRITE_MODES.includes(request.mode)) throw new Error("Choose an answer type");
  const count = Math.floor(Number(request.count));
  if (!Number.isFinite(count) || count < 1 || count > WRITE_MAX) throw new Error(`Ask for 1 to ${WRITE_MAX} questions`);
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) throw new Error("The question writer isn't set up on the server");
  if (!(await checkSharedRateLimit(supabase, `pool-write:${await callerIp()}`, WRITE_RATE_LIMIT, WRITE_RATE_WINDOW_MS))) {
    throw new Error("That's the limit for this hour. Please try again later.");
  }

  const [{ entries }, flagged, reported] = await Promise.all([
    fetchBankEntries(supabase as unknown as BankQueryClient),
    fetchFlaggedEntries(supabase as unknown as FlaggedQueryClient),
    fetchReportedQuestions(supabase as unknown as ReportedQueryClient),
  ]);
  const exclusions = buildBankExclusions(entries, undefined, [...flagged, ...reported], undefined, { categories: [category] });
  const params = { categories: [category], count, mode: request.mode, difficulty: request.difficulty };
  let questions;
  try {
    questions = await generateQuestions(params, {
    apiKey,
    baseUrl: process.env.XAI_BASE_URL,
    model: process.env.XAI_MODEL,
    planSubtopics: process.env.QUESTION_SUBTOPIC_PLANNING !== "off",
    aiDuplicateCheck: process.env.QUESTION_AI_DUPLICATE_CHECK !== "off",
    }, exclusions);
  } catch (err) {
    throw new Error(err instanceof GenerationError ? generationFailureMessage(err) : "The question writer failed. Please try again.");
  }

  const rows = questions.map((q) => ({
    prompt: q.prompt,
    prompt_norm: normalizePrompt(q.prompt),
    answer_norm: normalizedAnswerKey(q),
    mode: q.mode,
    options: q.options ?? null,
    correct_option: q.correct_option ?? null,
    accepted_variants: q.accepted_variants ?? null,
    difficulty: q.difficulty,
    explanation: q.explanation ?? null,
    categories: [category],
    fact_key: q.fact ?? null,
    pool_candidate: true,
  }));
  const { data, error } = await supabase.from("question_bank")
    .upsert(rows, { onConflict: "prompt_norm", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(/pool_candidate/.test(error.message)
    ? "Apply database update 0031 to write new pool questions."
    : "Could not save the new questions");
  return { written: (data ?? []).length };
}
