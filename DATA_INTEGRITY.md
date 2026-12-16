# Data integrity rules

These rules are enforced in code and, where noted, by the database. Each one lists where it is implemented and which test covers it.

## Storage

**R1. Raw payloads are append-only.**
Every response is stored in `RawSourceDocument` before parsing: whole search pages (`SEARCH_RESPONSE`) and each record's own XML fragment (`ACT_RECORD`). A Postgres trigger rejects UPDATE of payload columns and any DELETE. Only `parseStatus` and `parseError` may change.
Code: `packages/core/src/ingest/raw-store.ts`, migration `…_init`. Test: `database-level integrity`.

**R2. Version text is immutable.**
`LegalActVersion` content columns (`originalContent`, `normalizedContent`, hashes, `kind`, `title`, `sequence`, raw link, `fetchedAt`) cannot be updated, and rows cannot be deleted. `ArticleVersion` rows cannot be updated or deleted at all. Changed text always means a new version.
Same trigger migration and test.

**R3. Manual corrections never overwrite source data.**
A correction is a new `LegalActVersion` with `kind = MANUAL_CORRECTION` that becomes current:
- **The correction:** it records the version it corrects (`basedOnVersionId`), the exact edits (`correctionEdits`: find/replace pairs against that version's `originalContent`, each `find` occurring exactly once), the reason, and who made it. There is also an `AuditLog` entry. A trigger refuses a correction missing any of these, a base from another act, or correction data on a non-correction. These columns are immutable like the text.
- **Its status:** it never becomes VERIFIED and is never indexable, because its text is not what the source returned. Its metadata comes from the source record of the version it corrects.
- **When the source re-sends the corrected text:** that counts as *unchanged*, not as a conflict (R11).
- **When the source publishes a new text:** the new text becomes current as usual, and a `CONTENT_CHANGED` task asks whether the correction is still needed.

Code: `packages/core/src/review/review.ts`. Tests: `review.test.ts`.

**R4. Identity is (source, source identifier), never number/year.**
Unique key: `LegalAct(sourceId, sourceIdentifier)`. Real data: number 53 / year 2003 matches seven different acts.
Test: `import of the captured real response`.

**R5. Three separate time axes.**
- Publication: `publicationDate`, `OfficialPublication`.
- Legal effect: `entryIntoForceDate`, `LegalActVersion.validFrom/validTo`, `repealDate`.
- System time: `firstDiscoveredAt`, `fetchedAt`, `lastFetchedAt`, `lastVerifiedAt`.

`DataVigoare` becomes the act's `entryIntoForceDate` only for ORIGINAL texts. For republications and consolidations it is the version's `validFrom`. The raw string is always kept in `sourceEffectiveDate`.
Test: `dates for republished texts`.

**R6. Every text says what it is.**
`VersionKind`: ORIGINAL, REPUBLICATION, CONSOLIDATED (only when the source says so), CORRECTION, MANUAL_CORRECTION, SOURCE_CURRENT_TEXT (source does not say). We never label a text as consolidated or "in force" by inference. `LegalAct.status` stays UNKNOWN until an authoritative source states it.

## Ingestion

**R7. Idempotent.**
Re-ingesting identical content changes only `lastFetchedAt` / `lastVerifiedAt`. Change detection compares the SHA-256 of the normalized text. A per-act Postgres advisory lock serialises concurrent ingestion of the same act.
Tests: `is idempotent`; also verified live, where a second import of 10 real records reported 10 unchanged and no new rows.

**R8. Nothing is dropped silently.**
- A record that cannot be parsed is stored raw with `parseStatus = FAILED`, plus a `ValidationError` (`PARSE_RECORD_FAILED` / `INGEST_FAILED`) and a `PARSE_FAILURE` review task. The job ends `PARTIAL`.
- A page that cannot be fetched or parsed is recorded on the job (`FAILED`, `errorCode`), with the response body when there was one. The source's `availability` is updated.
- When the same raw record later ingests cleanly, its failure records are resolved automatically, with a note naming the job.

Tests: `failure handling` suite.

**R9. Checkpointed.**
`SyncCheckpoint` advances only after a page is fully processed. A retry resumes at the first unfinished page.
Test: `resumes from the checkpoint`.

**R10. The last good version is preserved.**
If a new text looks broken and the current version is VERIFIED, the new version is stored but **not made current**. It is marked REQUIRES_REVIEW and a `CONTENT_CHANGED` task is opened. A text is "broken-looking" when it shrank below 70% of the previous version or lost article headings.
Test: `keeps the verified version current`.

**R11. Source regressions are conflicts.**
If the source returns a text we had already superseded, no version is created. The act becomes CONFLICTING_SOURCES (not indexable) and a review task is opened once. Exception: the source version that the current manual correction is based on (R3).
Test: `flags a source that returns a previously superseded text`.

**R12a. Derived data is versioned and rebuilt, never edited.**
Articles, act metadata, validation issues and status are what the parser *reads* from a version's text, so they belong to a `Derivation`. A derivation records the `DERIVATION_VERSION` that produced it and the hash of its output. When the parser changes, the reprocess job (`pnpm reprocess`, `POST /v1/admin/reprocess`) re-reads the stored raw record and:
- stores a new derivation and moves `LegalActVersion.currentDerivationId` to it. The old one is kept, marked `supersededAt`, and its issues are resolved;
- only bumps `checkedParserVersion` if the output is identical, so no duplicate rows are stored;
- writes nothing if the re-read text hash or version kind differs from the stored version. Source text is immutable, so this opens a `DERIVATION_MISMATCH` review task;
- never changes the slug (a different derived slug opens a `DERIVATION_MISMATCH` task), the current version, or source-level states (CONFLICTING_SOURCES, POTENTIALLY_OUTDATED);
- opens or resolves `VALIDATION_FAILED` tasks so they match the new status.

Database triggers: derivation output columns are immutable, derivations cannot be deleted, `checkedParserVersion` never decreases, an article version must belong to the same text as its derivation, and a version can only point at its own derivations.
A golden test pins the parser output for the real captured records, so a parser change that does not bump `DERIVATION_VERSION` fails CI.
Code: `packages/core/src/derive/`. Tests: `reprocess.test.ts`, `derivation.test.ts`.

**R12. Staleness is visible.**
The freshness job marks acts not re-confirmed within `SYNC_STALE_AFTER_HOURS` as POTENTIALLY_OUTDATED. The next matching fetch lifts the flag. `lastVerifiedAt` only moves when the source confirms the content.
Tests: core `flags acts not re-verified in time`, worker `freshness`.

**R13. Review decisions are explicit, attributed and audited.**
A person can:
- resolve or dismiss a review task. A note is required; a closed task stays closed, and two reviewers cannot both close the same task;
- make any stored version current (R10 hold-backs, rollbacks). The version's status is recomputed from its own checks, without the "suspicious change" hold. This is refused if its derivation is from an older parser. Accepting settles CONFLICTING_SOURCES but keeps POTENTIALLY_OUTDATED, which only a fetch can clear;
- create a manual correction (R3).

Every action runs under the act's lock, names the reviewer, and writes its `AuditLog` row in the same transaction as the change.
API: `/v1/admin/review-tasks/:id[/resolve|/dismiss]`, `/v1/admin/acts/:id/versions/:sequence/{accept,source-text}`, `/v1/admin/acts/:id/corrections`.

## Validation statuses

| Status | Meaning | Indexable |
|---|---|---|
| PENDING | Passed checks, but the source is not authoritative (fixtures, third-party captures) | no |
| VERIFIED | Authoritative source, no ERROR and no issue requiring review | yes |
| REQUIRES_REVIEW | At least one issue needs a human | no |
| CONFLICTING_SOURCES | Source contradicts earlier data | no |
| POTENTIALLY_OUTDATED | Not re-confirmed within the freshness window | keeps previous value; UI must warn |
| FAILED_VALIDATION | At least one ERROR | no |

"VERIFIED" means *the stored text matches what the official source returned and passed structural checks*. It does **not** mean the text is the law currently in force (see R6 and DATA_SOURCES.md).

## Validation rules

Rule codes are stored in `ValidationError.ruleCode`. "Review" means the issue blocks VERIFIED.

| Code | Severity | Review | Check |
|---|---|---|---|
| META_TITLE_MISSING / META_TYPE_MISSING | ERROR | yes | required metadata |
| META_NUMBER_MISSING | WARNING | no | number absent (except codes, constitution, communiqués) |
| META_ACT_DATE_UNPARSED | WARNING | yes | adoption date not found in the heading or the enacting-law parenthesis |
| META_PUBLICATION_UNPARSED | WARNING (INFO for consolidations) | yes (no) | no Monitorul/Buletinul Oficial reference |
| META_AUTHORITY_MISSING | WARNING | no | |
| SOURCE_NUMBER_MISMATCH | ERROR | yes | `Numar` ≠ number in title |
| SOURCE_TYPE_MISMATCH | WARNING | yes | `TipAct` ≠ type in title |
| SOURCE_PUBLICATION_MISMATCH | WARNING | yes | `Publicatie` ≠ title's publication |
| SOURCE_ENCODING_LOSS | INFO if repaired from title, else WARNING | if not repaired | "?" replacing letters |
| SOURCE_ENCODING_LOSS_TITLE | WARNING | yes | |
| DATE_EFFECTIVE_UNPARSED | WARNING | yes | `DataVigoare` not ISO |
| DATE_IMPLAUSIBLE | ERROR | yes | year < 1800 or in the future (effective date: > 5 years ahead) |
| DATE_PUBLISHED_BEFORE_ADOPTED | ERROR | yes | |
| DATE_EFFECTIVE_BEFORE_PUBLISHED | WARNING | yes | retroactivity is rare but possible |
| CONTENT_EMPTY | ERROR | yes | |
| CONTENT_IN_OTHER_RECORD | INFO | no | same as CONTENT_STUB, but the text ends, after the Monitorul Oficial reference, with the heading of the record that carries the text: "ORDIN nr. 772 din 7 iulie 2026" (joint orders, published once under one ministry's number) or "COD FISCAL 08/09/2015", "CODUL MUNCII" (laws approving a code). The act page links to that record (`findTextRecord`) |
| CONTENT_STUB | WARNING | yes | article-bearing type, no articles, < 2,000 chars, and no such pointer |
| STRUCTURE_NO_ARTICLES | WARNING | yes | longer text, no articles |
| STRUCTURE_UNATTRIBUTED_ARTICLES | WARNING if > 20% of headings, else INFO | if WARNING | article headings left outside articles and annexes (an annex's own articles, e.g. a protocol numbered 1-12, are expected) |
| STRUCTURE_DUPLICATE_ARTICLE | ERROR | yes | the repeat is stored as `895#2`, never dropped |
| STRUCTURE_ARTICLE_ORDER | ERROR | yes | number not increasing |
| STRUCTURE_ARTICLE_GAP | INFO | no | normal in consolidated texts |
| STRUCTURE_FIRST_ARTICLE | WARNING | yes | first article ≠ 1 |
| STRUCTURE_UNIC_WITH_OTHERS | ERROR | yes | |
| STRUCTURE_PARAGRAPH_NUMBERING | INFO | no | paragraphs not stored when irregular |
| STRUCTURE_EMPTY_ARTICLE | WARNING | yes | |

Structure rules apply only to article-bearing act types. Court decisions, communiqués and annexes quote other acts, so no articles are extracted from them.

## Normalization (what may change between original and normalized text)

Only representation, never wording:

- Unicode NFC.
- Cedilla ş ţ Ş Ţ → comma-below ș ț Ș Ț.
- Exotic spaces (NBSP, BOM, …) → space.
- Whitespace inside a source block collapsed.
- Source block separators (lines containing only `+`) → blank line.

`originalContent` keeps the exact text received.

## AI

AI never writes to `LegalActVersion`, `ArticleVersion` or `RawSourceDocument`; the assistant reads them only.

**R14. Grounded answers.** The assistant sends the model the full stored text of the article versions it retrieved (current derivation of the current version only; longer articles are cut and marked as fragments). An answer is shown only if every citation names one of those sources and its quote occurs in the text sent (whitespace and ş/ș spellings aside), and every `[n]` marker points at a citation. Otherwise it is withheld; the rejected output and the problems found are stored in `AIConversation` for review. Citations carry the `ArticleVersion` id, so a cited text can always be found again even after the act changes.

**R15. Relationship hints.** Links read from titles are `detectedBy = TEXT_PARSER`, confidence < 1, and are recomputed when the title changes. A relationship entered by hand or from source metadata is never replaced by a hint.

**R16. Consolidated forms are unofficial and say so.** The codes' consolidated forms (DATA_SOURCES.md §4) come from a non-authoritative source and are kept in their own tables, never as `LegalActVersion`. Every response and page carries the consolidation date and the source page, and the web says the authentic text is the one in Monitorul Oficial. The old text of a change is taken only from a stored consolidation page, never reconstructed. When no earlier page has it, the change says so (`NOT_FOUND`, `NEW_PROVISION`). When the portal skipped consolidations, the change also carries `oldGapUntil`. A new stored form never edits an older one; it becomes current, and the older one is kept.
Code: `packages/core/src/consolidated/`, `apps/api/src/codes.controller.ts`. Tests: `consolidated.test.ts` (unit and integration), `codes.spec.ts`.

## Known gaps

- **Normalization changes.** If a change to text normalization makes a stored version's text hash differ from its raw record, reprocessing refuses that version (R12a). Applying such a change needs a policy for re-issuing versions; none exists yet.
- **Derivations duplicate article rows.** Each rebuild stores the articles again, and the old ones are kept for audit. On the dev data that means about 27k rows per full rebuild. Pruning superseded derivations would need an explicit retention rule.
- **Cross-record duplicates** are linked when read (`/related`), not stored: a code record and its enacting law stay separate acts with separate versions.
- **Consolidated forms from 2016** use an older page format that is not read as units, so old texts from those pages are not found. Codul fiscal's history also lists no consolidation between 06.12.2016 and 01.01.2021 (DATA_SOURCES.md §4).
