import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const sql = readFileSync(new URL("../../../supabase/migrations/0028_question_dedup.sql", import.meta.url), "utf8");
it("adds fact labels and repeat reports without touching existing functions", () => {
  expect(sql).toContain("alter table public.question_bank add column if not exists fact_key text;");
  expect(sql).toContain("repeat_reports integer not null default 0");
  expect(sql).toContain("primary key (question_id, player_id)");
  expect(sql).toContain("alter table public.repeat_reports enable row level security;");
  expect(sql).toContain("(g.reviewing = true or g.status = 'ended')");
  expect(sql).toContain("grant execute on function public.report_repeat(text) to service_role;");
  expect(sql).toContain("revoke execute on function public.report_repeat(text) from public, anon, authenticated;");
  expect(sql).not.toMatch(/^\s*(create or replace function|drop )/im);
});
