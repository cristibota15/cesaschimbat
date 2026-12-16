import type { Metadata } from "next";
import { ActList } from "@/components/ui/ActList";
import { Pagination } from "@/components/ui/Pagination";
import { listActs } from "@/lib/api";
import { plural } from "@/lib/format";
import { ACT_TYPE_ORDER, ACT_TYPES, isActType } from "@/lib/labels";
import { firstParam, pageParam } from "@/lib/urls";

type SP = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  const sp = await searchParams;
  const tip = firstParam(sp["tip"]);
  const type = isActType(tip) ? tip : undefined;
  const page = pageParam(sp["pagina"]);
  // Searches, number/year filters and other sort orders are endless variants of the same list: keep them out of the index.
  const filtered = ["q", "numar", "an", "ordine"].some((k) => (firstParam(sp[k]) ?? "").trim() !== "");
  const canonical = new URLSearchParams();
  if (type) canonical.set("tip", type);
  if (page > 1) canonical.set("pagina", String(page));
  const qs = canonical.toString();
  return {
    title: type ? ACT_TYPES[type].plural : "Acte",
    alternates: { canonical: qs ? `/acte?${qs}` : "/acte" },
    ...(filtered ? { robots: { index: false, follow: true } } : {}),
  };
}

const SORTS = { relevanta: "relevance", publicare: "published", adaugare: "added" } as const;

export default async function ActsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const tip = firstParam(sp["tip"]);
  const type = isActType(tip) ? tip : undefined;
  const q = (firstParam(sp["q"]) ?? "").trim();
  const numar = (firstParam(sp["numar"]) ?? "").trim();
  const yearRaw = Number.parseInt(firstParam(sp["an"]) ?? "", 10);
  const year = yearRaw >= 1800 && yearRaw <= 2100 ? yearRaw : undefined;
  const sortKey = (firstParam(sp["ordine"]) ?? "relevanta") as keyof typeof SORTS;
  const sort = SORTS[sortKey] ?? "relevance";
  const page = pageParam(sp["pagina"]);

  const qs = new URLSearchParams({ page: String(page), pageSize: "25", sort });
  if (type) qs.set("type", type);
  if (q.length >= 2) qs.set("q", q.slice(0, 200));
  if (/^\d{1,6}$/.test(numar)) qs.set("number", numar);
  if (year) qs.set("year", String(year));
  const data = await listActs(qs.toString());
  const totalPages = Math.ceil(data.total / data.pageSize);
  const href = (n: number) => {
    const p = new URLSearchParams();
    if (type) p.set("tip", type);
    if (q) p.set("q", q);
    if (numar) p.set("numar", numar);
    if (year) p.set("an", String(year));
    if (sortKey !== "relevanta" && SORTS[sortKey]) p.set("ordine", sortKey);
    if (n > 1) p.set("pagina", String(n));
    return `/acte${p.size ? `?${p}` : ""}`;
  };

  return (
    <div className="page">
      <header className="page-header">
        <h1>{type ? ACT_TYPES[type].plural : "Toate actele"}</h1>
        <p className="lead">Actele din baza de date, cu starea verificării fiecăruia. Pentru căutare în textul articolelor folosiți pagina Căutare.</p>
      </header>
      <form action="/acte" method="get" className="filters">
        <div className="field field-grow">
          <label htmlFor="f-q" className="field-label">
            Cuvinte din titlu
          </label>
          <input id="f-q" name="q" type="search" defaultValue={q} minLength={2} maxLength={200} />
        </div>
        <div className="field">
          <label htmlFor="f-tip" className="field-label">
            Tipul
          </label>
          <select id="f-tip" name="tip" defaultValue={type ?? ""}>
            <option value="">Toate</option>
            {ACT_TYPE_ORDER.map((t) => (
              <option key={t} value={t}>
                {ACT_TYPES[t].label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-nr" className="field-label">
            Numărul
          </label>
          <input id="f-nr" name="numar" inputMode="numeric" pattern="\d{1,6}" size={6} defaultValue={numar} />
        </div>
        <div className="field">
          <label htmlFor="f-an" className="field-label">
            Anul
          </label>
          <input id="f-an" name="an" type="number" min={1800} max={2100} defaultValue={year ?? ""} />
        </div>
        <div className="field">
          <label htmlFor="f-ord" className="field-label">
            Ordine
          </label>
          <select id="f-ord" name="ordine" defaultValue={sortKey}>
            <option value="relevanta">Verificate întâi</option>
            <option value="publicare">Data publicării</option>
            <option value="adaugare">Adăugate recent</option>
          </select>
        </div>
        <button type="submit" className="button">
          Filtrează
        </button>
      </form>
      <p className="result-summary" role="status">
        {plural(data.total, "act", "acte")}
      </p>
      {data.items.length ? <ActList items={data.items} /> : <p className="empty">Niciun act nu corespunde filtrelor.</p>}
      <Pagination page={page} totalPages={totalPages} href={href} />
    </div>
  );
}
