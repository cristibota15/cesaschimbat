# Ce am învățat cu Codul fiscal: ghid pentru Codul civil și Codul penal

Scris pe 2026-12-15, după ce am pus în funcțiune Codul fiscal, Normele (HG
1/2016) și Codul de procedură fiscală (CPF). Fișierul strânge tot ce nu se vede
direct din cod: capcanele sursei, deciziile luate și ordinea de lucru. Citește-l
înainte să adaugi Codul civil, Codul penal sau codurile de procedură.

Documente înrudite:
- DATA_SOURCES.md §4: formatul paginilor și limitele;
- DATA_INTEGRITY.md R16: reguli pentru formele consolidate;
- docs/DEPLOY.md: producția;
- docs/OPERATIONS.md: comenzile.

---

## 1. Sursa: paginile „Forma consolidată” de pe legislatie.just.ro

- **API-ul SOAP nu dă forma consolidată.** El dă doar textul actului de bază și
  actele care îl modifică. Forma consolidată, cu notele de modificare, există
  numai în paginile HTML `DetaliiDocument/<id>`.
- **Documentele folosite până acum:** Codul fiscal **171282**, Normele
  **174823**, CPF **170007**. Fiecare cod are o înregistrare separată de tip
  `COD` sau `NORMA` (fără număr), pe lângă legea care l-a adoptat. Câmpul
  `sourceIdentifier` al acelei înregistrări este id-ul paginii.
- **Mărimea paginilor:** ~7 MB pe cod, deci o cerere pe cod pe rulare. Codul
  civil va fi mai mare: are ~2.600 de articole, față de ~650 în Codul fiscal.
- **Reguli de politețe, obligatorii:**
  - User-Agent onest al proiectului, niciodată unul de browser (config-ul
    refuză „mozilla/chrome/safari/gecko”);
  - minimum 5 s între cereri (`CONSOLIDATED_MIN_INTERVAL_MS`);
  - cel mult 4 rulări pe zi (6, 10, 14, 18; decizia proprietarului).
- **Statutul juridic:** portalul spune că formele consolidate sunt reproduceri
  neoficiale; textul autentic este cel din Monitorul Oficial. De aceea sursa
  `just-ro-html` e marcată **non-authoritative**, iar datele stau în tabele
  separate (`ConsolidatedText`, `ConsolidatedArticle`, `ConsolidatedChange`),
  niciodată în `LegalActVersion`.
- **Fiecare pagină citită se păstrează brută** (`DOCUMENT_PAGE`, cheia
  `consolidation:<documentId>`). Așa pot reciti totul cu un parser nou fără să
  descarc din nou.

### Cum arată pagina

- Unitățile sunt `span.S_<TIP>`: TTL (titlu), CAP, SEC, ART, ALN (alineat),
  LIT (literă), PCT (punct), LIN (liniuță), ANX (anexă), BLC, PAR
  (paragraf/notă). Fiecare unitate are părțile `_TTL` (eticheta), `_DEN`
  (denumirea) și `_BDY` (corpul).
- **Apar taguri `<span/>` care se închid singure.** Trebuie tratate ca atare,
  altfel tot arborele se deplasează.
- **Notele de modificare** sunt paragrafe `S_PAR` albastre, de forma: „(la
  DD-MM-YYYY, … a fost modificat de … din ORDONANȚA DE URGENȚĂ nr. 52 din …,
  publicată în MONITORUL OFICIAL nr. 1019 din …)”. **Pagina arată doar ultima
  modificare a fiecărei prevederi.**
- Inputul ascuns `id_act` conține id-ul consolidării curente.
- Caseta `#istoric_fa` (istoricul consolidărilor) leagă consolidările
  anterioare, după dată.

## 2. Capcane găsite, toate rezolvate în cod

Pentru fiecare cod nou, verifică explicit fiecare punct de mai jos. Toate au
apărut la Codul fiscal sau la Norme și se vor repeta, cel mai probabil, și la
celelalte coduri.

1. **Literele „pe dinafară” în paginile vechi.** În consolidările dinainte de
   2023, alineatul se închide înaintea literelor sale, iar literele apar ca
   unități-surori ale alineatului. `nestLooseItems()` le mută la loc, în
   alineatul anterior. Fără asta, textele vechi găsite pentru Codul fiscal erau
   667 în loc de 1.099.
2. **Paginile din 2016 au alt format.** Etichetele sunt în text, iar notele
   sunt paragrafe „----------”. Nu le citim ca unități, așa că modificările din
   acea perioadă ies `NOT_FOUND`.
3. **Normele nu au articole, ci puncte numerotate din nou în fiecare titlu**
   („1.”, „2.” …), iar alineatele punctului vin după el, ca unități-surori. Le
   citim ca `POINT`, cu cheia `titlul-vii-pct-15` și citarea „Titlul VII pct.
   15”. Titlul afișat este „Aplicarea art. X din Codul fiscal”, luat din
   primele rânduri (`APPLIES_TO`).
   - Legea 71/2011 de punere în aplicare a Codului civil e o lege obișnuită, cu
     articole, nu cu puncte; verifică totuși.
4. **Puncte fără punct după număr** („120” în loc de „120.”). Fără regula
   aceasta, alineatele punctului 120 ajungeau la punctul 119.
5. **Alineatul (1) scris în corpul punctului:** „9. (1) Text…”, urmat de
   alineatele (2), (3) ca unități. `splitFirstAlineat()` creează unitatea
   „(1)” și îi mută notele.
6. **Atribuirea notelor e cea mai delicată parte.** O notă vine *după*
   unitatea pe care o modifică, dar nu întotdeauna imediat după ea.
   - **Cazul raportat de tine:** la Norme, Titlul V pct. 9 era afișat ca
     „abrogat” în întregime. Nota despre un alineat venea după alin. (4) și era
     atribuită greșit punctului.
   - **Regula finală:** dacă nota numește o unitate („Alineatul (3)…”, „Litera
     b)…”, „Punctul 4…”, „Alin. (9) al art. 97…”), merge la cea mai apropiată
     unitate anterioară de acel tip și cu acea etichetă (`namedSibling`,
     `noteSubject`, `namesUnit`).
   - Notele „Articolul N…”, „Denumirea marginală a articolului N…” și „Titlul
     articolului N…” merg la articol (`namesWhole`).
   - Altfel, nota merge la unitatea imediat anterioară, dar numai dacă între ea
     și notă nu există text propriu.
7. **Anexele repetate.** Normele au câte o „Anexa nr. 1” în mai multe titluri.
   Cheia primește prefixul titlului: `titlul-viii-anexa-1`.
8. **Diacriticele.** Parserul transformă ţ/ş (cu sedilă) în ț/ș (cu virgulă).
   Testele trebuie să compare cu forma cu virgulă.
9. **Erori chiar în sursă**, lăsate așa cum sunt, cu bună știință:
   - art. 168 are eticheta „(9^2)” dublată (în realitate este 9^3);
   - la art. 402 alin. (12^1), nota numește articolul;
   - 4 perechi vechi/nou au text identic.

   Nu „repara” sursa în tăcere. Notează cazul aici.

### Versiunea parserului

`CONSOLIDATED_READER_VERSION` (în `packages/core/src/consolidated/sync.ts`)
intră în hash-ul structurii. **Când o mărești, următoarea sincronizare
recitește și salvează din nou pagina curentă**, cu noul mod de citire. A urcat
de la 1 la 6 într-o singură zi; istoricul e în comentariul de lângă constantă.
Orice regulă nouă de citire înseamnă:
- versiunea mărită cu 1;
- un test în `packages/core/test/unit/consolidated.test.ts`;
- o linie în comentariu.

## 3. „Versiunea veche / versiunea nouă”

- **De unde vine textul vechi:** din consolidarea care precede data modificării
  în `#istoric_fa`. Paginile anterioare se descarcă o singură dată și apoi se
  citesc din baza de date. O rulare programată descarcă cel mult
  `CONSOLIDATED_MAX_HISTORY_PAGES` (3) astfel de pagini.
  - Prima umplere a istoricului s-a făcut de pe linia de comandă:
    `cd apps/worker && pnpm exec tsx src/cli.ts consolidated-sync --code KEY --max-history N`.
  - Au fost 78 de pagini pentru Codul fiscal, 14 pentru Norme și 56 pentru CPF.
  - **Construiește întâi `@lege/core`**: worker-ul îl importă din `dist`.
- **Statusuri:**
  - `FOUND`: avem textul vechi;
  - `NEW_PROVISION`: prevedere introdusă, care nu are text vechi;
  - `NOT_FOUND`: lipsește din consolidarea anterioară, de obicei pentru că
    pagina e în format 2016 sau cade în gol.
  - Rezultatele cu parserul v6:

    | Cod | Modificări | FOUND | NEW_PROVISION | NOT_FOUND |
    |---|---|---|---|---|
    | Codul fiscal | 1.881 | 1.083 | 706 | 92 |
    | Norme | 756 | 462 | 185 | 109 |
    | CPF | 813 | 376 | 410 | 27 |
- **Golurile din istoric.** Pentru Codul fiscal nu există nicio consolidare
  între 06.12.2016 și 01.01.2021. Când următoarea consolidare din listă e la
  peste 180 de zile, API-ul trimite `oldGapUntil`, iar pagina avertizează că
  textul vechi poate să nu fie cel de imediat dinainte. **La Codul civil și la
  Codul penal, verifică golurile din prima zi.**
- **Afișarea** (cererea ta):
  - pe unitatea modificată scrie „**Aceasta este cea mai nouă versiune.**”, cu
    verde;
  - urmează data și actul modificator;
  - apoi linkul „Vezi versiunea veche”, cu roșu;
  - unitatea modificată are chenar și fundal verde.

  Pagina arată doar ultima modificare a fiecărei prevederi.
- **Performanța comparației.** O comparație pe cuvinte între texte uriașe (anexa
  1 din CPF, 88k și 195k caractere) bloca serverul 193 s, iar căutarea „pica”.
  Acum, peste 4.000 de caractere, comparația se face întâi pe rânduri, apoi pe
  cuvinte doar în rândurile pereche (`apps/api/src/compare.ts`). Verificat pe
  toate cele 1.873 de perechi: cazul cel mai lent durează 149 ms și nicio
  reconstrucție nu iese greșită. **Codul civil are articole lungi: rulează
  verificarea pe toate perechile.**

## 4. Pași pentru un cod nou (civil, penal, procedură)

1. **Găsește pagina consolidată** pe legislatie.just.ro și id-ul ei. Verifică
   înregistrarea `COD` corespunzătoare prin căutarea SOAP. **Id-urile nu sunt
   verificate aici; caută-le:**
   - Codul civil (Legea 287/2009, republicată în 2011);
   - Codul penal (Legea 286/2009);
   - Codul de procedură civilă (Legea 134/2010, republicată);
   - Codul de procedură penală (Legea 135/2010).
2. **Adaugă codul în `WATCHED_ACTS`** (`packages/core/src/watch/scope.ts`), cu
   un scope nou, de exemplu `"civil"` sau `"penal"`:
   - `records`, cu un `titlePattern` care exclude codurile vechi (Codul civil
     din 1864, Codul penal din 1968);
   - `mentions`, cu `exclude` pentru actele vechi cu același nume;
   - `searches`;
   - `seeds`.
3. **Scoate „fiscal” din locurile unde e scris de mână** (lista din 2026-12-15):

   | Loc | Ce e scris acolo |
   |---|---|
   | `packages/core/src/consolidated/sync.ts` | `watchedActsInScope(FISCAL_SCOPE)` |
   | `apps/api/src/codes.controller.ts` (3 locuri) | `FISCAL_SCOPE` |
   | `apps/api/src/acts.controller.ts` | `scopeFilter()` |
   | `apps/api/src/cron.controller.ts` | `watchSearches(FISCAL_SCOPE…)` |
   | `apps/web/src/lib/types.ts` | tipul `WatchKey` |
   | `apps/web/src/app/ultimele-modificari/page.tsx` | lista `SCOPES` |
   | `apps/web/src/components/SiteHeader.tsx` și `SiteFooter.tsx` | linkurile |
   | `packages/core/src/amendments/view.ts` | `ARTICLE_BASED` |
   | `packages/core/src/consolidated/provisions.ts` | `APPLIES_TO` (doar pentru Norme) |

   Cel mai simplu: o listă de scope-uri active în config, în loc de o
   constantă.
4. **Descarcă o pagină în scratchpad** și citește-o cu
   `parseConsolidatedPage`, înainte de orice scriere în baza de date. Numără
   articolele și compară cu numărul real (Codul civil are art. 1–2664). Caută
   unitățile noi: Codul civil are „Cartea” și „§”, Codul penal are „Partea
   generală/specială”.
5. **Rulează auditul de atribuire a notelor.** Pentru fiecare notă care
   numește o unitate, verifică dacă e atașată unității cu acea etichetă.
   Pentru fiscal, scriptul a fost `apps/worker/src/_audit.ts`, temporar, acum
   șters. Ideea: compară subiectul din `noteSubject(note)` cu eticheta unității
   la care e atașată nota.
6. **Umple istoricul o dată, din CLI** (vezi §3), și pune data în PROGRESS.
7. **Verifică paginile web** cu un crawler care cere fiecare articol din API și
   de pe web:
   - toate trebuie să răspundă 200;
   - numărul de marcaje `unit-marker` de pe pagină trebuie să fie egal cu
     numărul de modificări;
   - niciun articol nu trebuie să dureze peste 2 s.

   **Trimite `x-lege-web-token`** la cererile directe către API, altfel limita
   de 120 de cereri pe minut îți oprește crawlerul.
8. **Bugetul de spațiu.** Codul fiscal, cu Normele și CPF, înseamnă ~250 MB de
   pagini brute și ~470 MB de bază de date în total. Planul gratuit Supabase
   (500 MB) **nu ajunge** pentru codul civil și cel penal. Variante:
   - Supabase Pro (8 GB);
   - mutarea paginilor brute în Supabase Storage, cu hash și cheie păstrate în
     baza de date.
9. **Durata în producție.** Cron-ul are buget de 720 s (Vercel Pro: 800 s).
   Patru coduri a câte ~7–15 MB, la 5 s distanță, încap. Prima umplere a
   istoricului **nu** încape: se face local, apoi se copiază baza
   (`scripts/supabase/copy-local-db.sh`) sau se rulează CLI-ul cu
   `DATABASE_URL` setat la Supabase (session pooler).

## 5. Lecții de operare

- **Cache-ul web e de 5 minute** (`REVALIDATE_SECONDS`). După o resincronizare
  manuală, pagina pare neschimbată până expiră cache-ul. În producție, API-ul
  cere `/revalidate` după fiecare cron; local, rulează
  `curl -X POST -H "Authorization: Bearer $REVALIDATE_SECRET" localhost:3000/revalidate`.
- **Build-ul web cere API-ul pornit**, pentru că unele pagini sunt pre-generate.
  Pe Vercel, API-ul se publică primul.
- **Limita de cereri pe IP lovea chiar site-ul.** Toate paginile web cer
  API-ul de la aceeași adresă. Când limita a fost atinsă, API-ul a răspuns 429,
  iar web-ul a afișat 500. Soluția: `WEB_API_TOKEN`.
- **Ștergerile de date brute** sunt blocate de triggere de imutabilitate.
  - Local le-am ocolit cu `SET session_replication_role = replica` (cere
    superuser).
  - Pe Supabase nu există superuser. Se face local și se copiază baza, sau cu
    `DROP TRIGGER`/`CREATE TRIGGER` explicit.
- **Teste:** API-ul rulează cu `CATALOG_SCOPE=all`, pentru că fixture-urile sunt
  din Codul muncii. Un al doilea server de test (port 4101) rulează ca în
  producția Vercel. Când `prisma generate` rulează de două ori în paralel prin
  turbo, build-ul pică: rulează întâi `build`, apoi `lint typecheck`.
- **Worker-ul Docker și cron-urile Vercel nu rulează niciodată pe aceeași bază**
  în același timp.

## 6. Decizii ale proprietarului (2026-12-15)

- Publicul țintă: contabilii. Primele coduri: Codul fiscal, Normele, CPF.
  Codul civil și cel penal urmează.
- Pentru fiecare articol se arată doar ultima versiune, cu versiunea veche
  alături (vechi cu roșu, nou cu verde).
- Actualizări la 6, 10, 14 și 18, ora României.
- Conturile de utilizator și asistentul AI sunt ascunse (`FEATURE_ACCOUNTS`,
  `FEATURE_ASSISTANT` = false).
- Producția rulează pe Vercel, Supabase și Cloudflare (DNS), cu domeniu .ro.
