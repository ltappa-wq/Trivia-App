import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const sql = readFileSync(new URL("../../../supabase/migrations/0031_pool_new_questions.sql", import.meta.url), "utf8");
it("marks pool-written questions and draws only those, keeping the draw service-only", () => {
  expect(sql).toContain("add column if not exists pool_candidate boolean not null default false");
  expect(sql).toContain("where b.pool_candidate\n       and b.pool_status = 'approved'");
  expect(sql).toContain("for update skip locked");
  expect(sql).toContain("revoke execute on function public.claim_pool_questions(text[], text, text, integer) from public, anon, authenticated;");
  expect(sql).toContain("grant execute on function public.claim_pool_questions(text[], text, text, integer) to service_role;");
});
