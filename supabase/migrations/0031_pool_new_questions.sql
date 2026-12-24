-- 0031: the question pool holds only questions nobody has been asked.
--
-- 0030 let the owner approve questions games had already asked, so a pool
-- question could repeat for anyone who played the game it first came from.
-- Now the review page writes new questions straight into the bank, marked
-- pool_candidate, and only those can be reviewed and drawn. Being in the bank,
-- they also stay out of ordinary AI-written games until a game draws them.
--
-- 1. question_bank.pool_candidate: true for a question written for the pool.
-- 2. claim_pool_questions: same as 0030, and only pool candidates are drawn.

alter table public.question_bank add column if not exists pool_candidate boolean not null default false;

create or replace function public.claim_pool_questions(p_categories text[], p_mode text, p_difficulty text, p_count integer)
returns table (
  id uuid, prompt text, mode text, options text[], correct_option integer,
  accepted_variants text[], difficulty text, explanation text, fact_key text
)
language sql
security definer
set search_path = public, extensions
as $$
  with wanted as (
    select lower(c) as category from unnest(coalesce(p_categories, '{}')) as c
  ), picked as (
    select b.id
      from public.question_bank b
     where b.pool_candidate
       and b.pool_status = 'approved'
       and b.pool_used_at is null
       and b.repeat_reports = 0
       and b.mode = p_mode
       and b.difficulty = p_difficulty
       and exists (select 1 from unnest(b.categories) as bc where lower(bc) in (select category from wanted))
     order by random()
     limit least(greatest(coalesce(p_count, 0), 0), 100)
     for update skip locked
  )
  update public.question_bank b
     set pool_used_at = now()
    from picked
   where b.id = picked.id
  returning b.id, b.prompt, b.mode, b.options, b.correct_option,
            b.accepted_variants, b.difficulty, b.explanation, b.fact_key;
$$;

revoke execute on function public.claim_pool_questions(text[], text, text, integer) from public, anon, authenticated;
grant execute on function public.claim_pool_questions(text[], text, text, integer) to service_role;
