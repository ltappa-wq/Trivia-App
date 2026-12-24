-- Disposable database only. All fixture writes roll back.
\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
do $$
declare
  g uuid; ada uuid; q uuid; payload jsonb;
begin
  insert into games(code,host_token_hash,categories,question_count,answer_mode,difficulty,status,current_index,reveal_at)
    values ('92828',encode(digest('rr-host','sha256'),'hex'),array['Science'],2,'multiple_choice','easy','active',0,clock_timestamp())
    returning id into g;
  insert into players(game_id,username,token_hash) values(g,'Ada',encode(digest('rr-ada','sha256'),'hex')) returning id into ada;
  insert into questions(game_id,index,prompt,mode,difficulty,options,correct_option)
    values(g,0,'Capital of France?','multiple_choice','easy',array['Paris','Rome'],0) returning id into q;
  insert into question_bank(prompt,prompt_norm,mode,options,correct_option,difficulty,categories,fact_key)
    values('Capital of France?','capital of france','multiple_choice',array['Paris','Rome'],0,'easy',array['Science'],'Paris is the capital of France');

  -- Not while the question is still answerable.
  begin
    perform report_repeat('rr-ada');
    raise exception 'reported before review';
  exception when raise_exception then
    if sqlerrm <> 'You can report a repeat on the review screen' then raise; end if;
  end;
  update games set reviewing = true where id = g;

  -- Host-only gamemasters and unknown tokens can't report.
  begin
    perform report_repeat('rr-host');
    raise exception 'host reported';
  exception when raise_exception then if sqlerrm <> 'Not authorized' then raise; end if; end;

  payload := report_repeat('rr-ada');
  assert (payload->>'reported')::boolean and payload->>'count' = '1';
  -- Once per person per question.
  payload := report_repeat('rr-ada');
  assert not (payload->>'reported')::boolean and payload->>'count' = '1';
  assert (select repeat_reports from question_bank where prompt = 'Capital of France?') = 1;

  assert not has_function_privilege('anon', 'public.report_repeat(text)', 'execute');
  assert not has_table_privilege('anon', 'public.repeat_reports', 'select');
end;
$$;
rollback;
