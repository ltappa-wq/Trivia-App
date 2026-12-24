-- Disposable database only. All fixture writes roll back.
\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
do $$
declare
  g uuid; ada uuid; bo uuid; q uuid; q2 uuid; payload jsonb;
begin
  insert into games(code,host_token_hash,categories,question_count,answer_mode,difficulty,status,current_index,reveal_at)
    values ('92929',encode(digest('rq-host','sha256'),'hex'),array['World Capitals'],2,'multiple_choice','easy','active',0,clock_timestamp())
    returning id into g;
  insert into players(game_id,username,token_hash) values(g,'Ada',encode(digest('rq-ada','sha256'),'hex')) returning id into ada;
  insert into players(game_id,username,token_hash) values(g,'Bo',encode(digest('rq-bo','sha256'),'hex')) returning id into bo;
  insert into questions(game_id,index,prompt,mode,difficulty,options,correct_option)
    values(g,0,'What is the capital of Australia??','multiple_choice','easy',array['Sydney','Canberra'],1) returning id into q;
  insert into questions(game_id,index,prompt,mode,difficulty,options,correct_option)
    values(g,1,'Never banked?','multiple_choice','easy',array['Yes','No'],0) returning id into q2;
  -- Banked earlier under another category and with different punctuation.
  insert into question_bank(prompt,prompt_norm,answer_norm,mode,options,correct_option,difficulty,categories)
    values('What is the capital of Australia?','what is the capital of australia','canberra','multiple_choice',array['Sydney','Canberra'],1,'easy',array['Geography']);

  -- Same rules as report_repeat: review only, seated people only.
  begin
    perform report_question_repeat('rq-ada');
    raise exception 'reported before review';
  exception when raise_exception then
    if sqlerrm <> 'You can report a repeat on the review screen' then raise; end if;
  end;
  update games set reviewing = true where id = g;
  begin
    perform report_question_repeat('rq-host');
    raise exception 'host reported';
  exception when raise_exception then if sqlerrm <> 'Not authorized' then raise; end if; end;

  payload := report_question_repeat('rq-ada');
  assert (payload->>'reported')::boolean and payload->>'count' = '1' and (payload->>'question_id')::uuid = q;
  payload := report_question_repeat('rq-ada');
  assert not (payload->>'reported')::boolean and payload->>'count' = '1';
  -- Recording a report alone leaves the bank to the server's mark.
  assert (select repeat_reports from question_bank where prompt_norm = 'what is the capital of australia') = 0;

  -- The mark finds the row by normalized prompt even though the text differs.
  assert mark_bank_repeat(q, 'what is the capital of australia', 'canberra') = 1;
  assert mark_bank_repeat(q, 'what is the capital of australia', 'canberra') = 2;
  assert (select count(*) from question_bank where prompt_norm = 'what is the capital of australia') = 1;

  -- A question with no bank row is banked with its report.
  assert mark_bank_repeat(q2, 'never banked', 'yes') = 1;
  assert (select categories from question_bank where prompt_norm = 'never banked') = array['World Capitals'];

  begin
    perform mark_bank_repeat(gen_random_uuid(), 'nothing here', null);
    raise exception 'marked a missing question';
  exception when raise_exception then if sqlerrm <> 'Question not found' then raise; end if; end;

  assert not has_function_privilege('anon', 'public.report_question_repeat(text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.mark_bank_repeat(uuid, text, text)', 'execute');
end;
$$;
rollback;
