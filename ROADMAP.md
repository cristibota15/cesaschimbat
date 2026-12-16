# Roadmap

Each milestone ends with tests, lint and typecheck passing, and PROGRESS.md updated.

## Phase 1: Foundation and real ingestion ✅ (2026-12-06)

Details in PROGRESS.md.

## Product scope decision (2026-12-15)

Start with what accountants use, and add the civil and criminal codes later:

- **Now (scope `fiscal`):** Codul fiscal (Legea nr. 227/2015), its methodological norms (HG nr. 1/2016) and Codul de procedură fiscală (Legea nr. 207/2015). Updates come from Monitorul Oficial Partea I and Partea I bis, through a daily legislatie.just.ro watch and four reads a day of the monitoruloficial.ro home page. Both are on, by the owner's decision, before the operators have answered. The service is free for everybody; users add acts to favorites and are notified in the app and by email. See PROGRESS.md.
- **Later:** a `civil` scope (Codul civil, Codul de procedură civilă) and a `penal` scope (Codul penal, Codul de procedură penală). Each needs an entry in `core/src/watch/scope.ts`, its searches measured, its titles reviewed into a fixture, and a page. The rest is shared.
- **Candidates for the fiscal scope:** Legea contabilității nr. 82/1991, OMFP nr. 1802/2014 (published in M. Of. Partea I bis), Codul muncii for payroll.

## Phase 2: Synchronization and integrity

Ordered by dependency:

1. ✅ **Derivation versioning and reprocess job.** Rebuild article segmentation, metadata and issues from stored raw documents with the current parser, without refetching or touching source text (DATA_INTEGRITY.md R12a).
2. ◐ **Measure discovery cost.** Measured 2026-12-06 with a 20-request binary search: 7,430 records for 2026, so a full year pass is 743 requests (~25 min). Still to do: repeat it a few days later to test whether new records only append at the end (DATA_SOURCES.md §1, "What this means for synchronization").
3. **Write to the portal operator** (Ministry of Justice) about intended volume. Record the answer in `LegislativeSource.reuseTermsNote` / `reuseTermsConfirmedAt`.
4. **Scheduled jobs.** ◐ The fiscal watch and the MO home-page read are on (2026-12-15, owner's decision). The rest stays off until (2) and (3): new-act discovery, re-check of followed/high-priority acts, weekly reconciliation, source availability (already implemented), freshness (already implemented).
5. **Consolidated-text source decision.** Evaluate Consiliul Legislativ (clr.ro) and the portal's "Forma consolidată" pages. Needs a product decision (DATA_SOURCES.md §3–4).
6. ✅ **Amendment relationships from titles** ("pentru modificarea … Legii nr. 53/2003"), stored as `LegislativeRelationship` with `TEXT_PARSER` detection and confidence < 1. Hints only, never applied to text.
7. ✅ **Review workflow API**: resolve or dismiss tasks, accept a stored version as current, create manual corrections (DATA_INTEGRITY.md R3, R13). Everything audited.
8. ✅ **Cross-record duplicate linking** (code text vs enacting law): computed when read (`GET /v1/acts/:key/related`), from same number and year, the law named in a code record's title, and identical current text. Nothing is merged.

## Phase 3: Public website and search ✅ (2026-12-06)

Next.js App Router app (`apps/web`) and a Meilisearch indexer (article-level documents, Romanian diacritic folding, typo tolerance, filters by type/status/date/authority).

Pages: act, article, versions, comparison (word diff between stored versions), latest changes, categories, legal pages.

Every page shows the version kind ("text publicat în Monitorul Oficial", "republicare", "formă consolidată neoficială"), the last verification date and the source link. SEO: canonical URL per act; historical versions `noindex` with a canonical to the act; only `isIndexable` acts in sitemaps.

## Phase 4: Users ✅ (2026-12-06)

Email magic-link sign-in owned by the API (no Auth.js: v5 is still beta, see ARCHITECTURE.md), roles USER/EDITOR/ADMIN on admin routes next to the token, bookmarks, alerts on followed acts (a notification is written in the same transaction that makes a new text current), GDPR export and deletion. Email delivery of notifications added 2026-12-15 (one summary per user, opt-out in the account and by link). Not done: OAuth providers.

## Phase 5: AI assistant ◐ (2026-12-06)

Done: retrieval from the Meilisearch article index (full stored text read back from Postgres, stale hits dropped), Claude with structured output, server-side citation checks (source must be one sent, quote must occur verbatim in it, every [n] marker must resolve; otherwise the answer is withheld and kept for review), nonce-delimited sources against prompt injection, per-plan daily quota, token accounting in `AIConversation`. Not done: embeddings and hybrid retrieval, a date ("as of") filter, an evaluation set of real questions. Never tried against the real model in this repo (no API key in development): run it with a key and review answers before opening it to users.

Original plan: article-level chunks with embeddings (pgvector), hybrid retrieval (Meilisearch + vectors), date filter, and citation validation against stored `ArticleVersion` rows (an answer citing an article that is not in the retrieved set is rejected). Prompt-injection guard: retrieved text goes in as quoted data. Provider abstraction, usage limits, token accounting.

## Phase 6: Production (no monetization) ◐

**Decision (2026-12-15):** the service is free for everybody. There is one plan with fair-use limits; nothing is sold and no billing will be built unless this is reversed. The assistant keeps a daily limit because each question has a model cost.


Done: one free plan and its fair-use limits in `packages/core/src/plans/plans.ts` (assistant questions per day, bookmarks, favorite acts), `GET /v1/plans`, `GET /v1/me/plan`. To do: security review, load test, monitoring.

Original plan: entitlements configured per plan (no hardcoded prices), Stripe behind a feature flag (off), security review, load test, backups and monitoring (see docs/OPERATIONS.md).
