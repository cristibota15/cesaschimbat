"use client";

import Link from "next/link";
import { useRef, useState, type SyntheticEvent } from "react";
import { clientApi } from "@/lib/client-api";
import { formatWeekday, plural } from "@/lib/format";
import type { DayResponse, DaySummary } from "@/lib/types";
import { dayPath } from "@/lib/urls";
import { DayContent } from "./DayContent";

/** One day of the history. Its acts are read when it is opened; the newest day arrives with the page. */
export function DayPanel({ day, initial }: { day: DaySummary; initial?: DayResponse }) {
  const [data, setData] = useState<DayResponse | null>(initial ?? null);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);

  async function load() {
    if (data || loading.current) return;
    loading.current = true;
    setFailed(false);
    const r = await clientApi<DayResponse>(`/v1/days/${day.date}`);
    loading.current = false;
    if (r.ok) setData(r.data);
    else setFailed(true);
  }

  return (
    <details className="day" open={!!initial} onToggle={(e: SyntheticEvent<HTMLDetailsElement>) => (e.currentTarget.open ? void load() : undefined)}>
      <summary>
        <h2>{formatWeekday(day.date)}</h2>
        <span className="day-count">
          {plural(day.acts + day.pending, "act", "acte")}
          {day.pending ? <>, din care {day.pending} fără text încă</> : null}
        </span>
      </summary>
      {data ? (
        <DayContent day={data} />
      ) : failed ? (
        <p role="alert">
          Nu am putut încărca ziua.{" "}
          <button type="button" className="button button-secondary" onClick={() => void load()}>
            Încearcă din nou
          </button>
        </p>
      ) : (
        <p className="muted" role="status">
          Se încarcă…
        </p>
      )}
      <p className="day-permalink">
        <Link href={dayPath(day.date)}>Pagina acestei zile</Link>
      </p>
    </details>
  );
}
