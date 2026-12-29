import Link from "next/link";
import { plural } from "@/lib/format";
import { actTypeLabel } from "@/lib/labels";
import type { DayAct, DayLink, DayLinkKind, DayNotice, DayResponse } from "@/lib/types";
import { actPath, amendmentsPath, codePath } from "@/lib/urls";

const KIND: Record<DayLinkKind, string> = {
  AMENDS: "Modifică",
  REPEALS: "Abrogă",
  APPROVES: "Aprobă",
  IMPLEMENTS: "Pune în aplicare",
  CORRECTS: "Rectifică",
  INTERPRETS: "Interpretează",
};

const OP = { MODIFY: "modificat", INSERT: "nou", REPEAL: "abrogat" } as const;

function Target({ link }: { link: DayLink }) {
  const label = link.commonName ?? link.name;
  const href = link.code ? codePath(link.code) : link.slug ? actPath(link.slug) : null;
  return (
    <>
      {href ? <Link href={href}>{label}</Link> : <strong>{label}</strong>}
      {link.commonName ? <span className="muted"> ({link.name})</span> : link.subject ? <span className="muted"> privind {link.subject}</span> : null}
    </>
  );
}

function LinkItem({ link, slug }: { link: DayLink; slug: string | null }) {
  return (
    <li>
      <p className="day-link">
        <span className={`day-kind day-kind-${link.kind.toLowerCase()}`}>{KIND[link.kind]}</span> <Target link={link} />
      </p>
      {link.changeCount ? (
        <details className="day-changes">
          <summary>{plural(link.changeCount, "prevedere schimbată", "prevederi schimbate")}</summary>
          <ul>
            {link.changes.map((c, i) => (
              <li key={i}>
                <strong>{c.label}</strong> <span className={`day-op day-op-${c.op.toLowerCase()}`}>{OP[c.op]}</span>
                {c.newText ? (
                  <blockquote>
                    {c.newText}
                    {c.cut ? " …" : ""}
                  </blockquote>
                ) : null}
              </li>
            ))}
          </ul>
          {link.changeCount > link.changes.length ? <p className="muted">Restul modificărilor sunt în textul actului.</p> : null}
          {link.code && slug ? (
            <p>
              <Link href={amendmentsPath(slug)}>Vezi versiunea veche și versiunea nouă</Link>
            </p>
          ) : null}
        </details>
      ) : null}
    </li>
  );
}

function Links({ links, slug }: { links: DayLink[]; slug: string | null }) {
  return links.length ? (
    <ul className="day-links">
      {links.map((l) => (
        <LinkItem key={`${l.kind}|${l.name}`} link={l} slug={slug} />
      ))}
    </ul>
  ) : null;
}

function issueText(issue: { number: string } | null): string | null {
  return issue ? `M. Of. nr. ${issue.number}` : null;
}

function Act({ a }: { a: DayAct }) {
  return (
    <li className="act-item">
      <div className="act-item-meta">
        <span>{actTypeLabel(a.actType)}</span>
        {a.issuer ? <span>{a.issuer}</span> : null}
        {a.issue ? <span>{issueText(a.issue)}</span> : null}
        <a href={a.sourceUrl} rel="external noopener">
          sursa
        </a>
      </div>
      <h3 className="act-item-title">
        <Link href={actPath(a.slug)}>{a.title}</Link>
      </h3>
      <Links links={a.links} slug={a.slug} />
    </li>
  );
}

function Notice({ n }: { n: DayNotice }) {
  return (
    <li className="act-item">
      <div className="act-item-meta">
        {n.issuer ? <span>{n.issuer}</span> : null}
        {n.actNumber ? <span>nr. {n.actNumber}</span> : null}
        <span>{issueText(n.issue)}</span>
        <span>textul nu a apărut încă</span>
      </div>
      <h3 className="act-item-title">{n.title}</h3>
      <Links links={n.links} slug={null} />
    </li>
  );
}

const changesLaw = (x: { links: DayLink[] }) => x.links.some((l) => l.kind === "AMENDS" || l.kind === "REPEALS" || l.kind === "CORRECTS");

/** One day of Monitorul Oficial: first the acts that change other acts, then the rest. */
export function DayContent({ day }: { day: DayResponse }) {
  const changing = day.acts.filter(changesLaw);
  const changingPending = day.pending.filter(changesLaw);
  const others = day.acts.filter((a) => !changesLaw(a));
  const othersPending = day.pending.filter((n) => !changesLaw(n));
  const otherCount = others.length + othersPending.length;
  return (
    <div className="day-content">
      {changing.length + changingPending.length ? (
        <ol className="act-list">
          {changing.map((a) => (
            <Act key={a.slug} a={a} />
          ))}
          {changingPending.map((n) => (
            <Notice key={n.id} n={n} />
          ))}
        </ol>
      ) : (
        <p className="empty">Niciun act din această zi nu modifică alt act, din câte am putut citi automat.</p>
      )}
      {otherCount ? (
        <details className="day-others">
          <summary>{otherCount === 1 ? "Încă un act, care nu modifică alte acte" : `Alte ${plural(otherCount, "act", "acte")}, care nu modifică alte acte`}</summary>
          <ol className="act-list">
            {others.map((a) => (
              <Act key={a.slug} a={a} />
            ))}
            {othersPending.map((n) => (
              <Notice key={n.id} n={n} />
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}
