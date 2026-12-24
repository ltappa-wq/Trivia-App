import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const sql = readFileSync(new URL("../../../supabase/migrations/0029_repeat_report_bank.sql", import.meta.url), "utf8");
it("adds service-only repeat functions that mark the bank by normalized prompt, leaving 0028 alone", () => {
  expect(sql).toContain("on conflict (prompt_norm) do update");
  expect(sql).toContain("(g.reviewing = true or g.status = 'ended')");
  expect(sql).toContain("grant execute on function public.report_question_repeat(text) to service_role;");
  expect(sql).toContain("revoke execute on function public.report_question_repeat(text) from public, anon, authenticated;");
  expect(sql).toContain("grant execute on function public.mark_bank_repeat(uuid, text, text) to service_role;");
  expect(sql).toContain("revoke execute on function public.mark_bank_repeat(uuid, text, text) from public, anon, authenticated;");
  expect(sql).not.toMatch(/^\s*(create or replace function|drop |alter table)/im);
});
