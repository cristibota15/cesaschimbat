# Deploy: Vercel + Supabase + Cloudflare (domeniu .ro)

Ghid pas cu pas pentru punerea în producție. Setup-ul local cu Docker
(docs/OPERATIONS.md) rămâne neschimbat și e în continuare cel folosit pentru
dezvoltare și teste.

## Arhitectura

```
 vizitator ──► Cloudflare DNS ──► Vercel: proiectul "web" (Next, apps/web)
                                        │  cereri server-side cu WEB_API_TOKEN
                                        ▼
                                  Vercel: proiectul "api" (NestJS, apps/api)
                                        │  pooler Supabase (port 6543)
                                        ▼
                                  Supabase Postgres
 Vercel Cron ──► api /v1/cron/* ──► legislatie.just.ro, monitoruloficial.ro
                    └─► după sincronizare: POST web /revalidate
```

Ce s-a schimbat față de Docker:

| Docker (local) | Vercel / Supabase |
|---|---|
| `apps/worker` cu BullMQ și Redis rulează joburile programate | Vercel Cron apelează rutele `/v1/cron/*` ale API-ului, care rulează aceleași joburi direct (`apps/api/src/cron.controller.ts`) |
| Redis | nu e nevoie: `REDIS_URL` gol. Rutele de admin care pun joburi în coadă răspund 503 `QUEUES_DISABLED` |
| Meilisearch | nu e nevoie: `MEILI_URL` gol. Site-ul caută în coduri prin Postgres; `/v1/search` răspunde 503 `SEARCH_DISABLED` |
| cache de 5 minute în web | la fel, dar după fiecare sincronizare API-ul cere web-ului să-l golească (`/revalidate`) |
| cron în ora României (`SCHEDULE_TZ`) | Vercel Cron e în UTC; vezi „Orele de sincronizare” mai jos |

## Planuri necesare

- **Vercel Pro pentru proiectul `api`.** Pe Hobby, un cron poate rula cel mult o
  dată pe zi (la o oră oarecare din ora aleasă), iar o funcție durează maxim
  300 s. Pe Pro, cron-ul e precis la minut, iar o funcție poate dura până la
  800 s (`vercel.json` cere 800). În plus, Hobby e doar pentru uz necomercial.
  Alternativă fără Pro: vezi „Fără Vercel Pro” mai jos.
- **Supabase: baza locală are acum ~470 MB** (din care ~250 MB sunt paginile
  brute descărcate). Planul gratuit are 500 MB pe proiect și pune proiectul pe
  pauză după o săptămână cu activitate redusă. **Recomand Pro ($25/lună, 8 GB).**
  Pe planul gratuit nu încape extinderea la Codul civil și Codul penal.

Surse: [Vercel cron](https://vercel.com/docs/cron-jobs/usage-and-pricing),
[Vercel limits](https://vercel.com/docs/limits),
[Supabase pricing](https://supabase.com/pricing),
[Supabase pausing](https://supabase.com/kb/faqs/platform/free-project-pausing)
(verificate 2026-12-15).

## 1. Supabase

1. Creează proiectul în regiunea **Frankfurt (eu-central-1)**, aceeași cu Vercel `fra1`.
2. Din **Connect**, notează două șiruri de conexiune:
   - **Transaction pooler** (port **6543**). Îl folosește aplicația (`DATABASE_URL` în proiectul `api` de pe Vercel).
   - **Session pooler** (port **5432**). Pentru migrări și restaurare (merge pe IPv4).
3. Copiază baza locală (cu Docker pornit):
   ```sh
   SUPABASE_SESSION_URL='postgresql://postgres.<ref>:<parola>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres' \
     scripts/supabase/copy-local-db.sh
   ```
   Scriptul face următoarele:
   - verifică dacă baza din Supabase e goală;
   - restaurează schema, datele, istoricul migrărilor Prisma și triggerele;
   - rulează `scripts/supabase/lockdown.sql`.

   Testat local pe o bază goală: 38 s, iar toate tabelele au primit RLS.
4. În Supabase, **Project Settings → Data API**: dezactivează Data API.
   Aplicația nu îl folosește. Lockdown-ul blochează oricum rolurile `anon` și
   `authenticated`.
5. Migrările viitoare rulează pe conexiunea de sesiune. După orice migrare care
   adaugă tabele, rulează din nou lockdown-ul:
   ```sh
   DATABASE_URL="$SUPABASE_SESSION_URL" pnpm db:migrate
   psql "$SUPABASE_SESSION_URL" -v ON_ERROR_STOP=1 -f scripts/supabase/lockdown.sql
   ```

**Atenție:** Supabase nu dă drepturi de superuser, deci nu poți folosi
`SET session_replication_role = replica`. Triggerele de protecție
(`raw_source_document_immutable` etc.) nu pot fi ocolite pe server. O ștergere
administrativă de date brute se face local, după care copiezi din nou baza, sau
prin `DROP TRIGGER` / `CREATE TRIGGER` explicit, într-o tranzacție, cu motivul
notat.

## 2. Vercel: proiectul `api`

Pentru că e un monorepo, creezi **două proiecte Vercel din același repository**.

- **Root Directory:** `apps/api`. Restul vine din `apps/api/vercel.json`:
  - instalare și build din rădăcina monorepo-ului;
  - funcția `api/index.js`, cu maxim 800 s și 2 GB. Ea încarcă `dist/vercel.cjs`, tot API-ul într-un singur fișier făcut de esbuild la build: NestJS 12 e doar ESM, iar runtime-ul Vercel nu poate face `require()` pe ESM;
  - regiunea `fra1`;
  - cron-urile.
- **Variabile de mediu (Production):**

| Variabilă | Valoare |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Transaction pooler (6543) |
| `DATABASE_POOL_MAX` | `2` |
| `REDIS_URL`, `MEILI_URL`, `MEILI_MASTER_KEY` | goale |
| `WEB_URL` | `https://<domeniu>.ro` |
| `WEB_API_TOKEN` | `openssl rand -hex 32` (aceeași valoare în `web`) |
| `CRON_SECRET` | `openssl rand -hex 32` (Vercel îl trimite automat cron-urilor) |
| `REVALIDATE_SECRET` | `openssl rand -hex 32` (aceeași valoare în `web`) |
| `JUST_RO_USER_AGENT` | User-Agent-ul onest al proiectului, cu un e-mail de contact al operatorului |
| `FEATURE_ACCOUNTS`, `FEATURE_ASSISTANT` | `false` |
| `CATALOG_SCOPE` | `fiscal` |
| `ADMIN_API_TOKEN` | opțional (`openssl rand -hex 32`) |

- După primul deploy, verifică:
  - `https://<api>.vercel.app/health` trebuie să arate `database: up`, `redis: disabled`, `search: disabled`;
  - în **Settings → Cron Jobs** trebuie să apară cele 4 joburi.
- Ca să rulezi un job manual:
  `curl -H "Authorization: Bearer $CRON_SECRET" "https://<api>.vercel.app/v1/cron/consolidated-sync?force=1"`

### Orele de sincronizare

Vercel Cron rulează în UTC. Ora României este UTC+2 iarna și UTC+3 vara. De aceea,
`vercel.json` apelează fiecare rută la ambele ore UTC posibile, iar ruta rulează
doar când ceasul din București arată ora corectă. Celălalt apel răspunde
`{"ran":false,"reason":"outside-hours"}`. Așa, jobul rulează o singură dată pe
zi la fiecare oră aleasă, tot anul.

| Job | Ore (România) | Durată măsurată |
|---|---|---|
| `consolidated-sync` (Codul fiscal, Norme, CPF) | 6, 10, 14, 18 | 14 s fără schimbări; câteva minute cu o consolidare nouă și pagini de istoric |
| `mo-latest` (prima pagină a Monitorului Oficial) | 6:05, 10:05, 14:05, 18:05 | 1,4 s |
| `watch-sync` (5 căutări legislatie.just.ro + clasificare) | luni, 6:15 | 99 s |
| `freshness` (doar baza de date) | 3:30 / 4:30 | sub 1 s |

Duratele au fost măsurate local pe 2026-12-15, prin aceeași rută. Un job se
oprește singur după `CRON_TIME_BUDGET_SECONDS` (720 s), înainte de limita
Vercel.

**Nu rula worker-ul Docker în paralel cu producția** pe aceeași bază de date.
Ar dubla cererile către surse.

## 3. Vercel: proiectul `web`

- **Root Directory:** `apps/web`. Framework-ul Next e detectat automat;
  `apps/web/vercel.json` fixează regiunea `fra1`.
- **Publică întâi proiectul `api`.** Build-ul web pre-generează câteva pagini
  (de exemplu `/categorii`) cu date cerute de la API. Dacă API-ul nu răspunde,
  build-ul web pică.
- **Variabile de mediu.** Toate trebuie setate **înainte de build**:
  rewrite-ul `/api` și flag-urile se citesc la build.

| Variabilă | Valoare |
|---|---|
| `API_URL` | `https://<api>.vercel.app` (sau `https://api.<domeniu>.ro`) |
| `NEXT_PUBLIC_SITE_URL` | `https://<domeniu>.ro` |
| `WEB_API_TOKEN` | aceeași valoare ca în `api` |
| `REVALIDATE_SECRET` | aceeași valoare ca în `api` |
| `FEATURE_ACCOUNTS`, `FEATURE_ASSISTANT` | `false` |

- **Limitarea abuzurilor.** API-ul limitează la 120 de cereri pe minut per IP,
  dar ține numărătoarea în memoria fiecărei instanțe. Pe Vercel, limita reală o
  pune **Vercel Firewall**: adaugă o regulă de rate limiting pe proiectul `web`,
  de exemplu 300 de cereri pe minut per IP. Cererile web → API trimit
  `WEB_API_TOKEN` și nu sunt numărate (`apps/api/src/throttle.ts`).

## 4. Domeniul .ro și Cloudflare

1. **Înregistrarea.** Cloudflare Registrar nu vinde .ro, deci înregistrezi
   domeniul la un registrar acreditat RoTLD.
2. **Cloudflare.** Adaugi domeniul în Cloudflare (planul Free), iar la registrar
   înlocuiești nameserverele cu cele două date de Cloudflare.
3. **Vercel.** În proiectul `web`, la **Domains**, adaugi `<domeniu>.ro` și
   `www.<domeniu>.ro`. Vercel afișează înregistrările DNS de creat.
4. **Cloudflare → DNS.** Creezi exact înregistrările cerute de Vercel:
   - de obicei un `A` pentru `@` și un `CNAME` pentru `www`;
   - cu **Proxy status: DNS only** (norul gri).

   Vercel are deja CDN și certificat. Dacă le dai proxy prin Cloudflare,
   certificatul Vercel nu se mai poate reînnoi și apar redirecturi în buclă.
   Dacă totuși vrei proxy, pune SSL/TLS pe **Full (strict)**.
5. **Opțional, subdomeniul `api.<domeniu>.ro`.** Îl pui pe proiectul `api`, tot
   DNS only, și îl folosești în `API_URL`.

## Fără Vercel Pro

Pe Hobby nu merg nici cron-ul de 4 ori pe zi, nici `maxDuration` 800. Variante:

1. **Cron din Cloudflare** (gratuit), pe care îl folosești oricum:
   - scoți secțiunea `crons` din `apps/api/vercel.json`;
   - pui `maxDuration` la 300 și `CRON_TIME_BUDGET_SECONDS` la 270;
   - creezi un Cloudflare Worker cu Cron Triggers la aceleași ore UTC, care
     apelează rutele cu `Authorization: Bearer <CRON_SECRET>`.

   O consolidare nouă cu multe pagini de istoric poate depăși 270 s. Jobul se
   oprește curat, iar următoarea rulare continuă de unde a rămas (vezi
   `CONSOLIDATED_MAX_HISTORY_PAGES`).
2. **API-ul pe un server mic** (Hetzner, Fly.io, Railway), cu worker-ul Docker
   neschimbat. Pe Vercel rămâne doar web-ul.

## Verificare după lansare

- Pagina principală, `/cod/codul-fiscal`, un articol modificat și căutarea
  răspund cu 200.
- `/cont` și `/asistent` răspund 404.
- La 6:00 (ora României), logul funcției `api` arată `cron task finished`, cu
  `consolidated-sync` și `revalidated: true`.
- În **Supabase → Reports**, numărul de conexiuni rămâne mic (sub ~20).
