-- Disposable database only. All fixture writes roll back.
\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
do $$
declare
  n integer;
  picked text;
begin
  -- An approved question that a game already asked, and one written for the pool.
  insert into question_bank(prompt,prompt_norm,mode,options,correct_option,difficulty,categories,pool_status)
    values ('Asked before?','asked before','multiple_choice',array['A','B'],0,'easy',array['Geography'],'approved');
  insert into question_bank(prompt,prompt_norm,mode,options,correct_option,difficulty,categories,pool_status,pool_candidate)
    values ('Written for the pool?','written for the pool','multiple_choice',array['A','B'],0,'easy',array['Geography'],'approved',true),
           ('Candidate not reviewed?','candidate not reviewed','multiple_choice',array['A','B'],0,'easy',array['Geography'],null,true);

  assert (select pool_candidate from question_bank where prompt_norm = 'asked before') = false;
  select count(*) into n from claim_pool_questions(array['Geography'], 'multiple_choice', 'easy', 10);
  assert n = 1, 'drew ' || n;
  select prompt_norm into picked from question_bank where pool_used_at is not null;
  assert picked = 'written for the pool';

  assert not has_function_privilege('anon', 'public.claim_pool_questions(text[], text, text, integer)', 'execute');
end;
$$;
rollback;
