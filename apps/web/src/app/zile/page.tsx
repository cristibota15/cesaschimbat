import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { DayPanel } from "@/components/days/DayPanel";
import { getDay, getDays } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { firstParam } from "@/lib/urls";

export const metadata: Metadata = {
  title: "Ce s-a schimbat în legislație, zi de zi – Monitorul Oficial",
  alternates: { canonical: "/zile" },
  description:
    "Actele publicate în fiecare zi în Monitorul Oficial, Partea I, și ce schimbă fiecare: legea, codul sau hotărârea modificată, articolele și textul nou.",
};

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function DaysPage({ searchParams }: { searchParams: SP }) {
  await connection();
  const param = firstParam((await searchParams)["inainte"]);
  const before = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : undefined;
  const { items, nextBefore, from } = await getDays(before);
  const newest = items[0] ? await getDay(items[0].date) : null;
  return (
    <div className="page">
      <header className="page-header">
        <h1>Ce s-a schimbat, zi de zi</h1>
        <p className="lead">
          Actele publicate în Monitorul Oficial, Partea I. Deschideți o zi ca să vedeți ce lege, cod sau hotărâre modifică fiecare act și ce articole se
          schimbă.
        </p>
      </header>
      {items.length ? (
        <div className="days">
          {items.map((d, i) => (
            <DayPanel key={d.date} day={d} {...(i === 0 && newest ? { initial: newest } : {})} />
          ))}
        </div>
      ) : (
        <p className="empty">Nu există încă zile de afișat.</p>
      )}
      <nav className="pagination" aria-label="Zile">
        {before ? <Link href="/zile">Cele mai noi zile</Link> : null}
        {before && nextBefore ? " · " : null}
        {nextBefore ? <Link href={`/zile?inainte=${nextBefore}`}>Zile mai vechi</Link> : null}
      </nav>
      <p className="fine">
        Istoricul începe la {formatDate(from)}. Textele vin de pe legislatie.just.ro, de obicei la câteva zile după publicare; până atunci arătăm titlul
        anunțat de Monitorul Oficial. Legăturile dintre acte sunt citite automat din titlu și text și pot fi incomplete. Textul autentic este cel publicat
        în Monitorul Oficial.
      </p>
    </div>
  );
}
