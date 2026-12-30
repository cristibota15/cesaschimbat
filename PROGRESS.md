# Progress

## Ultimele modificări for all codes; portal volume (2026-12-30)

- `/fiscal` ("Acte noi", fiscal codes only) is now `/ultimele-modificari`: acts that change any of the codes, one entry per act, with the changed articles, a filter by code and a second list for interpretations and implementing acts. `/fiscal` redirects there. Acts that only mention a code are no longer listed; `/zile` has every act.
- The operator accepted the request volume (DATA_SOURCES.md). `daily-acts` reads 15 + 20 pages a run instead of 20 + 30, and `watch-sync` runs on Mondays on Vercel: about 1,100 requests a week instead of about 1,800. `daily-acts` now classifies the acts it reads.

## Ready for Vercel + Supabase + Cloudflare (2026-12-15)

- **API runs as one Vercel function** (`apps/api/api/index.js` → `dist/vercel.cjs`, a single esbuild bundle of `src/serverless.ts`, because Vercel cannot `require()` the ESM-only NestJS 12; `apps/api/vercel.json`); the long-running server shares the same setup (`src/bootstrap.ts`).
- **Redis and Meilisearch are optional.** Empty `REDIS_URL`/`MEILI_URL`: no queues (admin queueing answers 503 `QUEUES_DISABLED`), `/v1/search` answers 503 `SEARCH_DISABLED`, health reports them `disabled`. The site's search uses Postgres and is unaffected.
- **Cron routes replace the worker** there: `/v1/cron/{consolidated-sync,mo-latest,watch-sync,freshness}` behind `CRON_SECRET`, run the worker's jobs inline. Vercel Cron is UTC, so each is called at both possible UTC hours and runs only at its Romanian hour (6, 10, 14, 18 all year). Measured locally: consolidated sync 14 s without changes, Monitorul Oficial 1.4 s, the 5 daily searches 99 s.
- **Web → API token** (`WEB_API_TOKEN`, header `x-lege-web-token`): the site's own requests skip the per-IP limit, which had made pages fail with 500 under load. Crawl of all 1,802 article pages afterwards: 0 errors, every change has its marker, none over 2 s.
- **Instant refresh after a sync:** the API posts to the web's `/revalidate` (`REVALIDATE_SECRET`), which expires the cached API answers.
- **Supabase copy:** `scripts/supabase/copy-local-db.sh` (tested on an empty local database: 38 s, all 30 tables locked with RLS by `scripts/supabase/lockdown.sql`). Pool size per process: `DATABASE_POOL_MAX`.
- Tests: API 106 (8 new in `serverless.spec.ts`, on a second server set up as on Vercel), core 339 + 82, worker 29; lint and typecheck clean.

## Fiscal codes for accountants: consolidated forms, old against new (2026-12-15)

Owner's decision: the product is narrowed to Codul fiscal, its norms and Codul de procedură fiscală, for accountants first.

- **Consolidated forms** of the three codes are read from legislatie.just.ro at most four times a day (06, 10, 14, 18), one page per code (DATA_SOURCES.md §4, `packages/core/src/consolidated/`, worker job `consolidated-sync`). They are kept in their own tables, as an unofficial source (DATA_INTEGRITY.md R16).
- **Old against new:** for each provision, the page's last change note gives the date and the amending act. The text before that change comes from the preceding consolidation. Only the last change of each provision is shown. Results on 2026-12-15:

  | Code | Articles | Changes | Old text found | New provision | Not found |
  |---|---|---|---|---|---|
  | Codul fiscal (11.12.2026) | 654 | 1,881 | 1,083 | 706 | 92 |
  | Normele (31.03.2026) | 733 | 756 | 462 | 185 | 109 |
  | Codul de procedură fiscală (08.08.2026) | 415 | 813 | 376 | 410 | 27 |

  (Counts after reader version 6, which attaches each change note to the unit it names.)

- **Fixes after the first look (2026-12-15):**
  - A change note that follows the unit it names now belongs to that unit. Before, the norms said all of Titlul V pct. 9 was repealed, while only its alin. (4) was (`CONSOLIDATED_READER_VERSION` 3). The counts below grew: Codul fiscal to 1,925 changes, the norms to 743.
  - Long provisions are compared line by line first. A word diff over the 200,000-character CPF annex 1 blocked the API for over 3 minutes, and searches timed out behind it.
  - The text marks a changed provision "Aceasta este cea mai nouă versiune", in green, with a red link to the old version.
- **API:** `/v1/codes`, `/v1/codes/search`, `/v1/codes/:key`, `/v1/codes/:key/changes`, `/v1/codes/:key/articles/:articleKey`.
- **Web:**
  - New pages: `/cod/<key>` (contents by title and chapter), `/cod/<key>/articolul/<n>` (the text, with the old and new version of every changed provision) and `/cod/<key>/modificari` (changes by date).
  - The home page and search now cover only these codes and the acts that touch them.
- **Switched off:** user accounts and the AI assistant (`FEATURE_ACCOUNTS`, `FEATURE_ASSISTANT`; the routes answer 404). `/v1/acts` lists only fiscal acts (`CATALOG_SCOPE`). The dev database was cleared of 316 acts outside the scope (docs/OPERATIONS.md).
- **Tests:**
  - core unit tests (`consolidated.test.ts`): the parser, keys, notes and norms points;
  - core integration tests: sync, unchanged page, page budget, newer form;
  - API: `codes.spec.ts` and `features.spec.ts`, the latter on a second test server with the features off.

## Annexes that number their own articles (2026-12-15)

- ORDIN 1.069/2016 has articles 1–5, then a protocol in annex 3 numbered 1–12. The parser left the annex at "Articolul 6", because the number was past the act's last article. That rule exists for codes that place annexes between titles. As a result protocol articles 6–12 became articles of the order, and 1–5 were reported as unattributed.
- The parser now stays in the annex while its own numbering continues (`structure.ts`, `annexLastNumber`).
- STRUCTURE_UNATTRIBUTED_ARTICLES no longer counts headings inside annexes.
- DERIVATION_VERSION is 6. In the dev DB, ORDIN 1.069/2016 is now VERIFIED, and REQUIRES_REVIEW went from 37 to 12.
- The two unrelated HG 31/1991 and HG 31/1992 were not deleted. Derivation and LegalActVersion rows are append-only (DB triggers), so a delete needs an explicit decision.

## Records whose text is published under another record (2026-12-15)

- Some records on legislatie.just.ro hold only a header and end, after the Monitorul Oficial reference, with the heading of the record that holds the text:
  - Joint orders are published once, under one ministry's number. For example, ORDIN 966/2026 (MF) and 123/2026 (MAI) point to "ORDIN nr. 772 din 7 iulie 2026".
  - Laws approving a code point to the code: "COD FISCAL 08/09/2015", "COD PR FISCALA 20/07/2015", "CODUL MUNCII".
  - These records were CONTENT_STUB and stayed REQUIRES_REVIEW.
- Core changes:
  - `text/text-reference.ts` reads the pointer.
  - Such records now get CONTENT_IN_OTHER_RECORD (INFO, no review) instead of CONTENT_STUB.
  - `relations/text-record.ts` (`findTextRecord`) finds the record that holds the text. For an act pointer it matches type, number and date, preferring the same Monitorul Oficial issue. For a code pointer it matches type COD, the date and the name, with "PR" read as "procedura".
- `GET /v1/acts/:key` returns `textRecord`. The act page shows "Textul acestui act este publicat la …" with a link to that record and its verification badge.
- DERIVATION_VERSION is 4. In the dev DB, 11 records moved to VERIFIED and all of them resolve to the right record. Only HG 31/1991 ("Act în curs de procesare") and HG 31/1992 remain CONTENT_STUB.
- The API tests had the derivation version hard-coded as 2; they now use DERIVATION_VERSION.

## Quoted articles in amending acts (2026-12-15)

- Amending acts number their own articles in roman numerals ("Articolul I") or have one "Articol unic". An arabic "Articolul 29" after such a heading is text inserted into another act. The structure parser used to make it an article of the amending act, so "first article is 29, not 1" put acts such as OUG 52/2026 in review. Such headings now stay inside the current roman article (`packages/core/src/text/structure.ts`).
- STRUCTURE_PARAGRAPH_NUMBERING no longer reports roman or single articles, whose quoted "(1^1)" markers are never sequential.
- DERIVATION_VERSION is now 3, with the golden file updated. Reprocessing the dev DB re-derived 70 of 445 versions. OUG 52/2026 is now VERIFIED. 37 versions are still REQUIRES_REVIEW, for other reasons: unattributed headings, stubs, missing metadata.

## Versiune veche vs nouă for amending acts (2026-12-15)

- `core/src/amendments/instructions.ts` reads the instructions of an amending act ("La articolul 331, alineatul (6) se modifică și va avea următorul cuprins: …"): sections per amended act, numbered or unnumbered points, one-sentence instructions, superscript labels, plural lists and ranges. It was checked against all 41 amending acts in the dev database. `extractProvision` finds a paragraph, letter or point in a stored text, skipping references like "alin. (2)".
- `core/src/amendments/view.ts` builds the old text for each instruction from the latest earlier amending act in the database that wrote the provision (or the paragraph or article containing it), otherwise from the stored 2015 original. It always records which one was used. Amendments that are not in the database are not reflected, and the page says so. For the norms (numbered by points within titles) only the new text is shown.
- API `GET /v1/acts/:key/amendments` returns the changes with a word-level diff. The web page `/acte/<slug>/modificari` shows "Versiunea veche" (removed words in red) next to "Versiunea nouă" (added words in green), with the act, the Monitorul Oficial issue, links to legislatie.just.ro and verification badges. It is linked from `/fiscal`, from in-app notifications and from notification emails.
- Tests: `amendment-instructions.test.ts` against real excerpts (`fixtures/just-ro/2026-12-15/amending-excerpts.json`). Core unit: 315. Not covered by an integration test: `amendmentView` (checked by hand on OUG 52/2026, Legea 213/2026 and others in the dev database).

## Free for everybody, favorites, notifications in the app and by email, four Monitorul Oficial reads a day (2026-12-15)

Owner's decisions: at most four requests a day to monitoruloficial.ro; the service is free for everybody; users add acts to favorites and are notified when they change, in the app and by email.

- **Monitorul Oficial:** default `MO_LATEST_CRON` is `7 9,13,17,22 * * *`. The worker refuses a pattern with more than one minute and four hours (`atMostFourRunsADay` in `apps/worker/src/config.ts`). The scheduler is renamed `mo-latest`, and the old `mo-latest-hourly` is removed from Redis at start-up.
- **Free:** `plans.ts` has one plan ("Gratuit") with fair-use limits (assistant 5 questions a day, 1,000 saved items, 200 favorite acts). `planForUser` ignores `UserSubscription`. `/planuri` is now "Gratuit pentru toți", and `/cont` shows "Limite de utilizare".
- **Favorites:** following an act is shown as "Adaugă la favorite" (API unchanged: `/v1/me/alerts`). `/fiscal` has the button for each watched code, using the code or norms text record; following any record of a watched act gets its fiscal notifications.
- **In-app:** the header count refreshes every minute and when the tab becomes visible (`GET /v1/me/notifications/unread`), and announces new notifications to screen readers. `/cont/notificari` renders fiscal updates (kind, act, gazette) and Monitorul Oficial notices, not only new texts.
- **Email:** migration `20261215140000_notify_email` adds `User.emailNotifications` (default on), `User.unsubscribeToken` and an index on `Notification(sentAt, createdAt)`. `core/src/accounts/notification-email.ts` sends one summary per user (unread, not yet emailed, ≤ 72 h old), claims before sending, releases on failure, and stops after 3 failures. Worker job `notify-email` (every 15 min, only when `SMTP_URL` is set); CLI `pnpm notify:email [--dry-run]`. There is a toggle in `/cont` and an unsubscribe link in every email (`/dezabonare`, button-confirmed; `POST /v1/notifications/unsubscribe`). The privacy page mentions the emails.

| Suite | Result |
|---|---|
| `pnpm build`, `pnpm lint`, `pnpm typecheck` | pass |
| core unit | 304 (new: notification-email) |
| core integration | 75 (new: notification-email.test.ts) |
| worker unit / integration | 29 / 8 (new: MO cron limit, notify-email job) |
| API (Playwright) | 88 (new: email setting, unread count, unsubscribe) |

Not done: no email was sent through a real SMTP server (only a dry run, and nothing was pending in dev); the web e2e suite was not run; one-click unsubscribe (RFC 8058 `List-Unsubscribe-Post`) is not offered, only the link.

## Fiscal scope: watched acts and Monitorul Oficial updates (2026-12-15)

Scope decision: the accountants' acts come first. Civil and criminal codes are deferred (ROADMAP.md, "Product scope decision").

- **Watched acts** (`core/src/watch/scope.ts`): Codul fiscal (Legea nr. 227/2015), Normele metodologice (HG nr. 1/2016) and Codul de procedură fiscală (Legea nr. 207/2015). Each lists its own records (the enacting law and the separate code/norm text record) and the portal searches that find related acts.
- **Classifier** (`watch/classify.ts`): reads titles, and amending formulas in texts. Outputs AMENDS, REPEALS, IMPLEMENTS, INTERPRETS (CCR/ÎCCJ), CORRECTS, REPUBLISHES or MENTIONS, with confidence < 1 and the passage it was read from. It handles quoted titles ("… din OUG nr. 89/2025 pentru modificarea Legii nr. 227/2015" is only a mention), approval laws of amending ordinances, the norms' long name, and the 2003 codes. It is tested against 32 real titles reviewed by hand.
- **Storage:** migration `20261215090000_watch` adds `WatchMatch` and `MonitorulOficialNotice` (both derived, both rebuildable). Classification is checkpointed, takes the per-act lock and notifies followers (`watch.update`, `watch.mo_notice`) in the same transaction.
- **Monitorul Oficial:** an hourly home-page read (08–23), stored raw. A layout change fails loudly, a possible gap is logged, and Partea I bis is recognised from the issue number. Notices are linked to portal records by issue and act number.
- **Worker:** `watch-sync` (daily, queues normal ingest jobs with their own page cap), `mo-latest`, `watch-classify`, each behind its own flag (`FISCAL_WATCH_ENABLED`, `MO_LATEST_ENABLED`). CLI: `watch:seed`, `watch:sync`, `watch:classify`, `mo:latest`.
- **API** `GET /v1/watch/:scope`; **web** `/fiscal` with an act filter, mentions toggle, evidence, "Partea I bis" badge and notices.

**Live runs on the dev database (2026-12-15):** the seed read 60 records (55 new acts), and all three watched acts resolved. `watch:sync` read 44 pages in 2 minutes and imported 290 new acts. The classifier output was reviewed by hand twice, and the rule fixes that review prompted are in the code: decisions, quoted titles, the text formula and ASCII `\b` next to diacritics. The newest update found was OUG nr. 52/2026 (M. Of. 1019, 11.12.2026). One `mo:latest` run read 12 acts, none fiscal.

| Suite | Result |
|---|---|
| `pnpm build`, `pnpm lint`, `pnpm typecheck` | pass |
| core unit | 299 (new: watch-classify, watch-scope, mo-latest-acts) |
| core integration | 69 (15 new in watch.test.ts) |
| worker unit / integration | 27 / 7 |
| API (Playwright) | 85 |

Not done: the web e2e test added for `/fiscal` was not run (it needs imported data), the scheduled jobs have not yet run inside a worker process (only through the CLI), no tests cover the new worker processors, and the letter to R.A. Monitorul Oficial is not written.

## Phases 3–6 and Phase 2 items 6 and 8 (2026-12-06)

**Website (`apps/web`, Next.js 16, Romanian).** Home, search (articles or act titles, filters, highlighted matches), act list with filters, categories, recent texts, act page (provenance, verification status, version kind, open issues, table of contents, long acts split into pages, related acts), article page, versions, version reader, comparison, sign-in, account (profile, saved items, followed acts, plan, export, deletion), notifications, assistant, plans, sources, about, terms and privacy (both marked as drafts needing legal review), robots and sitemap (indexable acts only). Legal text is always rendered as text.

**Accounts.** Magic-link sign-in owned by the API, sessions as httpOnly cookies, CSRF header on cookie writes, roles on admin routes, bookmarks, followed acts, notifications written in the same transaction as the text change (source, accepted version, correction), GDPR export and deletion.

**Assistant.** Meilisearch article retrieval, then full text from Postgres; Claude (`claude-opus-5-5`, structured output, refusal fallback); server-side citation checks (R14); daily quota per plan; token accounting. Tested with a deterministic stub model only: no API key was available, so it has **not** been run against the real model.

**Plans.** Free and Pro with limits; prices null; billing off; no Stripe code.

**Phase 2.** Item 6: relationship hints from titles (R15); on the dev data, 42 hints, of which 10 are amendments, approvals, implementations or corrections, all checked by hand. Item 8: related records computed when read.

### Tests (run 2026-12-06, in sequence, all passing)

| Suite | Result |
|---|---|
| `pnpm build`, `pnpm lint`, `pnpm typecheck` | all packages, including web |
| Unit (`pnpm test`) | core 233, worker 27 |
| Integration (`pnpm test:integration`) | core 54, worker 7 |
| API Playwright (`@lege/api test:api`) | 85 |
| Web Playwright (`@lege/web test:e2e`, against the dev API) | 6 |

Not run: Docker image builds (`docker compose config` validates), the assistant against the real model, the web e2e suite in CI (it needs imported data, so it is not in `ci.yml`).

## Phase 2: Synchronization and integrity (started 2026-12-06)

| # | Item | State |
|---|---|---|
| 1 | Derivation versioning and reprocess job | **Done** |
| 2 | Measure discovery cost | **Measured once**; a repeat is needed to test tail-append |
| 3 | Letter to the portal operator | Draft removed from the repository (owner, 2026-12-16); sending stays the owner's call |
| 4 | Scheduled jobs | Blocked on 2 and 3 |
| 5 | Consolidated-text source | Needs a product decision |
| 6, 8 | Amendment hints, duplicate linking | Not started |
| 7 | Review workflow API | **Done** |

### 1. Derivations (DATA_INTEGRITY.md R12a)

- New `Derivation` table: the parser's reading of a version (articles, issues, derived metadata, status), with `parserVersion`, `checkedParserVersion` and an output hash. Migration `20261206180000_derivations` backfills one `parserVersion 1` derivation per existing version.
- New database triggers: derivation output is immutable and cannot be deleted, `checkedParserVersion` only increases, and article versions and `currentDerivationId` must belong to the same text.
- `reprocessDerivations` rebuilds from stored raw records, with no source requests. Entry points: `pnpm reprocess [--dry-run] [--act …] [--limit N]`, `POST /v1/admin/reprocess` (audited, maintenance queue). The admin overview shows how many versions are outdated.
- Golden test: 38 real records, pinned to `DERIVATION_VERSION` 2.
- Public reads (table of contents, articles, open issues) now come from the current derivation. Act detail shows which parser version produced them.
- Fixed along the way:
  - `POST /v1/admin/import-jobs/:id/retry` restarted from page 1 instead of resuming from the checkpoint. The processor resumed only when `attemptsMade > 0`, which is never true for a new queue job.
  - `pnpm db:seed` failed unless `DATABASE_URL` was exported.
  - Parallel queries inside interactive transactions, which are deprecated in pg 8 and fail in pg 9.

**Dev database:** the migration was applied. A dry run found 0 differences in 100 versions / 27,419 articles; this data was imported with the same parser, so that is the expected result and confirms the rebuild is deterministic. The real run then created 100 derivations in about 13 s and left statuses unchanged (82 / 15 / 3). A second run found nothing to do.

**Tests (run 2026-12-06, all passing):**

| Suite | Result |
|---|---|
| core unit | 215 |
| core integration | 27 (13 new: reprocess and derivation triggers) |
| worker unit | 27 |
| worker integration | 7 |
| API (Playwright) | 38 |

Build, lint and typecheck pass. A mutation check (disabling the identical-output branch) made the matching test fail, as intended.

### 7. Review workflow (DATA_INTEGRITY.md R3, R13)

- **Close tasks:** resolve or dismiss a review task with a required note and reviewer name. Two reviewers cannot both close the same task.
- **Accept a version:** make any stored version current (held-back new texts, rollbacks). Its status is recomputed from its own checks. It is refused when the version's derivation is from an older parser.
- **Manual corrections:** exact find/replace edits against the current text (`GET …/source-text` gives that text). They create a `MANUAL_CORRECTION` version that is never VERIFIED or indexable.
- **Ingest changes:**
  - The source re-sending a corrected text is *unchanged*, not a conflict.
  - A new source text replaces a correction and opens a `CONTENT_CHANGED` task.
  - Reprocess rebuilds corrections from their base's source record plus their own text.
- **Database:** migration `20261206200000_review_workflow`. Correction columns are immutable, and a trigger enforces that every correction names its base, edits, reason and author.
- **Audit:** every action takes the act lock and writes its `AuditLog` row in the same transaction.

Tests, run 2026-12-06, all passing:

| Suite | Result |
|---|---|
| core unit | 215 |
| core integration | 41 (14 new) |
| worker unit | 27 |
| worker integration | 7 |
| API (Playwright) | 66 (28 new), passing twice in a row |

Build, lint and typecheck pass. Mutation checks, each restored afterwards:
- Disabling the "corrected text is unchanged" branch failed 2 tests.
- Removing the correction kind override failed the reprocess test.

### 2. Discovery cost (live, 20 requests, ≥ 2 s apart)

`SearchAn=2026` gives 7,430 records (743 pages of 10). A full pass of the year is about 25 minutes and about 120 MB. Pages are random-access. Ordering is only roughly by `DataVigoare`. The newest record seen was dated 2026-11-24. Details and the open hypothesis: DATA_SOURCES.md §1. Raw summary: `docs/source-captures/just-ro-2026-12-06/discovery-2026.json`.

## Phase 1: Foundation and real ingestion (2026-12-06)

Status: **done**, with the limitations listed below. Everything marked "verified" was run on 2026-12-06 against the local Docker stack and, where stated, the live source.

### Acceptance criteria

| Criterion | Result |
|---|---|
| Infrastructure starts | `pnpm infra:up`: Postgres 18 + pgvector 0.8.7, Redis 8.6, Meilisearch 1.59. The `app` profile (migrate, api, worker) was built and ran healthy in containers. |
| Migrations | 3 migrations apply cleanly to an empty database (also in CI and in the `lege_test` setup). They include the `vector` extension and the append-only triggers. |
| Provider abstraction | `LegislativeProvider` with declared capabilities. `JustRoSoapProvider` is real; `FixtureSoapProvider` replays captured responses and is never authoritative. |
| Real requests | GetToken and Search against `legislatie.just.ro/apiws/FreeWebService.svc/SOAP`, with an honest User-Agent. Findings are in DATA_SOURCES.md. |
| At least one real act imported | 100 acts from 10 bounded searches (1 page each), listed below. |
| Raw responses preserved | 110 `RawSourceDocument` rows (10 search pages + 100 act records), each with its SHA-256. Postgres triggers reject UPDATE and DELETE. |
| Normalized data stored | Acts, versions, articles and article versions: 100 / 100 / 27,419 / 27,419. |
| Idempotent | Repeating the "Codul muncii" import gave `actsCreated 0, versionsCreated 0, unchanged 10`. |
| Change detection | Covered by integration tests: new version, unchanged, conflicting sources, suspicious shrinkage → review task (DATA_INTEGRITY.md R7–R11). Not yet observed on live data, because the source has not changed an imported act since the import. |
| Failures recorded | Page failures and record failures are stored as raw + `ValidationError` + `ReviewTask` + `SyncLog` + job counters. Exhausted queue jobs go to `ingest-dead-letter`. Covered by tests. |
| Tests executed | See below. |
| Setup documented | README.md, docs/OPERATIONS.md. |
| Limitations documented | DATA_SOURCES.md and the list below. |

### Tests (run on 2026-12-06, all passing)

| Suite | Command | Result |
|---|---|---|
| core unit | `pnpm test` | 206 passed |
| worker unit | `pnpm test` | 11 passed |
| core integration (real Postgres) | `pnpm test:integration` | 14 passed |
| worker integration (Postgres + Redis + BullMQ) | `pnpm test:integration` | 4 passed |
| API (Playwright, built Nest app on port 4100) | `pnpm --filter @lege/api test:api` | 28 passed |
| live source | `LIVE_SOURCE_TESTS=1 … --project live` | 2 passed earlier on 2026-12-06. Skipped by default and in CI (it runs from a manual/weekly workflow). |

`pnpm build`, `pnpm lint` and `pnpm typecheck` pass.

Fixtures: 3 real responses captured from the source on 2026-12-06, plus 1 third-party capture (provenance and hashes in the fixture folders). Test-only synthetic data is generated in code and named `synthetic*`.

### Real import (dev database, current parser)

Queries, 1 page (10 records) each: Codul muncii, Codul civil, Codul penal, Codul fiscal, Codul de procedură civilă, Codul de procedură penală, Legea 31/1990, "autorizarea executării construcțiilor" (Legea 50/1991), Legea 350/2001, Legea 53/2003.

- 10 jobs SUCCEEDED, 100 records, 0 failed records.
- Validation status: 82 VERIFIED, 15 REQUIRES_REVIEW, 3 FAILED_VALIDATION.
- Version kinds: 89 ORIGINAL, 10 REPUBLICATION, 1 CONSOLIDATED.
- Examples: Codul civil 2009 (2,664 articles, VERIFIED), Codul fiscal 2015 (503, VERIFIED), Codul de procedură civilă 2010 (1,134, VERIFIED), Codul muncii, republished text (284, VERIFIED), Legea 31/1990 (225, REQUIRES_REVIEW).
- `legea-53-2003` holds 0 articles: the source record for the law is a 168-character stub, and the code's text sits in a separate record ("CODUL MUNCII"). The record is flagged `CONTENT_STUB`, not hidden.
- FAILED_VALIDATION (Codul civil 1864, one Codul penal record) comes from duplicate or out-of-order article numbers in the source text. These acts are stored but need review before they are shown as reliable.

Most common rule hits: `STRUCTURE_PARAGRAPH_NUMBERING` (INFO, 221), `SOURCE_ENCODING_LOSS` (46 INFO + 2 WARNING), `STRUCTURE_ARTICLE_GAP` (INFO, 28), `CONTENT_STUB` (6).

### Limitations and open items

1. **No consolidated texts from the API.** It returns texts as published (original or republication). Showing "the law in force today" needs another source or a decision. See ROADMAP Phase 2, item 5.
2. **Reuse volume is not confirmed.** The portal's terms allow reuse of legal texts but publish no API volume limits. Scheduled sync stays off (`SYNC_SCHEDULES_ENABLED=false`) and jobs are capped at 5 pages until the operator answers.
3. **Discovery cost:** measured in Phase 2: 743 requests for a full pass of 2026.
4. ~~Derived data is not versioned yet.~~ Fixed in Phase 2, item 1 (derivations and reprocess job).
5. **The source drops ș/ț in issuer names** (`?`). It is repaired only when the same word appears intact in the text; otherwise it is flagged.
6. **`JUST_RO_USER_AGENT` contains a placeholder contact** (`set-an-operator-email`). Put a real address in it before any non-local use.
7. **Not built yet:** web UI, Meilisearch indexer, user accounts, AI assistant, billing (Phases 3–6). The admin API uses a single bearer token until Phase 4.
8. The live-source tests do not run in CI on every push, on purpose (to avoid load on the source).

### Next

ROADMAP.md Phase 2, starting with the derivation version and the reprocess job.
