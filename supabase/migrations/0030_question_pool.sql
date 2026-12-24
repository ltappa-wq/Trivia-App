-- 0030: a hand-checked question pool.
-- Additive only. No existing function or column changes.
--
-- The owner approves or rejects banked questions on a private review page.
-- When a game starts, approved questions it has never used are drawn first
-- (matching the game's categories, answer mode and difficulty), each one at
-- most once ever; the AI writes only the rest.
--
-- question_bank.pool_status      'approved', 'rejected', or null (not reviewed)
-- question_bank.pool_reviewed_at when the owner last decided
-- question_bank.pool_used_at     when a game drew it; null means still available

alter table public.question_bank add column if not exists pool_status text
  check (pool_status in ('approved', 'rejected'));
alter table public.question_bank add column if not exists pool_reviewed_at timestamptz;
alter table public.question_bank add column if not exists pool_used_at timestamptz;
create index if not exists question_bank_pool_available_idx
  on public.question_bank (mode, difficulty)
  where pool_status = 'approved' and pool_used_at is null;

-- Draw up to p_count unused approved questions and mark them used in the same
-- statement, so two games starting at once can never draw the same one.
-- Questions reported as repeats are never drawn. Category match ignores case.
create function public.claim_pool_questions(p_categories text[], p_mode text, p_difficulty text, p_count integer)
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
     where b.pool_status = 'approved'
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
