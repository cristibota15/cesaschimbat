# Operations

## History by day (/zile)

- **What it shows:** every act published in Monitorul Oficial, Partea I, by day, and what each act does to others (`GET /v1/days`, `GET /v1/days/:date`). Links are read when a day is requested (`core/src/days/links.ts`), from the title and the start of the text; nothing is stored, so a better reader needs no backfill.
- **Where acts come from:** cron `daily-acts` (1:30, 9:30, 13:30, 21:30 Romanian time, `DAILY_ACTS_ENABLED=true`). Each run reads the last 15 pages of `SearchAn=<year>`, then sweeps back towards page 1 where the previous run stopped. The first full pass is about 750 requests, 2 s apart, over a few days. After that a run reads the last 15 pages and sweeps 20, about 1,100 requests a week with the Monday `watch-sync`. Each run also classifies the new acts, for `/ultimele-modificari`.
- **State:** `SyncCheckpoint` key `daily-acts:<year>` (`lastPage`, `sweepNext`, `sweepsCompleted`).
- **`DAYS_FROM`:** first day shown. Before the sweep has reached an older period, those days hold only the fiscal acts. Move it back only when `sweepsCompleted` is at least 1.
- **Volume:** accepted by the portal's operator in December 2026 (DATA_SOURCES.md, "Reuse conditions").

## Deployment (initial, single host)

> Production target: Vercel (web and API) with Supabase Postgres and Cloudflare DNS. Step by step, with the cron routes that replace the worker there: **docs/DEPLOY.md**. The single-host Docker setup below stays the development setup.

One VM (2 vCPU, 4–8 GB RAM) runs `docker compose --profile app up -d --build`. Put a TLS reverse proxy (Caddy or nginx) in front of the `api` service only. Postgres, Redis and Meilisearch must not be exposed publicly: remove their `ports:` mappings in production or bind them to 127.0.0.1.

Production `.env`:

- `NODE_ENV=production`
- Strong `POSTGRES_PASSWORD`, `MEILI_MASTER_KEY`, `ADMIN_API_TOKEN` (≥ 32 characters, enforced).
- `JUST_RO_USER_AGENT` with a real contact address.
- `SYNC_SCHEDULES_ENABLED` stays `false` until DATA_SOURCES.md's open items are closed.

Keep secrets out of git (`.env` is ignored). Use the host's secret store or the platform's environment configuration.

The `migrate` service runs `prisma migrate deploy` before `api` and `worker` start. Migrations are forward-only. The append-only triggers ship inside the first migration.

Scaling path: move Postgres to a managed instance (it needs the `vector` extension), then run more `api` replicas. Keep the worker at one ingest consumer per source: the queue limiter is global, but the source's limits are unknown.

## Logs and health

- All processes log JSON to stdout via pino. The API redacts the `authorization` and `cookie` headers.
- `GET /health` returns 503 if Postgres, Redis or Meilisearch is unreachable. `GET /health/live` is for restarts.
- Ingest history lives in Postgres (`ImportJob`, `SyncLog`), not only in Redis.
- Dead-lettered jobs are in the `ingest-dead-letter` queue.

## Graceful shutdown

On SIGTERM the worker stops taking jobs and waits for the active job (compose gives it 60 s; it force-exits at 55 s). Because a job's checkpoint advances per page, an interrupted job resumes on retry. The API closes HTTP, the queue, Redis and Prisma through Nest shutdown hooks.

## After a parser change

Deploying a new `DERIVATION_VERSION` does not change stored data by itself. After the deploy:

1. `pnpm reprocess --dry-run`, then read the job's log (`GET /v1/admin/import-jobs/:id/logs`, events `reprocess.would_change`) to see which acts would change.
2. `pnpm reprocess` (or `POST /v1/admin/reprocess`). Runs are bounded by `--limit` (default 500 versions); repeat until `remaining` is 0.
3. Review the open `DERIVATION_MISMATCH` and `VALIDATION_FAILED` tasks.

Reprocessing only reads the database, so it puts no load on the source. It takes the same per-act lock as ingestion and can run while imports run.

## Watched acts (fiscal scope)

The first product scope is what accountants use: Codul fiscal (Legea nr. 227/2015), its norms (HG nr. 1/2016) and Codul de procedură fiscală (Legea nr. 207/2015). The list lives in `packages/core/src/watch/scope.ts`. Civil and criminal codes come later, as a new scope.

| Job | Schedule (`SCHEDULE_TZ`, default Europe/Bucharest) | Flag | Cost |
|---|---|---|---|
| `consolidated-sync` | `CONSOLIDATED_CRON`, default 06:00, 10:00, 14:00, 18:00 | `CONSOLIDATED_ENABLED` | 1 legislatie.just.ro page per code (up to ~7 MB; 9 codes), plus up to 2 search pages for a code whose record is not in the database yet; a code appears in the menu only after its text was read with at least `minArticles` articles, plus at most `CONSOLIDATED_MAX_HISTORY_PAGES` earlier consolidations for old texts. At most 4 runs a day: the worker refuses a pattern with more (owner's decision, 2026-12-15) |
| `watch-sync` (scope `fiscal`) | `FISCAL_WATCH_CRON`, default 06:15 daily | `FISCAL_WATCH_ENABLED` | 5 portal searches for the current year, ~45 pages, ~2 min. Each search is its own `ImportJob` (kind INCREMENTAL, `params.watch = "fiscal"`) on the ingest queue, capped at `WATCH_MAX_PAGES_PER_QUERY` |
| `mo-latest` | `MO_LATEST_CRON`, default 06:05, 10:05, 14:05, 18:05 | `MO_LATEST_ENABLED` | 1 request to monitoruloficial.ro, at most 4 a day: the worker refuses a pattern with more (owner's decision, 2026-12-15) |
| `notify-email` | `NOTIFY_EMAIL_CRON`, default every 15 min | `SMTP_URL` set | database and SMTP only |
| classification | after every watch search, and `pnpm watch:classify` | — | database only |

First run on a new database:

```sh
pnpm watch:seed            # imports the watched acts' own records; prints what each resolves to
pnpm watch:sync            # the daily searches, now (--dry-run lists them)
pnpm mo:latest             # one home-page read
# Consolidated forms. The first run reads every earlier consolidation once
# (~150 pages, ~5 s apart, ~15 min); later runs read one page per code.
cd apps/worker && pnpm exec tsx src/cli.ts consolidated-sync --max-history 130
pnpm notify:email --dry-run   # prints the notification emails that would be sent
pnpm watch:classify --all  # after changing classify.ts (bump WATCH_RULES_VERSION too)
```

What to watch for:

- **`mo.latest_empty` (SyncLog ERROR, source DEGRADED):** the home page no longer has the latest-acts block, or no slide could be read. The layout probably changed. Fix `parseLatestActs` against a fresh capture; nothing else depends on it.
- **`mo.possible_gap` (WARN):** none of the 12 listed acts had been seen before, so some acts may have been missed between reads. With four reads a day this is expected on busy days. Harmless: the daily portal watch is the complete record.
- **`watch.page_limit` (WARN):** a watch search hit its page cap. Raise `WATCH_MAX_PAGES_PER_QUERY` (max 60) or narrow the search. The day's results are incomplete until then.
- **Consolidated sync `failed` for a code:** usually the page layout changed (`ConsolidatedPageError`) or the portal was down. The site keeps showing the last stored form, with its date. After changing how pages are read (`packages/core/src/consolidated/`), raise `CONSOLIDATED_READER_VERSION`: the next run stores the current pages again, reading earlier ones from the database.
- **`pendingOldTexts` > 0:** some old texts still wait for their earlier consolidation. Each run fetches a few more; `--max-history N` on the CLI fetches more at once.
- **Notices never linked:** a notice is linked to an act when the portal delivers an act from the same issue (number and date) with the same act number. The portal took 4 to 12 days to show new acts in the samples so far (DATA_SOURCES.md §1), so unlinked notices from the last days are normal.

Users who added a watched act's record to their favorites get a notification (`watch.update`, `watch.mo_notice`) for amendments, repeals, implementing acts, interpretations, corrections and republications. Plain mentions are stored and shown on request, but nobody is notified about them.

## Product switches

Since 2026-12-15 the product shows only the fiscal codes (owner's decision):

- `FEATURE_ACCOUNTS=false` turns off sign-in, favorites, alerts and plans. `FEATURE_ASSISTANT=false` turns off the AI assistant. Their API routes answer 404 `FEATURE_DISABLED`; the web hides the links and answers 404 on their pages. The web reads the flags when it is built, so rebuild it after changing them.
- `CATALOG_SCOPE=fiscal` makes `/v1/acts` list only the codes' own records and the acts that touch them; `all` lists everything stored.
- The development database was cleared of acts outside the fiscal scope on 2026-12-15 (316 acts, with their versions and derivations; a dump taken before is in the Postgres container at `/tmp/before-fiscal-cleanup.dump`). Run `search-reindex --all` after such a cleanup.

## Notifications

Every notification is stored in the account and shown in the app: the header count refreshes every minute while the tab is open (`GET /v1/me/notifications/unread`), and `/cont/notificari` lists them. The `notify-email` job also emails each user one summary of their notifications that are unread, not yet emailed and at most 72 hours old. Users turn this off in `/cont` or with the link in every email (`/dezabonare`, a per-user token; nothing changes until the button on that page is pressed, so mail scanners cannot unsubscribe anyone).

- Without `SMTP_URL` the job is not scheduled and nothing is emailed; notifications stay in the app.
- Notifications are claimed (`sentAt`) before sending and released when sending fails, so they are retried on the next run. After 3 failed sends the run stops (the mail server is probably down); `notify.email_failed` WARN lines name the users.
- Reading a notification in the app before the next run means it is not emailed.

## Backups

The database is the only system of record. Redis (queue state) and Meilisearch (derived index) can be rebuilt.

```sh
# Daily logical backup (custom format, compressed)
docker compose exec -T postgres pg_dump -U lege -d lege -Fc > backups/lege-$(date +%F).dump
```

- Keep 7 daily, 4 weekly and 12 monthly copies off-host (object storage with versioning).
- Raw source documents make the database large: about 40 MB for 100 acts with full texts. Watch disk usage.
- For point-in-time recovery on a managed database, enable its PITR. Self-hosted: WAL archiving (e.g. pgBackRest) is the next step.

## Restore

```sh
docker compose up -d postgres
docker compose exec -T postgres createdb -U lege lege_restore
docker compose exec -T postgres pg_restore -U lege -d lege_restore --no-owner < backups/lege-YYYY-MM-DD.dump
# check row counts, then switch DATABASE_URL or rename databases
```

**Test a restore monthly:** restore into a scratch database, then compare `count(*)` of `LegalAct`, `LegalActVersion` and `RawSourceDocument` with production. A backup nobody has restored is not a backup.

`pg_restore` recreates the triggers, so restored data keeps its append-only protection.

## Security checklist (current state)

- Implemented: Zod validation on every input; Prisma parameterised queries (raw SQL only in tagged templates); helmet headers; `x-powered-by` off; per-IP rate limit (120/min); 100 kB JSON body limit; constant-time admin token comparison; audit log for admin actions; non-root container user.
- `pnpm audit` runs in CI.
- Sessions: magic-link sign-in, httpOnly SameSite=Lax cookie (Secure in production), hashes only in the database, CSRF header required on cookie-authenticated writes, 5 sign-in links per address per hour, assistant limited to 10 calls per minute per IP plus a daily fair-use quota (the service is free; there is one plan).
- The web app renders all legal text as text (no `dangerouslySetInnerHTML`).
- Not yet done: an external security review, CSP header on the web app, OAuth sign-in.

## Accounts and roles

Sign-in links are emailed through `SMTP_URL`. Without it the API logs the link; outside production it also returns it to the browser (development only). In production an empty `SMTP_URL` makes sign-in answer 503 `EMAIL_UNAVAILABLE`.

To give someone editor or admin rights, after they have signed in once:

```sql
UPDATE "User" SET role = 'EDITOR' WHERE email = 'person@example.ro';   -- review tasks, accept, corrections
UPDATE "User" SET role = 'ADMIN'  WHERE email = 'person@example.ro';   -- everything under /v1/admin
```

Role changes are not audited yet; do them by hand and note them.

## Assistant

Set `ANTHROPIC_API_KEY` on the API. The model is `claude-opus-5-5` with server-side refusal fallback. Each question is one `AIConversation` row with token counts (`promptTokens` includes cached input). Withheld answers: `SELECT id, messages->1->'problems' FROM "AIConversation" WHERE messages->1->>'status' = 'withheld'`. Review a sample of answers regularly; there is no automated evaluation yet.

## Search

The worker indexes changed acts every minute (`SEARCH_SYNC_ENABLED`). After restoring a database or changing index settings run `pnpm search:reindex --all`.
