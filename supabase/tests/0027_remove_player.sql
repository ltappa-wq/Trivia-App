-- Disposable database only. All fixture writes roll back.
\set ON_ERROR_STOP on
begin;
set local search_path = public, extensions;
do $$
declare
  g uuid; ada uuid; bo uuid; q uuid; other uuid; stranger uuid;
begin
  insert into games(code,host_token_hash,categories,question_count,answer_mode,difficulty,status,current_index,reveal_at)
    values ('92727',encode(digest('rp-host','sha256'),'hex'),array['Science'],2,'multiple_choice','easy','active',0,clock_timestamp())
    returning id into g;
  insert into players(game_id,username,token_hash) values(g,'Ada',encode(digest('rp-ada','sha256'),'hex')) returning id into ada;
  insert into players(game_id,username,token_hash) values(g,'Bo',encode(digest('rp-bo','sha256'),'hex')) returning id into bo;
  insert into questions(game_id,index,prompt,mode,difficulty,options,correct_option)
    values(g,0,'Q?','multiple_choice','easy',array['A','B'],0) returning id into q;
  insert into answers(question_id,player_id,raw_answer,is_correct,awarded_points) values(q,bo,'1',false,0);
  insert into games(code,host_token_hash,categories,question_count,answer_mode,difficulty,status,current_index)
    values ('92728',encode(digest('rp-other-host','sha256'),'hex'),array['Science'],1,'multiple_choice','easy','active',0) returning id into other;
  insert into players(game_id,username,token_hash) values(other,'Cy',encode(digest('rp-cy','sha256'),'hex')) returning id into stranger;

  -- Only during review.
  begin
    perform remove_player('rp-host','92727',bo);
    raise exception 'removed outside review';
  exception when raise_exception then
    if sqlerrm <> 'Players can be removed only on the review screen' then raise; end if;
  end;
  update games set reviewing = true where id = g;

  -- Only the host, never a player.
  begin
    perform remove_player('rp-ada','92727',bo);
    raise exception 'player removed someone';
  exception when raise_exception then if sqlerrm <> 'Not authorized' then raise; end if; end;

  -- Never a player from another room.
  assert not remove_player('rp-host','92727',stranger), 'removed a player from another game';
  assert exists(select 1 from players where id = stranger);

  -- Not while a challenge has the room paused.
  update games set paused = true where id = g;
  begin
    perform remove_player('rp-host','92727',bo);
    raise exception 'removed while paused';
  exception when raise_exception then
    if sqlerrm <> 'Players can be removed only on the review screen' then raise; end if;
  end;
  update games set paused = false where id = g;

  assert remove_player('rp-host','92727',bo);
  assert not exists(select 1 from players where id = bo);
  assert not exists(select 1 from answers where player_id = bo), 'answers not cascaded';
  assert hydrate_game_state('rp-bo') is null, 'removed seat still hydrates';
  assert not remove_player('rp-host','92727',bo), 'second removal reported success';

  assert not has_function_privilege('anon', 'public.remove_player(text,text,uuid)', 'execute');
  assert has_function_privilege('service_role', 'public.remove_player(text,text,uuid)', 'execute');
end;
$$;
rollback;
