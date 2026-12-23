-- Disposable database only. All fixture writes roll back.
\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
do $$
declare
  g uuid; ada uuid; bo uuid; cy uuid; q uuid; payload jsonb;
begin
  insert into games(code,host_token_hash,display_token_hash,categories,question_count,answer_mode,difficulty,status,current_index,reveal_at)
    values ('92626',encode(digest('qr-host','sha256'),'hex'),encode(digest('qr-display','sha256'),'hex'),array['Science'],3,'multiple_choice','easy','active',0,clock_timestamp())
    returning id into g;
  insert into players(game_id,username,token_hash) values(g,'Ada',encode(digest('qr-ada','sha256'),'hex')) returning id into ada;
  insert into players(game_id,username,token_hash) values(g,'Bo',encode(digest('qr-bo','sha256'),'hex')) returning id into bo;
  insert into players(game_id,username,token_hash) values(g,'Cy',encode(digest('qr-cy','sha256'),'hex')) returning id into cy;
  insert into players(game_id,username,token_hash,is_spectator) values(g,'Spec',encode(digest('qr-spec','sha256'),'hex'),true);
  insert into questions(game_id,index,prompt,mode,difficulty,options,correct_option)
    values(g,0,'Capital of France?','multiple_choice','easy',array['Paris','Rome'],0) returning id into q;
  insert into answers(question_id,player_id,raw_answer,is_correct,awarded_points) values(q,ada,'0',true,900);
  insert into answers(question_id,player_id,raw_answer,is_correct,awarded_points) values(q,bo,'1',false,0);

  -- Gated while the question is still answerable.
  assert question_results('qr-ada') is null, 'leaked results before review';
  assert question_results('qr-host') is null, 'leaked results to host before review';
  assert question_results('nope') is null, 'unknown token read results';

  update games set reviewing = true where id = g;
  foreach payload in array array[question_results('qr-ada'), question_results('qr-host'),
                                question_results('qr-display'), question_results('qr-spec')] loop
    assert payload->>'correct_count' = '1';
    assert payload->>'wrong_count' = '1';
    assert payload->>'unanswered_count' = '1';
    assert payload->>'player_count' = '3', 'spectators must not count';
    assert payload->'correct_players' = '["Ada"]'::jsonb;
  end loop;

  assert has_function_privilege('anon', 'public.question_results(text)', 'execute');
end;
$$;
rollback;
