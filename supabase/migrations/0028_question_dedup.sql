-- 0028: stronger protection against repeated questions.
-- Additive only. Existing functions are unchanged.
--
-- 1. question_bank.fact_key: the single fact a question tests, as a short
--    sentence naming subject and answer ("Paris is the capital of France").
--    Written by generation; compared at generation time so the same fact can't
--    return in any wording, including flipped questions. Answer-key data, so it
--    stays in this server-only, RLS-default-deny table. Older rows stay null.
-- 2. question_bank.repeat_reports + repeat_reports table + report_repeat RPC:
--    a player who has seen a question before can say so on the review screen,
--    once per question. Reported questions are excluded from every future game,
--    whatever its categories.

alter table public.question_bank add column if not exists fact_key text;
alter table public.question_bank add column if not exists repeat_reports integer not null default 0;
create index if not exists question_bank_repeat_reports_idx
  on public.question_bank (repeat_reports) where repeat_reports > 0;

create table if not exists public.repeat_reports (
  question_id uuid not null references public.questions(id) on delete cascade,
  player_id   uuid not null references public.players(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (question_id, player_id)
);
alter table public.repeat_reports enable row level security;
revoke all on public.repeat_reports from anon, authenticated;

-- Service-role only; the server action resolves nothing itself and passes the
-- caller's raw token, which this function checks.
create function public.report_repeat(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_game_id uuid;
  v_role text;
  v_pid uuid;
  v_question public.questions%rowtype;
  v_new boolean;
begin
  select game_id, role, player_id into v_game_id, v_role, v_pid from public.resolve_token(p_token);
  if v_game_id is null or v_pid is null or v_role not in ('player', 'spectator') then
    raise exception 'Not authorized';
  end if;

  select q.* into v_question
    from public.games g
    join public.questions q on q.game_id = g.id and q.index = g.current_index
   where g.id = v_game_id and g.current_index >= 0
     and (g.reviewing = true or g.status = 'ended');
  if not found then
    raise exception 'You can report a repeat on the review screen';
  end if;

  insert into public.repeat_reports(question_id, player_id)
    values (v_question.id, v_pid)
    on conflict do nothing;
  v_new := found;
  if v_new then
    update public.question_bank set repeat_reports = repeat_reports + 1
     where prompt = v_question.prompt;
  end if;

  return jsonb_build_object(
    'reported', v_new,
    'count', (select count(*) from public.repeat_reports where question_id = v_question.id)
  );
end;
$$;

revoke execute on function public.report_repeat(text) from public, anon, authenticated;
grant execute on function public.report_repeat(text) to service_role;
