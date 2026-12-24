-- Disposable database only. All fixture writes roll back.
\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
do $$
declare
  n integer;
begin
  insert into question_bank(prompt,prompt_norm,mode,options,correct_option,difficulty,categories,pool_status)
    values ('Approved one?','approved one','multiple_choice',array['A','B'],0,'easy',array['Geography'],'approved'),
           ('Approved two?','approved two','multiple_choice',array['A','B'],0,'easy',array['geography'],'approved'),
           ('Wrong mode?','wrong mode','type_answer',null,null,'easy',array['Geography'],'approved'),
           ('Wrong level?','wrong level','multiple_choice',array['A','B'],0,'hard',array['Geography'],'approved'),
           ('Other topic?','other topic','multiple_choice',array['A','B'],0,'easy',array['Music'],'approved'),
           ('Rejected?','rejected one','multiple_choice',array['A','B'],0,'easy',array['Geography'],'rejected'),
           ('Not reviewed?','not reviewed','multiple_choice',array['A','B'],0,'easy',array['Geography'],null);
  insert into question_bank(prompt,prompt_norm,mode,options,correct_option,difficulty,categories,pool_status,repeat_reports)
    values ('Reported?','reported one','multiple_choice',array['A','B'],0,'easy',array['Geography'],'approved',1);
  -- Fixtures run against every migration; since 0031 only pool candidates are drawn.
  update question_bank set pool_candidate = true;

  -- Only approved, unused, unreported questions of that mode, level and category (any case).
  select count(*) into n from claim_pool_questions(array['GEOGRAPHY'], 'multiple_choice', 'easy', 10);
  assert n = 2, 'drew ' || n;
  assert (select count(*) from question_bank where pool_used_at is not null) = 2;
  -- Each question is drawn once ever.
  select count(*) into n from claim_pool_questions(array['Geography'], 'multiple_choice', 'easy', 10);
  assert n = 0;
  -- The count is respected.
  update question_bank set pool_used_at = null;
  select count(*) into n from claim_pool_questions(array['Geography'], 'multiple_choice', 'easy', 1);
  assert n = 1;
  select count(*) into n from claim_pool_questions(array['Geography'], 'multiple_choice', 'easy', -5);
  assert n = 0;

  assert not has_function_privilege('anon', 'public.claim_pool_questions(text[], text, text, integer)', 'execute');
  assert not has_function_privilege('authenticated', 'public.claim_pool_questions(text[], text, text, integer)', 'execute');
end;
$$;
rollback;
