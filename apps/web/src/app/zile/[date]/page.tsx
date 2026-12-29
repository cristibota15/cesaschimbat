import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DayContent } from "@/components/days/DayContent";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getDay } from "@/lib/api";
import { formatDate, formatWeekday, plural } from "@/lib/format";
import { dayPath } from "@/lib/urls";

type Props = { params: Promise<{ date: string }> };

const valid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date } = await params;
  if (!valid(date)) return {};
  return {
    title: `Monitorul Oficial, ${formatDate(date)}: ce s-a schimbat`,
    description: `Actele publicate în Monitorul Oficial, Partea I, pe ${formatDate(date)} și legile, codurile și hotărârile pe care le modifică.`,
    alternates: { canonical: dayPath(date) },
  };
}

export default async function DayPage({ params }: Props) {
  const { date } = await params;
  if (!valid(date)) notFound();
  const day = await getDay(date);
  return (
    <div className="page">
      <Breadcrumbs items={[{ href: "/zile", label: "Istoric pe zile" }, { label: formatDate(date) ?? date }]} />
      <header className="page-header">
        <h1>{formatWeekday(date)}</h1>
        <p className="lead">{plural(day.acts.length + day.pending.length, "act publicat", "acte publicate")} în Monitorul Oficial, Partea I.</p>
      </header>
      <DayContent day={day} />
      <p className="fine">Legăturile dintre acte sunt citite automat și pot fi incomplete. Textul autentic este cel publicat în Monitorul Oficial.</p>
    </div>
  );
}
