# Supabase migration runbook

The owner applies production migrations manually, never CI or an agent. Do not
use production credentials for development or automated tests. **Apply a PR's
migration before merging/deploying that PR.** Coordinate any incompatible change.

## Preparation and order

Use the release checkout containing the PR's migrations. Read its migration SQL
and deployment notes, confirm the target project in the Supabase dashboard, and
confirm a usable backup/restore plan before production changes. Apply files in
`supabase/migrations/` by ascending filename number, starting with `0001` for a
new project. The current sequence ends at `0031_pool_new_questions.sql`. Apply
only files not already successfully applied; do not edit historical migrations.

## Supabase CLI (preferred)

Install the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
on the owner's machine. From the repository root, initialize local CLI config
with `supabase init` if `supabase/config.toml` is absent (a local/CI config is now tracked here); keep generated configuration and linking metadata local.
Then authenticate and explicitly select the intended project:

```sh
supabase login
supabase link --project-ref <project-ref>
supabase migration list
supabase db push --dry-run
```

Replace `<project-ref>` with the dashboard's project reference. Enter credentials
at the CLI prompts; do not put them in committed files. Check the linked project
and review the local/remote migration list: a local version without a remote
entry is pending. Investigate unexpected remote-only versions or gaps before
continuing. The dry run previews which files would run.

When the owner is ready to apply the reviewed set:

```sh
supabase db push
supabase migration list
```

These commands target the linked project. The CLI records applied versions in
`supabase_migrations.schema_migrations`. Command syntax and behavior were checked
against the official references for [link](https://supabase.com/docs/reference/cli/supabase-link),
[migration list](https://supabase.com/docs/reference/cli/supabase-migration-list),
and [db push](https://supabase.com/docs/reference/cli/supabase-db-push).

## SQL Editor fallback

In the intended project's dashboard SQL Editor, paste each pending file's entire
contents and run it **one file at a time, in numbered order**. Confirm success
before the next file and record the filename and result in the release notes.
Do not paste the whole directory together or rerun files blindly.

SQL Editor execution does not automatically create CLI migration-history entries.
Before switching to CLI deployment, compare the actual schema with each file and
reconcile only fully applied versions using
`supabase migration repair <version> --status applied` (for example, version
`0013`). Then recheck `supabase migration list` and `supabase db push --dry-run`.
[Repair changes history only](https://supabase.com/docs/reference/cli/supabase-migration-repair);
it does not execute SQL or fix an incomplete schema.

## Verify

Run the owner-operated verifier from the release checkout after applying migrations.
It reads migration history directly from `supabase_migrations.schema_migrations`
(the same history used by `supabase migration list --linked`) and compares it
with every local migration filename. It also checks exact public RPC signatures,
SECURITY DEFINER, effective anon/authenticated/service_role EXECUTE privileges,
PUBLIC grants, and the key columns in `lib/db/manifest.json`. Missing objects and
wrong grants print individually with `FAIL`; any failure exits nonzero.

Install PostgreSQL's `psql` locally. Explicitly select the target using libpq
connection settings from the dashboard **Connect** panel (direct or session
pooler connection, not the API URL). Supply secrets through your local password
file (`chmod 600`) or a shell-entered `PGPASSWORD`, never committed files or
command-line URLs. For example, after exporting the appropriate credentials:

```sh
export PGHOST=<database-host>
export PGPORT=5432
export PGDATABASE=postgres
export PGUSER=<database-user>
export PGPASSFILE=<absolute-path-to-local-password-file>
npm run db:verify
```

The script does not load `.env`, use application service-role credentials, link
projects, repair history, or apply SQL migrations. It refuses CI execution, requires
explicit host/database/user, disables psql startup files and password prompts,
and uses a read-only repeatable-read transaction with timeouts. TLS defaults to
`verify-full`; configure the appropriate trusted CA using `PGSSLROOTCERT` when
needed. For an isolated local database only, `PGSSLMODE=disable` is supported.
Use a catalog-readable database role: schema history and information_schema
column visibility must be available. Connection/catalog errors fail closed with
a generic message to avoid printing secrets. The owner may select production for
this read-only check; agents and CI must never use production credentials.

Maintain the manifest whenever adding migrations (including empty entries for
constraint/index-only migrations). List current signatures and key columns at
their latest defining migration; the offline unit suite rejects migration files
without manifest entries. This verifies presence and authorization, not function
bodies, index definitions, data integrity, or game behavior. Continue the host,
join, answering, review and challenge smoke checks after deployment.

## 0017: retention and scheduled cleanup

Apply **before merge/deploy**, as the database owner (`postgres`), with a usable
backup. This migration is additive and compatible with the currently deployed
app. No app/API secrets or HTTP scheduler are needed.

Before applying, enable **pg_cron** in the dashboard's Integrations → Cron (or
Database → Extensions). Migration 0017 also runs
`create extension if not exists pg_cron`; if the extension cannot be enabled,
stop and resolve that prerequisite rather than silently omitting scheduling.
See Supabase's [Cron install guide](https://supabase.com/docs/guides/cron/install)
and [SQL scheduling examples](https://supabase.com/docs/guides/cron/quickstart).
The migration schedules `buzzr-stale-data-cleanup` every 15 minutes. Scheduling
and execution use the database owner; owners retain privileged access even though
the RPC is revoked from PUBLIC, anon and authenticated and granted to service_role.
No anonymous/user token can invoke cleanup.

Policy is expressed as named constants in `cleanup_stale_data`:

| Constant | Default |
| --- | --- |
| `c_lobby_retention` | 24 hours since last persisted activity |
| `c_ended_retention` | 7 days since ending |
| `c_rate_retention` | 24 hours since hit |
| `c_game_batch_size` | 100 games total per invocation |
| `c_rate_batch_size` | 1,000 rate-limit rows per invocation |

Adjust these through a reviewed follow-up migration replacing the function.
Active games are never candidates, regardless of age. Reads/reconnects alone do
not count as lobby activity; game writes, player joins/changes, suggestions, and
question generation do. Existing lobbies get a fresh activity timestamp, and
existing ended games get a fresh end timestamp at migration time because their
historical times are unknown. They receive the full retention grace period.

All eight historical foreign keys cascade: questions/players → games;
answers/challenges → both questions and players (0001); category_suggestions →
both games and players (0012). No other FK appears in 0001–0016. Cleanup deletes
only games and rate_limit_hits directly; the durable question_bank is untouched.
Caps bound root rows, not cascaded child rows (a game can have many players).
Concurrent runs skip locked candidates. Dry runs take row locks until the
transaction ends, so keep manual transactions short. Returned counts include
root rows and each child table, describing that invocation's selected batch,
not the entire backlog; concurrent child changes can affect the child counts.

Verify in the intended project's SQL Editor as the owner:

```sql
select public.cleanup_stale_data(); -- defaults to dry run: no deletes
select jobid, jobname, schedule, command, username, active
from cron.job where jobname = 'buzzr-stale-data-cleanup';
select jobid, status, return_message, start_time, end_time
from cron.job_run_details
where jobid in (select jobid from cron.job where jobname = 'buzzr-stale-data-cleanup')
order by start_time desc limit 20;
```

Expect exactly one active job owned by postgres, schedule `*/15 * * * *`, command
`select public.cleanup_stale_data(false);`, and successful runs after the first
scheduled interval. Verify the next dry-run counts fall once a backlog is being
drained. Watch run duration and backlog; increase frequency or reviewed batch
caps if arrivals exceed throughput. Supabase does not prune cron run history by
default: manage its separate retention in the dashboard/owner maintenance policy.

For a manual destructive batch, the owner explicitly runs
`select public.cleanup_stale_data(false);`. To stop scheduling:
`select cron.unschedule('buzzr-stale-data-cleanup');`. Unscheduling removes the job,
not data/functions; calling it with an absent name errors. The migration checks
for an existing job by name and current owner before unscheduling by id, then
schedules one replacement, so its scheduling block is idempotent for that owner.
Do not rerun historical migrations blindly; reuse only the reviewed scheduling
block if restoring the job. Jobs belonging to other database users are separate:
inspect and remove any unexpected duplicates as the owner. Supabase documents
[unscheduling by name](https://supabase.com/docs/guides/cron/quickstart).

## If a migration fails partway

Stop applying later files and pause the dependent app deployment. Save the error
and filename, inspect the database and migration history, and determine whether
the failed execution rolled back or left changes committed; do not assume either.
Compare every statement in that file with the actual schema/data before retrying.

If fully rolled back, fix the cause and retry the pending file. If partially
applied, have the owner/developer prepare a reviewed recovery that safely completes
or reverses the partial changes, or restore the backup when appropriate. Do not
edit shipped migrations, reset production, or mark an incomplete migration as
applied just to clear an error. Only reconcile history after the full migration's
effects are verified; then resume in order and repeat verification.

## Offline and isolated database tests

`npm test` includes manifest-completeness, verifier failure cases and cleanup SQL
contract checks; it never connects to Supabase. For database behavior verification,
use an empty, disposable development PostgreSQL/Supabase database with migrations
applied and pg_cron enabled, then run:

```sh
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/0017_cleanup.sql
```

This test requires an empty games/rate-limit dataset and rolls back its fixtures.
It checks dry runs, active-game preservation, durable bank preservation, both batch
caps, end-time retention, recent lobby joins, child cascades, RPC grants and the
cron job. Never run this fixture script against a live project.

## 0018: question explanations

Apply `0018_question_explanations.sql` before merging/deploying R23. It adds
nullable explanation columns to questions and question_bank and adds a JSON key
to reveal_answer(text), preserving its signature, authorization and review/ended
phase gate. Current deployed callers can ignore the extra key; existing rows
remain null. No backfill or production credentials are required by the app change.

## 0019: configurable pacing and double-points finale

Apply `0019_game_options.sql` before merging/deploying the corresponding app PR.
It adds nullable constrained timer and auto-advance settings, a nullable server
review deadline, and a default-off finale flag. Existing games and deployed RPC
callers retain legacy timers, no auto-advance, and the 1000-point cap. Existing
RPC signatures and privileges are preserved; new mutation RPCs are service-only
and validate participant/host tokens inside the database.

On an isolated local database with migrations applied, run
`psql -X -v ON_ERROR_STOP=1 -f supabase/tests/0019_game_options.sql`.
Fixtures roll back. This checks legacy fallback, constraints, custom close
windows, review deadlines, pause/resume, challenge blocking and delay restart,
participant advancement and idempotence, final-question guards, point caps,
and upheld-answer scoring. Never run fixtures against a live project.

## 0020: optional pre-game question review

Apply `0020_question_review.sql` before merging/deploying R22. It adds nullable
review lease columns and a default-zero regeneration counter, a service-only,
host-token-validated edit RPC, and a game-update guard trigger. Existing function
signatures and player-readable RPCs are unchanged. The trigger blocks Start
while a generation/review lease is live and prevents categories changing once
questions exist. No production backfill or credentials are needed.

Regeneration attempts (including failures) are capped at 20 per room; leases
expire after 310 seconds. Removal and renumbering/count updates are one transaction.

On a disposable local database, verify with
`psql -X -v ON_ERROR_STOP=1 -f supabase/tests/0020_question_review.sql`.
The fixture rolls back and checks authorization, leases, Start/edits exclusion,
renumbering/counts, category freeze, the regeneration cap, and grants.

## 0021: rematches

Apply `0021_rematch.sql` before merging/deploying R26. Adds a nullable game link, service-only token-authorized create/transfer RPCs, and an additive `rematch_code` hydration field. Existing RPC signatures and fields remain unchanged; current deployed code can ignore the new field. No backfill is needed. On an isolated local database with migrations applied, run `psql -X -v ON_ERROR_STOP=1 -f supabase/tests/0021_rematch.sql`; fixtures roll back. Never run fixtures against a live project.

## 0022: personal end-of-game recap

Apply `0022_game_recap.sql` before merging R25. This additive migration introduces
`game_recap(text)`, an ended-only, token-scoped client RPC, plus a nullable
`answers.elapsed_ms` populated at insert by a new trigger. Existing deployed
writers remain compatible. Historical answers retain null timing; no backfill
or score-based estimate is performed. No existing RPC is replaced. Run
`supabase/tests/0022_game_recap.sql` only on a disposable local database.

## 0023: read-only TV display

Apply `0023_tv_display.sql` before merging/deploying R21. The migration adds a
nullable `games.display_token_hash` and partial unique index, and preserves the
exact signatures of `resolve_token(text)`, `close_question(text,text,integer,boolean)`
and `auto_advance_question(text,text,integer)`. Existing host/player/spectator
behavior is unchanged. The two mutation RPCs remain service-role-only and now
explicitly reject display/unknown roles. Display credentials resolve with a null
player identity, so existing hydration returns no personal answers; answer
reveal/distribution remain review/ended-only and private reads remain host-only.
No production credentials or automated application of this migration are needed.

On a disposable local database with all migrations applied, run
`psql -X -v ON_ERROR_STOP=1 -f supabase/tests/0023_tv_display.sql`.
The fixture rolls back and checks authorization, phase gates, grants and revocation.

## 0024: mixed games and true/false questions

The owner must apply `0024_mixed_mode.sql` **before merging/deploying R30**, while
current main is deployed. This extends existing named CHECK constraints on
`games.answer_mode`, `questions.mode`, and `question_bank.mode`; it adds no columns
and does not rewrite existing rows. Existing MC/typed data and callers remain
compatible. True/false stores canonical `['True','False']` options with index 0/1.

The migration replaces exactly these existing functions, preserving signatures,
grants, role allowlists and phase gates:

- `close_question(text,text,integer,boolean)` — question-mode timer fallback.
- `resolve_challenge(uuid,uuid,boolean,text)` — question-mode rescoring window.
- `answer_distribution(text)` — binary per-option counts.
- `game_recap(text)` — binary answer index rendered as True/False.

`commit_answer` and `auto_advance_question` need no changes: the former validates
the unchanged finale point cap and the latter uses the review deadline, not an
answer-mode timer. `reveal_answer` and `hydrate_game_state` already return each
question's mode/options and need no changes. The db:verify manifest tracks all
four new definitions. Constraint names were verified by a disposable fresh replay.

Run `supabase/tests/0024_mixed_mode.sql` only against a disposable local database
with all migrations applied. Fixtures roll back and check default/custom timers,
legacy modes, challenge scoring, finale caps, role rejection, reveal/distribution
and recap gating, grants, bank constraints and rematch mode preservation. The
fixture E2E CI job runs this plus the existing 0019 and 0023 behavior regressions.

## 0025: family-friendly content safety

Apply `0025_family_friendly.sql` manually **before merging/deploying R32**, while
current main is deployed. Adds `games.family_friendly` (default false) and
`games.family_replaced_count` (default zero). Existing games/callers keep their
behavior. Only `create_rematch(text,text,text)` is redefined: it copies the flag
and preserves authorization, grants, retry idempotence and all existing settings.
The new room starts with a zero replacement count. No hydration RPC is changed.
Run `supabase/tests/0025_family_friendly.sql` only on disposable local Supabase;
fixtures roll back. The E2E job replays every migration and runs this behavior test.

## 0026: per-question results on the review screen

Apply `0026_question_results.sql` manually **before merging/deploying** the
review-screen results change. It is additive: one new read-only RPC,
`question_results(text)`, granted to `anon`/`authenticated` like
`answer_distribution`. No table, column or existing function changes. It is
phase-gated (only while reviewing or after the game ends), counts active
players only (spectators excluded), names only players who answered correctly,
and returns counts for right, wrong and unanswered. Until it is applied, the
review screen simply omits the results block; nothing else breaks.
Run `supabase/tests/0026_question_results.sql` only on disposable local
Supabase; fixtures roll back. The E2E job replays every migration and runs it.

## 0027: host removes a player from the review screen

Apply `0027_remove_player.sql` manually **before merging/deploying** the
remove-player change. Additive only: one new RPC, `remove_player(text,text,uuid)`,
granted to `service_role` only (called by the host-authorized server action).
It checks the host token, locks the game row like the other room writes, acts
only while the room is reviewing and not paused, and deletes the player; their
answers, challenges and category suggestions go with them through the existing
cascading foreign keys. No table, column or existing function changes.
Run `supabase/tests/0027_remove_player.sql` only on disposable local Supabase;
fixtures roll back. The E2E job replays every migration and runs it.

## 0028: stronger duplicate-question protection

Apply `0028_question_dedup.sql` manually **before merging/deploying** the
duplicate-question change. Additive only: adds `question_bank.fact_key` (the
fact each question tests) and `question_bank.repeat_reports`, a new
`repeat_reports` table (RLS on, no client access), and a service-role-only
`report_repeat(text)` RPC that records one "seen this before" per person per
question during review. No existing function or column changes. If the code
ships first, generation still works: it falls back to reading and writing the
bank without `fact_key`, and reported repeats are simply empty.
Run `supabase/tests/0028_question_dedup.sql` only on disposable local Supabase;
fixtures roll back. The E2E job replays every migration and runs it.


## 0029: "seen this before" always marks the banked question

Apply `0029_repeat_report_bank.sql` manually **before merging/deploying** the
repeat-report fix. Additive only: two new service-role-only RPCs.
`report_question_repeat(text)` records a "seen this before" exactly as
`report_repeat` does and returns the question id. `mark_bank_repeat(uuid, text,
text)` adds the report to the bank row with the server-normalized prompt, or
banks the question with one report if it has no row. `report_repeat` from 0028
is unchanged. If the code ships first, the button falls back to the 0028 RPC,
and generation still reads reported questions straight from `repeat_reports`.
Run `supabase/tests/0029_repeat_report_bank.sql` only on disposable local
Supabase; fixtures roll back. The E2E job replays every migration and runs it.

## 0030: hand-checked question pool

Apply `0030_question_pool.sql` manually **before merging/deploying** the
question pool. Additive only: adds `question_bank.pool_status` ('approved',
'rejected' or null), `pool_reviewed_at` and `pool_used_at`, a partial index on
available approved questions, and a service-role-only
`claim_pool_questions(text[], text, text, integer)` RPC that draws unused
approved questions for a game and marks them used in the same statement. No
existing function or column changes. If the code ships first, games simply draw
nothing from the pool and the review page asks for this update.
Run `supabase/tests/0030_question_pool.sql` only on disposable local Supabase;
fixtures roll back. The E2E job replays every migration and runs it.

## 0031: the question pool holds only new questions

Apply `0031_pool_new_questions.sql` manually **before merging/deploying** the
"Write new questions" change. Adds `question_bank.pool_candidate` (true for a
question written for the pool, default false) and replaces
`claim_pool_questions` with the same function that also requires
`pool_candidate`, so questions games already asked are never drawn. Same
signature and permissions. If the code ships first, writing new questions fails
with a message asking for this update, and games draw from the pool as before.
Run `supabase/tests/0031_pool_new_questions.sql` only on disposable local
Supabase; fixtures roll back. The E2E job replays every migration and runs it.
