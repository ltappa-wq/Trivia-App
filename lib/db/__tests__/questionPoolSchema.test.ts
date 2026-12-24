import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const sql = readFileSync(new URL("../../../supabase/migrations/0030_question_pool.sql", import.meta.url), "utf8");
it("adds the pool columns and a service-only draw that marks questions used in the same statement", () => {
  expect(sql).toContain("check (pool_status in ('approved', 'rejected'))");
  expect(sql).toContain("add column if not exists pool_used_at timestamptz");
  expect(sql).toContain("and b.pool_used_at is null");
  expect(sql).toContain("and b.repeat_reports = 0");
  expect(sql).toContain("for update skip locked");
  expect(sql).toContain("set pool_used_at = now()");
  expect(sql).toContain("revoke execute on function public.claim_pool_questions(text[], text, text, integer) from public, anon, authenticated;");
  expect(sql).toContain("grant execute on function public.claim_pool_questions(text[], text, text, integer) to service_role;");
  expect(sql).not.toMatch(/^\s*(create or replace function|drop )/im);
});
