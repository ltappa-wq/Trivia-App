import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const sql = readFileSync(new URL("../../../supabase/migrations/0027_remove_player.sql", import.meta.url), "utf8");
it("adds one host-only, service-role removal RPC and changes nothing else", () => {
  expect(sql).toContain("create function public.remove_player(p_token text, p_code text, p_player_id uuid)");
  expect(sql).toContain("delete from public.players where id = p_player_id and game_id = v_game_id;");
  expect(sql).toContain("revoke execute on function public.remove_player(text, text, uuid) from public, anon, authenticated;");
  expect(sql).toContain("grant execute on function public.remove_player(text, text, uuid) to service_role;");
  expect(sql).not.toMatch(/^\s*(alter table|create or replace function|drop )/im);
});
