"use server";
// The private review page for the hand-checked question pool (migration 0030).
// Every call carries the owner's review password, set as QUESTION_POOL_PASSWORD
// on the server; with no password set, the page is off. Calls are rate limited
// per IP, so the password can't be guessed by brute force.

import { createHash, timingSafeEqual } from "node:crypto";
import { getServiceClient } from "@/lib/supabase/server";
import { checkSharedRateLimit } from "@/lib/rateLimit";
import { callerIp } from "@/lib/serverRequest";

const POOL_RATE_LIMIT = 120;
const POOL_RATE_WINDOW_MS = 60_000;
export type PoolView = "unreviewed" | "approved" | "rejected";
const PAGE_SIZE = 25;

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
  if (view === "unreviewed") query = query.is("pool_status", null).eq("repeat_reports", 0);
  else query = query.eq("pool_status", view);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range(Math.max(0, Math.floor(offset)), Math.max(0, Math.floor(offset)) + PAGE_SIZE - 1);
  if (error) throw new Error(/pool_status/.test(error.message)
    ? "Apply database update 0030 to use the question pool."
    : "Could not load questions");

  const head = () => supabase.from("question_bank").select("id", { count: "exact", head: true });
  const count = async (build: (q: ReturnType<typeof head>) => ReturnType<typeof head>) => {
    const { count: n } = await build(head());
    return n ?? 0;
  };
  const [unreviewed, approved, available, rejected] = await Promise.all([
    count((q) => q.is("pool_status", null).eq("repeat_reports", 0)),
    count((q) => q.eq("pool_status", "approved")),
    count((q) => q.eq("pool_status", "approved").is("pool_used_at", null).eq("repeat_reports", 0)),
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
