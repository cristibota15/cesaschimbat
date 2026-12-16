# Provenance: legislatie.just.ro records, 2026-12-15

`watch-titles.json` holds 32 titles (with act type, number and year as this project derived them) of real records returned by FreeWebService `Search` on 2026-12-15. They came from the `watch:seed` and `watch:sync` runs for the fiscal scope (User-Agent `lege-update-ingest/0.1`, at least 2 s between requests). The record id is in `sourceIdentifier` (`/Public/DetaliiDocument/<id>`).

`expected` is the title-level relation of each record to the watched acts, as produced by `classifyForWatch`. Each value was checked by hand against the full title on 2026-12-15. A changed value in a test failure is a classifier change to review, not a fixture to update blindly.

The selection covers: direct amendments, approval laws of amending ordinances, titles that only quote an amending ordinance (ORDIN 430/590/771/2026, COMUNICAT of 30 September 2026), implementing orders and procedures, CCR and ÎCCJ decisions, an annulment of part of HG 1/2016, promulgation decrees, the watched acts' own records (which must not match), and an amendment of the 2003 Codul fiscal (which must not match).

These are frozen test inputs showing the source as it was on that date. They are not a statement of current law.

`amending-excerpts.json` holds excerpts of the stored normalized text (`LegalActVersion.normalizedContent`) of five amending acts (OUG nr. 52/2026, Legea nr. 213/2026, Legea nr. 204/2026, OUG nr. 38/2026 art. XI, OG nr. 4/2022 points 1–4) and the stored content of articles 8 and 331 of CODUL FISCAL din 8 septembrie 2015 (the 2015 original, record 171282), as imported on 2026-12-06 and 2026-12-15 from FreeWebService `Search`. Each excerpt was cut at a section boundary ("Articolul I" … "Articolul II"); the text in between is unchanged. They test `findAmendmentSections` and `extractProvision` (packages/core/src/amendments) against the forms found in a survey of 41 amending acts. Frozen test inputs, not a statement of current law.
