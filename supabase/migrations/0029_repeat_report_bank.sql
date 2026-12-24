-- 0029: "Seen this question before?" always marks the banked question.
-- Additive only. report_repeat(text) from 0028 is left as it is.
--
-- 0028's report_repeat marked the bank row whose prompt text matched exactly.
-- The bank is keyed on the normalized prompt and keeps the first wording it
-- saw, so a question asked again with different casing or punctuation found no
-- row to mark, and a question that was never banked had none either. Either
-- way the report was saved but the question was not kept out of later games.
--
-- 1. report_question_repeat: the same checks and the same one-report-per-person
--    rule as report_repeat, but it only records the report and returns the
--    question id. The server then marks the bank by normalized prompt.
-- 2. mark_bank_repeat: adds one report to the bank row with that normalized
--    prompt, or banks the question with one report if it has no row yet.
-- Both are service-role only.

create function public.report_question_repeat(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_game_id uuid;
  v_role text;
  v_pid uuid;
  v_question_id uuid;
  v_new boolean;
begin
  select game_id, role, player_id into v_game_id, v_role, v_pid from public.resolve_token(p_token);
  if v_game_id is null or v_pid is null or v_role not in ('player', 'spectator') then
    raise exception 'Not authorized';
  end if;

  select q.id into v_question_id
    from public.games g
    join public.questions q on q.game_id = g.id and q.index = g.current_index
   where g.id = v_game_id and g.current_index >= 0
     and (g.reviewing = true or g.status = 'ended');
  if not found then
    raise exception 'You can report a repeat on the review screen';
  end if;

  insert into public.repeat_reports(question_id, player_id)
    values (v_question_id, v_pid)
    on conflict do nothing;
  v_new := found;

  return jsonb_build_object(
    'reported', v_new,
    'question_id', v_question_id,
    'count', (select count(*) from public.repeat_reports where question_id = v_question_id)
  );
end;
$$;

revoke execute on function public.report_question_repeat(text) from public, anon, authenticated;
grant execute on function public.report_question_repeat(text) to service_role;

-- The normalized prompt and answer come from the server, which owns those
-- formats (lib/generation/dedup.ts, answerKey.ts); everything else is copied
-- from the question as it was asked.
create function public.mark_bank_repeat(p_question_id uuid, p_prompt_norm text, p_answer_norm text)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_reports integer;
begin
  if p_prompt_norm is null or btrim(p_prompt_norm) = '' then
    raise exception 'Missing normalized prompt';
  end if;

  insert into public.question_bank(prompt, prompt_norm, answer_norm, mode, options, correct_option,
      accepted_variants, difficulty, explanation, categories, repeat_reports)
    select q.prompt, p_prompt_norm, p_answer_norm, q.mode, q.options, q.correct_option,
      q.accepted_variants, q.difficulty, q.explanation, g.categories, 1
      from public.questions q
      join public.games g on g.id = q.game_id
     where q.id = p_question_id
  on conflict (prompt_norm) do update
    set repeat_reports = public.question_bank.repeat_reports + 1
  returning repeat_reports into v_reports;

  if v_reports is null then
    raise exception 'Question not found';
  end if;
  return v_reports;
end;
$$;

revoke execute on function public.mark_bank_repeat(uuid, text, text) from public, anon, authenticated;
grant execute on function public.mark_bank_repeat(uuid, text, text) to service_role;
