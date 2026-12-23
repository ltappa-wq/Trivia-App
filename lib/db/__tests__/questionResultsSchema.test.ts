import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const sql = readFileSync(new URL("../../../supabase/migrations/0026_question_results.sql", import.meta.url), "utf8");
it("adds one phase-gated, read-only results RPC and changes nothing else", () => {
  expect(sql).toContain("create function public.question_results(p_token text)");
  expect(sql).toContain("security definer");
  expect(sql).toContain("(g.reviewing = true or g.status = 'ended')");
  // Spectators never count toward right/wrong totals.
  expect(sql).toContain("p.is_spectator = false");
  expect(sql).toContain("revoke execute on function public.question_results(text) from public, anon, authenticated;");
  expect(sql).toContain("grant execute on function public.question_results(text) to anon, authenticated;");
  expect(sql).not.toMatch(/alter table|create or replace function|drop /i);
});
