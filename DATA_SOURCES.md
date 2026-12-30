# Legislative data sources

Findings from real requests made on 2026-12-06. Anything we did not observe is marked as unverified. Captured WSDL/XSD files are in `docs/source-captures/just-ro-2026-12-06/`, and captured Search responses are in `packages/core/test/fixtures/just-ro/2026-12-06/`.

## 1. legislatie.just.ro — FreeWebService (SOAP)

Primary source. Run by the Ministry of Justice. Provider code: `just-ro-soap`.

### Access

| Request | Result |
|---|---|
| Any URL on the host, curl's default User-Agent (`curl/8.x`) | **HTTP 403** from nginx (home page, WSDL, SOAP endpoint) |
| Same URLs, descriptive non-browser User-Agent (`lege-update-ingest/0.1 (contact: …)`) | HTTP 200 |
| monitoruloficial.ro, clr.ro | Same pattern: 403 with curl's default UA, 200 with the descriptive one |

The block targets generic tool user-agents, not our network. We identify the client honestly and never pretend to be a browser: `apps/worker/src/config.ts` rejects a `JUST_RO_USER_AGENT` containing browser tokens. **Before production, put a real operator contact in the User-Agent.**

`/robots.txt` redirects to `/Error` (no robots file is published).

### Contract (from the WSDL and XSDs)

- Endpoint: `https://legislatie.just.ro/apiws/FreeWebService.svc/SOAP` (SOAP 1.1, `SOAPAction: "http://tempuri.org/IFreeWebService/<Op>"`).
- Operations: exactly two, `GetToken` and `Search`.
- `GetToken()` → `GetTokenResult: string`. No credentials or registration. Token lifetime is **not documented**. We reuse a token for 30 minutes and fetch a new one once if `Search` returns a SOAP Fault.
- `Search(SearchModel: CompositeType, tokenKey: string)` → `SearchResult: ArrayOfLegi`.
  - `CompositeType`: `NumarPagina:int`, `RezultatePagina:int`, `SearchAn:string?`, `SearchNumar:string?`, `SearchText:string?`, `SearchTitlu:string?`.
  - `Legi`: eight optional strings: `DataVigoare`, `Emitent`, `LinkHtml`, `Numar`, `Publicatie`, `Text`, `TipAct`, `Titlu`.
- There is **no** record id field (the id is parsed from `LinkHtml` → `/Public/DetaliiDocument/{id}`), **no** modification date, **no** "changed since" filter, **no** version list and **no** fetch-by-id operation.

### Observed behaviour

| Question | Finding | Evidence |
|---|---|---|
| Page size | Capped at **10**: `RezultatePagina=50` returned 10 | `pagesize-50` probe |
| Pagination | `NumarPagina` works and is **random-access**: page 743 can be requested directly. A page past the end returns an empty `SearchResult` (287 bytes) | `discovery-2026.json` |
| Ordering | **Roughly** ascending by `DataVigoare`, not strictly: within a page dates can go backwards (page 8: 2026-01-12 … 2026-01-09), and page 640 reaches 2027-01-01 while page 704 is back at 2026-11-18. The real sort key is undocumented (possibly insertion order) | `discovery-2026.json` |
| Volume | `SearchAn=2026` returns **7,430 records** (pages 1–743 full, 744 empty) on 2026-12-06. The newest `DataVigoare` at the tail was 2026-11-24 | `discovery-2026.json` |
| Response size | 15–350 KB per page of 10 in the year scan, ~16 KB per record on average (full texts are inline) | same |
| `SearchAn` | Acts as a **lower bound**: year=2003 also returns 2004 acts | p1/p2 for 53/2003 |
| `SearchAn` field | Filters on the record's **DataVigoare / publication year**, not the act's own date: `SearchText="Legea nr. 227/2015", SearchAn=2026` returned "STATUTUL din 29 septembrie 2007…" (id 312265), published in M. Of. 579/2026. So a republication of an old code shows up under the current year | watch probe, 2026-12-15 |
| `SearchNumar` | Exact number, across all act types (number + year is not unique) | 53/2003 returns ORDIN, DECRET, LEGE, DECIZIE, OUG, OG, HOTĂRÂRE |
| `SearchTitlu` | Matches words in the title; diacritics in the query worked ("Codul de procedură civilă") | import jobs |
| `SearchText` | Full-text match; results are not ranked by relevance | `autorizaţie de construire` probe |
| Full text | Returned inline in `Text`; one record (ANEXĂ nr. 53/2004) is ~1.29 M characters | p2 fixture |
| Stub records | `LEGE nr. 53/2003` has only a 168-char header. The code's text is a **separate record** with `TipAct="CODUL MUNCII"` and `Numar="0"` | p1 fixture, ids 41625 vs 41627 |
| Versions | Texts are **as published** in Monitorul Oficial: the original, or a republication with its own record (Codul muncii: 41627 = 2003 original, 128647 = 2011 republication) | title search fixture |
| Consolidation | The API does **not** return consolidated texts. The 2011 Codul muncii text contains no reference to the later amending laws returned by the same search (Legea 12/2015, 37/2020, 283/2022). A few old records are explicitly labelled unofficial consolidations ("… cu modificări până în august 2001", id 31995) | `search_title_codul_muncii_p1.xml` |
| `DataVigoare` | The date from which the returned text applies: entry into force for originals (Codul muncii 2003: 2003-03-01, published 2003-02-05); the republication date for republications (2011-05-18) | same |
| Latency | 1.4–5.2 s per Search | probes |
| Rate limits | **None documented. None encountered** in ~50 requests at ≥2 s spacing (including 20 consecutive for the year measurement) | — |

### Watch searches (fiscal scope), measured 2026-12-15

Sizes for `SearchAn=2026` (10 records per page), from about 25 probe requests and the first full `watch:sync` run:

| Search | Pages | Records |
|---|---|---|
| `SearchTitlu="Codul fiscal"` | 4 | 35 |
| `SearchText="Legea nr. 227/2015"` | 19–20 | 188 |
| `SearchTitlu="procedură fiscală"` | 1–2 | 10 |
| `SearchText="Legea nr. 207/2015"` | 16 | 159 |
| `SearchText="Hotărârea Guvernului nr. 1/2016"` | 3 | 24 |

- The full daily run took 2 min 1 s for 44 pages. That is 6% of one year-wide pass.
- Text searches are **not in date order** either: page 20 of the 227/2015 search mixes March and October 2026. So a watch search is read whole every day, not from a remembered tail.
- Text searches are noisy: funding guides, statutes and contracts cite the codes. The classifier (`core/src/watch/classify.ts`) decides what is an amendment, an implementing act, an interpretation or a mere mention.
- **Lag:** the newest amendment found on 2026-12-15 was OUG nr. 52/2026, published in M. Of. nr. 1019 on 2026-12-11, so 4 days. The 2026-12-06 year probe had shown 12.
- **Code records:** codes and norms keep their text in a separate record without a number: `CODUL FISCAL din 8 septembrie 2015 ( Legea nr. 227/2015 )`, `NORME METODOLOGICE din 6 ianuarie 2016 de aplicare a Legii nr. 227/2015`, `CODUL DE PROCEDURĂ FISCALĂ din 20 iulie 2015 ( Legea nr. 207 din 20 iulie 2015 )`. Note the two citation forms. The enacting laws 227/2015 and 207/2015 are stubs of about 160 characters.
- **Partea I bis:** the portal writes the issue as "nr. 963 bis" in the title; no record states the part otherwise. We label an issue "Partea I bis" only from that suffix, and otherwise show no part.

### Data quality issues found in real responses

- `Emitent` loses ș/ț as `?` ("Pre?edintele României", "Ministerul Finan?elor Publice"). The `Titlu` field keeps them, using cedilla forms ş/ţ, which we repair to comma-below ș/ț. Every repair is recorded as `SOURCE_ENCODING_LOSS`.
- `Titlu` starts with a BOM (U+FEFF). Its layout varies: `EMITENT:` / `EMITENT`, `PUBLICAT ÎN:` / `PUBLICAT ÎN`, `MONITORUL OFICIAL I nr. 345` (part without "Partea"), `BULETINUL OFICIAL` for pre-1989 acts.
- `Numar="0"` means "no number" (codes, communiqués).
- `TipAct` includes code names (`CODUL MUNCII`, `CODUL CIVIL`), `ANEXĂ` and `COMUNICAT`, besides the usual act types.
- Article numbers carry thousands separators ("Articolul 1.381", "Articolul 1 074").
- The 1864 Codul civil text contains duplicate article numbers (e.g. two "Articolul 895"), which are source defects.
- Court decisions quote articles of other acts verbatim, so their "Articolul …" headings are not their own articles.
- Codes place annexes between titles (Codul fiscal 2015, Title II).

### Reuse conditions

From the portal's *Termeni și Condiții* page (`/Public/Termeni`, read 2026-12-06):

- Texts are displayed for information. Only the text printed in Monitorul Oficial is authentic.
- Consolidated versions are **unofficial** reproductions and must not be cited in official documents.
- Official legislative texts are not protected by copyright (Legea nr. 8/1996), so **reuse of the legal texts is permitted** within these limits.
- The page says nothing about the API, automated access volume or rate limits.

Consequences for this project:

1. Every page shows the source link and a notice that only the Monitorul Oficial text is authentic (Phase 3 UI requirement).
2. `LegislativeSource.reuseTermsConfirmedAt` stays `null` until an operator records a decision. Scheduled discovery jobs against this source are not registered, and the per-job page cap (`JUST_RO_MAX_PAGES_PER_JOB`, default 5) stays in force.
3. **Recommended before bulk ingestion:** write to the Ministry of Justice (portal operator) describing the intended volume (estimate below) and asking for limits or a bulk channel.

**Operator's answer (Ministry of Justice, December 2026)** to our description of 1,000–1,200 requests a week:

- The volume is within the recommended parameters. Limit: **at most 5 requests a second**, at any hour. We keep 2 s between requests.
- No incremental sync, notification or export exists; periodic querying is the way to find new or changed acts.
- The web service returns original forms only. Consolidated forms and their history are, for now, available through the portal's web interface. A new version of the portal, with an API for consolidated forms, is announced without a date.
- Recommended: name the source, keep the links to the portal, and say that texts are informative and consolidated forms unofficial. Responsibility for reuse, commercial use included, is the user's.
- **Still open:** the answer does not address our automated reading of the consolidated web pages (§4). Ask, and move to the new API when it appears.

### What this means for synchronization

- **Incremental sync** cannot use modification dates. The options are re-running searches and comparing SHA-256 content hashes (implemented), and discovering new acts through `SearchAn=<current year>`.
- **Cost of discovery, measured 2026-12-06** (`pnpm --filter @lege/worker exec tsx src/cli.ts measure-year --year 2026`, 20 requests). A full pass over 2026 is 743 requests: about 25 minutes at 2 s spacing and about 120 MB. That is reasonable weekly, not hourly.
- **Cheaper hypothesis, not yet verified:** pages are random-access and the newest records sit at the end, so new acts may be found by locating the last page (about 10 requests) and reading only the pages after the previously seen end. The ordering is not strict, so a record added out of order would be missed. Before relying on this, repeat the measurement a few days later and check that the old tail is unchanged and new records appear after it. A weekly full pass would remain the safety net.
- **Lag:** on 2026-12-06 the newest record found had `DataVigoare` 2026-11-24. One sample does not show whether the portal lags or whether recent records are ordered elsewhere; the repeat measurement should show it.
- **Amendments and consolidated versions** are not available from the API. To show the law in force on a date we need either (a) consolidated texts from another channel, see §4, or (b) amendment application, which DATA_INTEGRITY.md forbids doing automatically unless it can be validated. Until then, every text is labelled with what it is (original, republication, unofficial consolidation).

## 2. monitoruloficial.ro

Official gazette publisher (R.A. Monitorul Oficial). The gazette is the authoritative text.

### Investigation, 2026-12-08

About 10 requests in total, at least 3 s apart, all with the project User-Agent `lege-update-ingest/0.1 (contact: set-an-operator-email)`. Captures are in `docs/source-captures/monitoruloficial-2026-12-08/`.

**robots.txt.** Crawling is allowed in general. These paths are disallowed:

- `/docs/`, which holds documents and PDFs;
- `/ramo_customs/`, the site's internal API: `ramo_customs/api/anunturi.php` and `cui.php` are referenced from page scripts;
- `/search/`, `/?s=`, `/wp-admin/` and the shop actions.

**We do not use any disallowed path.**

**Terms.** `/conditii-de-utilizare/` covers only cookies. The site states no rule about reusing content, automated access or rate limits.

**Free access (`/e-monitor/`, Legea nr. 202/1998).** The page offers the free electronic format of:

- Partea I in Romanian, 2000 to date, as a portable document;
- Partea I in Hungarian, 2008 to date;
- Partea a II-a, 2000 to date;
- Părțile III–VII as "read-only" for 10 days after publication.

Back issues are sold as scans or printouts at 2–2.5 lei per page.

**Issue pages** (`/Monitorul-Oficial--PI--<nr>--<year>.html`) redirect to the home page when requested without a browser session. That redirect is an access control, and we do not work around it. So the issue text (PDF) is **not available to us automatically**.

**Usable signal: the home page block "Cele mai recente acte publicate în Monitorul Oficial, Partea I".**

- It is server-rendered HTML, so it can be parsed without JavaScript.
- Each record has the issue number and date, issuer, title, act number and act date. For example: M. Of. nr. 1007 din 8 decembrie 2026, Primul-Ministru, "Rectificare referitoare la Decizia prim-ministrului nr. 502/2026 …", Nr. 502.
- The fetch at about 23:50 on 2026-12-08 showed acts from **that same day** (issues 1006 and 1007).
- **Limit: the block shows only the 12 newest acts.** A day often has more acts than that, so a single daily read would miss some. To catch every act, the page would have to be read several times during publishing hours, for example hourly from 08:00 to 24:00, about 16 requests a day. Coverage is still not guaranteed if more than 12 acts appear between two reads.

### Implemented 2026-12-15 (owner's decision)

The owner decided to read the home page before R.A. Monitorul Oficial has answered, first hourly (08:00–23:00), then on 2026-12-15 at most **four requests a day** (default 06:05, 10:05, 14:05, 18:05 Romanian time, `MO_LATEST_*` in the worker; the worker refuses a pattern with more runs). Each request uses the project User-Agent and no disallowed path. With 12 acts per read, busy days will have gaps here (`mo.possible_gap`); the daily legislatie.just.ro watch remains the complete record. Each read is stored raw (`DOCUMENT_PAGE`, key `home:latest-acts`). Each listed act becomes a `MonitorulOficialNotice` with metadata only. A notice is linked to the portal record once that arrives (same issue number and date, same act number).

Markup read (2026-12-15): widget `wp-widget-ramo_lastpub`, one `div.swiper-slide` per act, with the issue link (`/Monitorul-Oficial--PI--<nr>--<year>.html`), `p.pemt` issuer, an unclassed `p` with the title, and `p.pnr` "Nr. X<br>date". A capture is in `packages/core/test/fixtures/monitoruloficial/2026-12-15/`. The block lists Partea I only. A bis issue would show up as "nr. 963 bis", and the parser accepts that form, but we have not observed one yet.

Still to do: write to R.A. Monitorul Oficial (see below). If they object, set `MO_LATEST_ENABLED=false`. Nothing else depends on it.

### Assessment

- **Same-day discovery is possible**, but only as metadata: the act exists, with its title, number and issue. It is not a source of text.
- Each record would be stored as a "published in MO, text pending" notice. When the matching act arrives from legislatie.just.ro (same type, number and year), the notice is linked to it.
- Missing an act here is harmless. The weekly full pass on legislatie.just.ro still finds it.
- **Before building it:** ask R.A. Monitorul Oficial (contact on `/datele-de-contact/`) whether hourly reading of the home page is acceptable, or whether they offer a feed. The same letter could ask about reuse of the free Partea I PDFs.
- Scraping the home page also depends on its markup. A redesign would silently break the parser, so the job must alert when it parses zero records.

## 3. clr.ro

Consiliul Legislativ, the official maintainer of the legislative registry and of consolidated forms. Reachable with a descriptive User-Agent; not investigated further. **Next step:** find out whether it offers consolidated texts or the "Repertoriul legislației" in a reusable form. This is the most promising source of *official* amendment data.

## 4. legislatie.just.ro HTML pages (consolidated forms)

The DetaliiDocument pages show "Forma consolidată" versions. These are not part of the API, and per the portal's terms they are unofficial reproductions; the authentic text is the one in Monitorul Oficial.

### Implemented 2026-12-15 (owner's decision)

The product is narrowed to accountants: Codul fiscal (page 171282), its Norme metodologice (HG 1/2016, page 174823) and Codul de procedură fiscală (page 170007). Each is read from its consolidated page **at most four times a day** (default 06:00, 10:00, 14:00, 18:00 Romanian time, `CONSOLIDATED_*` in the worker; the worker refuses a pattern with more runs). Rules:

- One request per code per run, about 7 MB each, with the project User-Agent, at least 5 s between requests (`CONSOLIDATED_MIN_INTERVAL_MS`).
- Every page read is stored raw (`DOCUMENT_PAGE`, key `consolidation:<documentId>`) in a source marked **non-authoritative** (`just-ro-html`). Consolidated forms live in their own tables (`ConsolidatedText`, `ConsolidatedArticle`, `ConsolidatedChange`), never in `LegalActVersion`.
- An unchanged page (same structure hash) only updates `lastCheckedAt`.
- For the "versiunea veche / versiunea nouă" view, the text before each change is read from the consolidation that precedes it in the page's "istoric consolidări" box. Earlier pages are fetched once and then read from the database. Each run fetches at most `CONSOLIDATED_MAX_HISTORY_PAGES` of them (default 3). The first backfill fetched 78 + 14 + 56 pages, once.

### Page format, observed 2026-12-15

- Units are `span.S_<KIND>` (TTL, CAP, SEC, ART, ALN, LIT, PCT, LIN, ANX, BLC …), each with `_TTL` (label), `_DEN` (name) and `_BDY` (body) parts. Self-closing `<span/>` tags occur and must be parsed as such.
- Change notes are blue `S_PAR` paragraphs: "(la DD-MM-YYYY, … a fost modificat de … din ORDONANȚA DE URGENȚĂ nr. 52 din …, publicată în MONITORUL OFICIAL nr. 1019 din …)". Only the last change of each provision is shown on the page.
- The hidden input `id_act` holds the current consolidation's document id. `#istoric_fa` links the earlier ones by date.
- Consolidations before 2023 close an alineat before its letters, so the letters come as siblings; they are nested back on reading. Pages from 2016 use an older format (labels inside the text, notes as "----------" paragraphs), which is not read as units.
- The norms have no articles. Every title numbers its points again ("1.", "2." …), and a point's alineats follow it as siblings. They are read as points keyed `titlul-vii-pct-15`.

### Known limits

- **Gap in the history.** For Codul fiscal the box lists no consolidation between 06.12.2016 and 01.01.2021, and every page has the same box. For a change in that period, the "old" text comes from the 06.12.2016 form. If the provision also changed in between, that is not the text just before the change. The API returns `oldGapUntil` when the next listed consolidation is more than 180 days later, and the page says so.
- Old texts not found (status `NOT_FOUND`), on 2026-12-15: Codul fiscal 92 of 1,881 changes, norms 109 of 756, CPF 27 of 813 (reader version 6). Most fall in 2016-format pages or in the gap. The rest are provisions without a text before them (`NEW_PROVISION`) or found (`FOUND`).
- Storage: the raw pages total about 900 MB uncompressed, which Postgres compresses (the dev database is about 390 MB in all).

## 5. data.gov.ro

Reachable. A CKAN search for "legislatie" returned 5 unrelated datasets (procurement bulletins, construction standards). We found no legislation corpus there.

## 6. EUR-Lex

Returned HTTP 202 to an automated request, which usually means a challenge page. EU law is out of Phase 1 scope. EUR-Lex offers official SPARQL/REST and bulk channels, to be used when EU acts are added.

## 7. ro-eli-mcp (third-party reference)

github.com/matematicsolutions/ro-eli-mcp (Apache-2.0) documented the same SOAP contract. Its claims (10-per-page cap, `SearchAn` behaviour, number/year not unique) matched what we observed. Its captured response is used only as a third-party fixture (`fixture:ro-eli-mcp`), never as verified data.
