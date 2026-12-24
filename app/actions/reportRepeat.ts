"use server";
// "Seen this question before" from the review screen. The caller's own game
// token is checked inside the service-role RPC, which records one report per
// person per question. The banked question is then marked by its normalized
// prompt (migration 0029), so future games never use it again whatever
// wording the bank stored.

import { getServiceClient } from "@/lib/supabase/server";
import { normalizePrompt } from "@/lib/generation/dedup";
import { normalizedAnswerKey } from "@/lib/generation/answerKey";
import type { QuestionMode } from "@/lib/db/types";

interface ReportResult { reported?: boolean; count?: number; question_id?: string }

/** A missing function: the database doesn't have migration 0029 yet. */
function isMissingFunction(message: string): boolean {
  return /report_question_repeat/.test(message) && /could not find|does not exist/i.test(message);
}

export async function reportRepeat(token: string): Promise<{ reported: boolean; count: number }> {
  const supabase = getServiceClient();
  let { data, error } = await supabase.rpc("report_question_repeat", { p_token: token });
  if (error && isMissingFunction(error.message)) {
    // Before 0029: the older RPC records the report and marks exact matches.
    ({ data, error } = await supabase.rpc("report_repeat", { p_token: token }));
  }
  if (error) throw new Error(error.message);
  const result = (data ?? {}) as ReportResult;
  const reported = result.reported === true;
  if (reported && result.question_id) await markBank(result.question_id);
  return { reported, count: Number(result.count ?? 0) };
}

/**
 * Best effort: the report itself is already saved, and generation also reads
 * reported questions straight from the reports, so a failure here is logged
 * rather than shown to the player.
 */
async function markBank(questionId: string): Promise<void> {
  const supabase = getServiceClient();
  try {
    const { data: question, error } = await supabase.from("questions")
      .select("prompt, mode, options, correct_option, accepted_variants")
      .eq("id", questionId).single();
    if (error || !question) throw new Error(error?.message ?? "question not found");
    const q = question as { prompt: string; mode: QuestionMode; options: string[] | null; correct_option: number | null; accepted_variants: string[] | null };
    const { error: markError } = await supabase.rpc("mark_bank_repeat", {
      p_question_id: questionId,
      p_prompt_norm: normalizePrompt(q.prompt),
      p_answer_norm: normalizedAnswerKey(q),
    });
    if (markError) throw new Error(markError.message);
  } catch (err) {
    console.error(`[reportRepeat] bank mark failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
