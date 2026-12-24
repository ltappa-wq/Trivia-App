-- 0027: let the host drop a player who isn't taking part, from the review screen.
-- Additive only: one new service-role RPC; no table, column or existing-function
-- changes. Deleting the player cascades their answers, challenges and category
-- suggestions (existing ON DELETE CASCADE foreign keys), so their seat token stops
-- resolving and their device falls back to the "no longer in this game" screen.
--
-- Atomic with the other room writes: it takes the same games row lock as
-- close_question / create_challenge_and_pause / resolve_challenge, and only acts
-- while the room is reviewing and not paused, so it can never race a challenge
-- into a paused room with no challenge left to rule on.

create function public.remove_player(p_token text, p_code text, p_player_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_game_id uuid;
  v_role text;
  v_game public.games%rowtype;
begin
  select game_id, role into v_game_id, v_role from public.resolve_token(p_token);
  if v_game_id is null or v_role is distinct from 'host' then
    raise exception 'Not authorized';
  end if;

  select * into v_game from public.games
   where id = v_game_id and code = upper(btrim(p_code)) for update;
  if not found then raise exception 'Not authorized'; end if;
  if v_game.status <> 'active' or not v_game.reviewing or v_game.paused then
    raise exception 'Players can be removed only on the review screen';
  end if;

  delete from public.players where id = p_player_id and game_id = v_game_id;
  return found;
end;
$$;

revoke execute on function public.remove_player(text, text, uuid) from public, anon, authenticated;
grant execute on function public.remove_player(text, text, uuid) to service_role;
