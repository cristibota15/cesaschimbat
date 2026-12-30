import type { Metadata } from "next";
import Link from "next/link";
import { ValidationBadge } from "@/components/Status";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getAmendments } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";
import type { AmendmentActBrief, AmendmentChange, AmendmentTarget } from "@/lib/types";
import { actPath, decodeParam } from "@/lib/urls";

type P = { params: Promise<{ slug: string }> };

export const metadata: Metadata = { title: "Versiune veche vs nouă", robots: { index: false } };

const OP_LABEL: Record<AmendmentChange["op"], string> = {
  MODIFY: "Se modifică",
  INSERT: "Se introduce",
  REPEAL: "Se abrogă",
};

function gazette(p: AmendmentActBrief["publication"]): string | null {
  if (!p) return null;
  const date = formatDate(p.date);
  return `M. Of.${p.part ? ` Partea ${p.part}` : ""} nr. ${p.number}${date ? ` din ${date}` : ""}`;
}

function SourceLink({ act }: { act: AmendmentActBrief }) {
  return act.sourceUrl ? (
    <a href={act.sourceUrl} rel="external noopener">
      textul pe legislatie.just.ro
    </a>
  ) : null;
}

function OldColumn({ c }: { c: AmendmentChange }) {
  let body: React.ReactNode;
  if (c.op === "INSERT") body = <p className="amend-empty">Prevederea nu exista.</p>;
  else if (c.oldText === null) body = <p className="amend-empty">Textul anterior nu este disponibil.</p>;
  else if (c.op === "REPEAL" || !c.diff) body = <p className="amend-text amend-all-removed">{c.oldText}</p>;
  else
    body = (
      <p className="amend-text">
        {c.diff.map((p, i) =>
          p.type === "added" ? null : p.type === "removed" ? (
            <del key={i} className="diff">
              {p.text}
            </del>
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
      </p>
    );
  return (
    <div className="amend-col amend-old">
      <h4 className="amend-col-title">Versiunea veche</h4>
      {body}
      {c.oldFrom ? (
        <p className="amend-from">
          {c.oldFrom.kind === "original" ? "Din textul original: " : "Din textul scris de: "}
          <Link href={actPath(c.oldFrom.act.slug)}>{c.oldFrom.act.title}</Link>
          {gazette(c.oldFrom.act.publication) ? `, ${gazette(c.oldFrom.act.publication)}` : ""}
        </p>
      ) : null}
      {c.oldNote ? <p className="amend-note">{c.oldNote}</p> : null}
    </div>
  );
}

function NewColumn({ c }: { c: AmendmentChange }) {
  let body: React.ReactNode;
  if (c.op === "REPEAL" || c.newText === null) body = <p className="amend-empty">Prevederea este abrogată.</p>;
  else if (!c.diff) body = <p className="amend-text amend-all-added">{c.newText}</p>;
  else
    body = (
      <p className="amend-text">
        {c.diff.map((p, i) =>
          p.type === "removed" ? null : p.type === "added" ? (
            <ins key={i} className="diff">
              {p.text}
            </ins>
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
      </p>
    );
  return (
    <div className="amend-col amend-new">
      <h4 className="amend-col-title">Versiunea nouă</h4>
      {body}
    </div>
  );
}

function Change({ c }: { c: AmendmentChange }) {
  return (
    <li className="amend-change">
      <h3 className="amend-change-title">
        {c.point ? `${c.point}. ` : ""}
        {c.label} <span className={`badge badge-${c.op === "REPEAL" ? "bad" : c.op === "INSERT" ? "ok" : "warn"} badge-compact`}>{OP_LABEL[c.op]}</span>
      </h3>
      <div className="amend-cols">
        <OldColumn c={c} />
        <NewColumn c={c} />
      </div>
      <details>
        <summary>Instrucțiunea din act</summary>
        <p>{c.instruction}</p>
      </details>
    </li>
  );
}

function Target({ t }: { t: AmendmentTarget }) {
  return (
    <section className="amend-target" aria-labelledby={`t-${t.watchKey}-${t.heading}`}>
      <h2 id={`t-${t.watchKey}-${t.heading}`}>
        {t.heading}: ce se schimbă în {t.commonName}
      </h2>
      <p className="muted">{t.citation}</p>
      {t.textRecord ? (
        <p>
          Textul modificat: <Link href={actPath(t.textRecord.slug)}>{t.textRecord.title}</Link> <ValidationBadge status={t.textRecord.validationStatus} compact />{" "}
          <SourceLink act={t.textRecord} />
        </p>
      ) : null}
      <ol className="amend-changes">
        {t.changes.map((c, i) => (
          <Change key={i} c={c} />
        ))}
      </ol>
    </section>
  );
}

export default async function AmendmentsPage({ params }: P) {
  const slug = decodeParam((await params).slug);
  const r = await getAmendments(slug);
  const count = r.targets.reduce((n, t) => n + t.changes.length, 0);
  return (
    <div className="page">
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { href: "/ultimele-modificari", label: "Ultimele modificări" }, { href: actPath(slug), label: r.act.title.slice(0, 60) }, { label: "Versiune veche vs nouă" }]} />
      <header className="page-header">
        <h1>Versiune veche vs nouă</h1>
        <p className="lead">
          <Link href={actPath(r.act.slug)}>{r.act.title}</Link>
        </p>
        <dl className="facts">
          {gazette(r.act.publication) ? (
            <>
              <dt>Publicat în</dt>
              <dd>{gazette(r.act.publication)}</dd>
            </>
          ) : null}
          <dt>Textul actului</dt>
          <dd>
            <ValidationBadge status={r.act.validationStatus} compact /> <SourceLink act={r.act} />
          </dd>
          <dt>Modificări citite</dt>
          <dd>{plural(count, "prevedere", "prevederi")}</dd>
        </dl>
      </header>
      {r.targets.length ? (
        <>
          <p className="compare-legend">
            <del className="diff">text eliminat</del> · <ins className="diff">text nou</ins>
          </p>
          {r.targets.map((t) => (
            <Target key={`${t.watchKey}-${t.heading}`} t={t} />
          ))}
        </>
      ) : (
        <p className="notice notice-info">În textul acestui act nu am găsit instrucțiuni de modificare pentru Codul fiscal, norme sau Codul de procedură fiscală.</p>
      )}
      <p className="fine">
        Pagina este o citire automată a instrucțiunilor din act („… se modifică și va avea următorul cuprins”), nu un text consolidat oficial. Versiunea
        veche este luată din cel mai recent act din baza noastră de date care a scris prevederea, altfel din textul original; modificările care nu sunt
        în baza de date nu se văd aici. Textul autentic este cel publicat în Monitorul Oficial.
      </p>
    </div>
  );
}
