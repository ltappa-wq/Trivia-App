"use server";
// "Seen this question before" from the review screen. The caller's own game
// token is checked inside the service-role report_repeat RPC (migration 0028),
// which records one report per person per question and marks the banked
// question so future games never use it again.

import { getServiceClient } from "@/lib/supabase/server";

export async function reportRepeat(token: string): Promise<{ reported: boolean; count: number }> {
  const supabase = getServiceClient();
  const { data, error } = await supabase.rpc("report_repeat", { p_token: token });
  if (error) throw new Error(error.message);
  const result = (data ?? {}) as { reported?: boolean; count?: number };
  return { reported: result.reported === true, count: Number(result.count ?? 0) };
}
