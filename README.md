# lege-update

Romanian legislation platform. **Phase 1 status:** ingestion from the official Portal Legislativ API, versioned storage, validation, worker, read and admin API. There is no web UI yet; see ROADMAP.md.

| Document | Content |
|---|---|
| [DATA_SOURCES.md](DATA_SOURCES.md) | What the official API does and does not provide, verified by real requests |
| [DATA_INTEGRITY.md](DATA_INTEGRITY.md) | Storage, versioning and validation rules |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Structure and decisions |
| [ROADMAP.md](ROADMAP.md) / [PROGRESS.md](PROGRESS.md) | Plan and status |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Deployment, backups, recovery |

## Requirements

Node ≥ 22.12, pnpm 12 (`npm i -g pnpm@12.26.0`), Docker with Compose v2.

## Setup

```sh
cp .env.example .env
# Set ADMIN_API_TOKEN (openssl rand -hex 32) and put a real contact in JUST_RO_USER_AGENT.
pnpm install
pnpm infra:up            # Postgres 18 + pgvector (host port 5433), Redis, Meilisearch
pnpm build
pnpm db:migrate
```

## Running

```sh
pnpm --filter @lege/api dev       # http://localhost:4000
pnpm --filter @lege/worker dev    # consumes the ingest and maintenance queues, keeps the search index in sync
pnpm --filter @lege/web dev       # http://localhost:3000 (Romanian public site; needs the API)
pnpm search:reindex --all         # first time: build the Meilisearch indexes from Postgres
pnpm relations:rebuild            # recompute relationship hints from act titles
pnpm watch:seed && pnpm watch:sync # fiscal scope: watched acts and their updates (docs/OPERATIONS.md)
pnpm notify:email --dry-run       # notification emails that would be sent (sending needs SMTP_URL)
```

Or everything in containers:

```sh
docker compose --profile app up -d --build
```

## Getting data

```sh
pnpm source:probe                                         # GetToken + one Search; records source availability
pnpm import:search --title "Codul muncii" --max-pages 1   # targeted import from legislatie.just.ro
pnpm import:fixture                                       # offline: third-party captured response (never VERIFIED)
pnpm reprocess --dry-run                                  # after a parser change: what would change (database only)
pnpm reprocess [--act legea-31-1990] [--limit 500]         # rebuild articles/metadata/issues from stored raw records
```

Through the API (queued, audited):

```sh
curl -X POST localhost:4000/v1/admin/sync \
  -H "Authorization: Bearer $ADMIN_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"query":{"number":53,"year":2003},"maxPages":1}'
```

`--max-pages` is capped by `JUST_RO_MAX_PAGES_PER_JOB` (default 5). Do not raise it for bulk imports until the source operator has confirmed volume limits (DATA_SOURCES.md, "Reuse conditions").

## API

| Endpoint | |
|---|---|
| `GET /health`, `GET /health/live` | readiness (DB, Redis, Meilisearch) / liveness |
| `GET /v1/acts?q=&type=&number=&year=&page=&pageSize=` | list |
| `GET /v1/acts/:slugOrId` | metadata, publication, current version, table of contents, open issues |
| `GET /v1/acts/:slugOrId/versions[/:sequence]` | version history / full text of one version |
| `GET /v1/acts/:slugOrId/articles/:key` | one article of the current version (`17`, `17^1`, `UNIC`) |
| `GET /v1/acts/:slugOrId/document[?version=]` | a version laid out for reading (divisions, articles, annexes) |
| `GET /v1/acts/:slugOrId/compare?from=&to=` | block and word diff between two stored versions |
| `GET /v1/watch/fiscal?watch=&kinds=` | updates to the watched fiscal acts (amendments, norms, decisions) and same-day Monitorul Oficial notices |
| `GET /v1/acts/:slugOrId/related` | relationship hints (from titles, confidence < 1) and other records of the same act |
| `GET /v1/search?q=&scope=acts\|articles&type=&year=&status=&actId=` | Meilisearch; matches marked with \u0001…\u0002 |
| `GET /v1/changes`, `GET /v1/stats`, `GET /v1/plans` | latest stored texts, catalogue counts, the free plan's fair-use limits |
| `POST /v1/auth/request-link` `{email}` · `POST /v1/auth/verify` `{token}` · `POST /v1/auth/logout` | magic-link sign-in; session cookie `lege_session` |
| `GET/PATCH/DELETE /v1/me`, `GET /v1/me/export`, `GET /v1/me/plan` | profile (`name`, `emailNotifications`), GDPR export and deletion (`{confirm:"STERGE"}`), limits and usage |
| `GET/PUT /v1/me/bookmarks`, `DELETE /v1/me/bookmarks/:id` | saved acts and articles |
| `GET /v1/me/alerts`, `PUT/DELETE /v1/me/alerts/:actId` | favorite acts (notified when they change) |
| `GET /v1/me/notifications`, `GET /v1/me/notifications/unread`, `POST /v1/me/notifications/read` | notifications: new texts, fiscal updates, Monitorul Oficial notices |
| `POST /v1/notifications/unsubscribe` `{token}` | the unsubscribe link in notification emails (no sign-in) |
| `POST /v1/assistant/ask` `{question, actId?}`, `GET /v1/assistant/history` | grounded answers with verified citations (signed in) |
| `GET /v1/admin/overview` | counts, statuses, sources, queue |
| `GET /v1/admin/import-jobs[/:id/logs]`, `GET /v1/admin/review-tasks` | |
| `POST /v1/admin/sync`, `POST /v1/admin/import-jobs/:id/retry` | queue work (audited) |
| `POST /v1/admin/reprocess` `{actIds?, limit?, dryRun?}` | queue a rebuild of derived data (audited, database only) |
| `GET /v1/admin/review-tasks/:id` | task with the act and the versions it refers to |
| `POST /v1/admin/review-tasks/:id/resolve` · `/dismiss` `{note, reviewer?}` | close a task |
| `GET /v1/admin/acts/:id/versions/:sequence/source-text` | exact stored text (what corrections edit) |
| `POST /v1/admin/acts/:id/versions/:sequence/accept` `{note, reviewer?, reviewTaskId?}` | make a version current |
| `POST /v1/admin/acts/:id/corrections` `{edits:[{find,replace}], reason, reviewer?, reviewTaskId?}` | manual correction (R3) |

Every POST, PUT, PATCH and DELETE made with the session cookie must send `x-lege-csrf: 1`. Admin routes accept the bearer token (then `reviewer` is required, since a shared token names nobody) or a signed-in user with role ADMIN (review routes: ADMIN or EDITOR).

## Tests

```sh
pnpm test                      # unit tests (no services needed)
pnpm test:integration          # needs pnpm infra:up; uses the lege_test database
pnpm --filter @lege/api test:api   # Playwright API tests (build first); uses search indexes prefixed test_ and a stub assistant model
pnpm --filter @lege/web test:e2e   # browser tests: build the web app, run the API on :4000 with Codul muncii imported
LIVE_SOURCE_TESTS=1 JUST_RO_USER_AGENT="…" pnpm --filter @lege/core exec vitest run --project live
```

Integration and Playwright tests share `lege_test` and reset it. Run them one after the other.

The golden test pins the parser's output for the real captured records. When a parser change makes it fail on purpose: bump `DERIVATION_VERSION` in `packages/core/src/derive/derive.ts`, run `UPDATE_DERIVATION_GOLDEN=1 pnpm --filter @lege/core test`, and after deploying run `pnpm reprocess` (docs/OPERATIONS.md).
