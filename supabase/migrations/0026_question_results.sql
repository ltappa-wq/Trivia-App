-- 0026: per-question results for the review screen.
-- Additive only: one new read-only RPC, no table, column or existing-function
-- changes. Any participant token (host, player, spectator, display) may read the
-- current question's results, but only once answering is closed (reviewing or
-- ended), matching reveal_answer/answer_distribution, so it can never leak who
-- has answered correctly while a question is still open.
--
-- Returns names of active (non-spectator) players who answered correctly, plus
-- counts of correct, wrong and unanswered players. Wrong answerers are counted,
-- never named.

create function public.question_results(p_token text)
returns jsonb
language plpgsql
security definer
-- `extensions` on the path so the nested resolve_token digest() resolves.
set search_path = public, extensions
as $$
declare
  v_game_id uuid;
begin
  select game_id into v_game_id from public.resolve_token(p_token);
  if v_game_id is null then return null; end if;

  return (
    select jsonb_build_object(
      'index', q.index,
      'voided', q.voided,
      'player_count', count(p.id),
      'correct_count', count(p.id) filter (where a.is_correct),
      'wrong_count', count(p.id) filter (where a.player_id is not null and not a.is_correct),
      'unanswered_count', count(p.id) filter (where a.player_id is null),
      'correct_players', coalesce(
        jsonb_agg(p.username order by a.submitted_at, p.username) filter (where a.is_correct),
        '[]'::jsonb)
    )
    from public.games g
    join public.questions q on q.game_id = g.id and q.index = g.current_index
    left join public.players p on p.game_id = g.id and p.is_spectator = false
    left join public.answers a on a.question_id = q.id and a.player_id = p.id
    where g.id = v_game_id
      and g.current_index >= 0
      and (g.reviewing = true or g.status = 'ended')
    group by q.id
  );
end;
$$;

revoke execute on function public.question_results(text) from public, anon, authenticated;
grant execute on function public.question_results(text) to anon, authenticated;
