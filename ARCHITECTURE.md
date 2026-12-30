# Architecture

## Layout

```
apps/
  api/       NestJS HTTP API: public read endpoints, admin endpoints, health
  worker/    BullMQ worker (ingest + maintenance queues) and the operator CLI
packages/
  db/        Prisma schema, migrations, generated client (Postgres + pgvector)
  core/      Domain logic with no framework dependency: providers, parsing,
             normalization, validation, ingestion
docker/      Container image used by api, worker and migrate
docs/        Operations guide, captured source contracts
```

`core` holds everything that decides what data is correct. The apps are thin shells around it: the API reads and queues work, the worker runs `core` functions. This keeps the rules testable without HTTP or queues, and lets a future process (the Phase 3 web app, a reprocess job) reuse them unchanged.

## Ingestion flow

```
provider.searchPage(query, page)                 core/providers/*
  ├─ HTTP: timeout, retry with jittered backoff, min-interval rate limit, typed errors
  └─ returns records + the raw body
runSearchImport                                  core/ingest/import-runner.ts
  ├─ store SEARCH_RESPONSE raw (dedup by SHA-256)
  ├─ for each unparseable record: store raw, ValidationError, ReviewTask
  ├─ for each record: ingestRecord
  │    ├─ store ACT_RECORD raw (outside the transaction, so it survives failures)
  │    ├─ deriveRecord: normalize → validate → output hash     (pure, core/derive)
  │    └─ transaction + advisory lock per act:
  │         new act | unchanged | new version | conflict  (DATA_INTEGRITY.md R7–R11)
  │         new versions get a Derivation (articles, issues) via writeDerivation
  ├─ advance SyncCheckpoint, update ImportJob counters, SyncLog
  └─ on page failure: record raw + error, mark source availability, rethrow
```

Reprocessing (DATA_INTEGRITY.md R12a) reuses the same pieces without a provider:

```
reprocessDerivations                             core/derive/reprocess.ts
  versions whose current derivation's checkedParserVersion < DERIVATION_VERSION
  for each (act lock, one transaction per version):
    stored ACT_RECORD → parseLegiFragment → deriveRecord
    text hash / kind differ → DERIVATION_MISMATCH task, nothing written
    same output hash        → bump checkedParserVersion
    otherwise               → writeDerivation, status, act metadata, review tasks
```

Queue semantics (worker):

- `ingest` runs at concurrency 1, with a BullMQ limiter of one job start per `JUST_RO_MIN_INTERVAL_MS`, 4 attempts and exponential backoff from 60 s.
- Non-retryable source errors (403, SOAP fault, format change) become `UnrecoverableError`, so a ban is not hammered.
- A job that exhausts its attempts is copied to `ingest-dead-letter` with context, and its ImportJob gets a `job.dead_lettered` log.
- Retries call `runSearchImport` with `resume: true`, so they continue from the checkpoint.

## Watched acts

```
core/src/watch/scope.ts       curated acts per scope ("fiscal"): own records, name patterns, daily searches
core/src/watch/classify.ts    pure: title or amending formula → AMENDS | REPEALS | IMPLEMENTS | INTERPRETS | CORRECTS | REPUBLISHES | MENTIONS
core/src/watch/watch-store.ts classifyWatchedActs (checkpointed, per-act lock, notifies in the same transaction)
                              runMoLatestCheck (monitoruloficial.ro home page → MonitorulOficialNotice), linkMoNotices
worker: watch-sync (daily) queues ordinary ingest jobs with params.watch; each runs classification afterwards
        mo-latest (4 a day, enforced in config) ; watch-classify (manual) ; notify-email (every 15 min, needs SMTP)
api:    GET /v1/watch/:scope      web: /ultimele-modificari (both scopes)
```

`WatchMatch` and notices are derived data: they can be deleted and rebuilt from stored acts (`watch:classify --all`), and they never change a text. Classification never reaches 1.0 confidence. It is tested against real titles reviewed by hand (`test/fixtures/just-ro/2026-12-15/watch-titles.json`).

## Provider abstraction

`LegislativeProvider` (`core/src/providers/types.ts`) declares `capabilities`. Callers must check them: `assertCapability`. `JustRoSoapProvider` declares only `search` and `search.fullText`, because the API has nothing else (see DATA_SOURCES.md). `FixtureSoapProvider` replays stored responses through the real parser for tests. It is non-authoritative by construction, so its data can never reach VERIFIED.

New sources (Consiliul Legislativ, Monitorul Oficial metadata, EUR-Lex) are added as further providers. Cross-source reconciliation goes through `ReviewTask(CONFLICTING_SOURCES)` and is never resolved silently.

## Decisions

| Decision | Why |
|---|---|
| Modular monolith: one API, one worker, shared `core` | Small team, affordable hosting. Ingestion load is bounded by the source's rate, not by our CPU. |
| Hand-written SOAP envelopes, `fast-xml-parser` | Two operations; every byte sent and received is visible and testable. No WSDL code generation. |
| Raw fragment per record, matched by regex and checked against parsed count | Lets each act link to its exact source bytes. A count mismatch fails the page rather than mislinking. |
| Append-only enforced by Postgres triggers | Application bugs or manual SQL cannot rewrite history. |
| Prisma 7 with `@prisma/adapter-pg`, CommonJS output | Current stable Prisma. CJS keeps NestJS decorators simple. |
| TypeScript 6.0 | Version the NestJS 12 CLI targets. typescript-eslint supports < 6.1. |
| Admin API: bearer token or a session user with a role | The token serves scripts and CI (it must name a `reviewer`); people sign in and act as themselves (`user:<email>` in the audit log). |
| Sign-in owned by the API (magic links), not Auth.js | Auth.js v5 is still beta. The API already owns users; one-time tokens and sessions are stored as SHA-256 hashes, the session is an httpOnly SameSite=Lax cookie, and every cookie-authenticated write needs the `x-lege-csrf` header (a custom header a cross-site form cannot send). The web app calls the API through a same-origin rewrite (`/api/*`). |
| Assistant answers only from retrieved article texts, checked after generation | The model returns `{status, answer, citations[{source, quote}]}`; the server accepts it only if every citation names a source it sent and quotes it verbatim. Anything else is withheld, never "repaired". |
| Relationship hints from titles, resolved when read | Titles give useful but unreliable links. They are stored as `TEXT_PARSER` with confidence < 1, linked only when exactly one act matches, and never change text. |
| Article segmentation is conservative | A block becomes an article only after an explicit heading. Repeats are kept as `n#2`, quotations in court decisions are not articles, and annexes end only when numbering continues. Wrong structure is worse than missing structure. |
| Corrections as exact find/replace edits, not whole texts | Bodies stay within the 100 kB API limit (codes are over 1 MB). Each edit must match exactly once, so its intent is unambiguous, and the stored edits show precisely what a person changed. |
| Derivations separate from versions | Source text (a version) and our reading of it (articles, metadata, issues) change for different reasons. Keeping both append-only lets a parser fix apply to old data without rewriting history. |
| `ImportJob` row in Postgres plus a BullMQ job | Redis holds execution state. Postgres holds the audit trail that must survive Redis loss. |

## Versions

pnpm 12.26, Turborepo 2.11, Node 24 (container) / ≥ 22.12, TypeScript 6.0, Prisma 7.10.1, NestJS 12.6, BullMQ 6.7, ioredis 6.1, Zod 4.6, Vitest 5.1, Playwright 1.65, PostgreSQL 18 + pgvector 0.8.7, Redis 8.6, Meilisearch 1.59.

Next.js 16.5 (App Router), React 19.3, meilisearch-js 0.63, @anthropic-ai/sdk 1.17 (model `claude-opus-5-5`), nodemailer 10.

Not in the repo: billing (the service is free, owner's decision 2026-12-15; the dormant `UserSubscription` table is ignored), embeddings.

## Internationalisation

Code, identifiers and docs are English. User-facing strings (Phase 3+) will live in message catalogues keyed by locale, Romanian first. Act types are stored as enums plus the source's raw label, so other jurisdictions add enum values and providers without schema changes to existing rows.
