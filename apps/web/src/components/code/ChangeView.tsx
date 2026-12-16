import Link from "next/link";
import { formatDate } from "@/lib/format";
import type { CodeChange } from "@/lib/types";
import { actPath, codeArticlePath, provisionAnchorId } from "@/lib/urls";

export const OP_LABEL: Record<CodeChange["op"], string> = {
  MODIFIED: "Modificat",
  INSERTED: "Introdus",
  REPEALED: "Abrogat",
  OTHER: "Schimbat",
};

const OP_CLASS: Record<CodeChange["op"], string> = {
  MODIFIED: "op-modified",
  INSERTED: "op-inserted",
  REPEALED: "op-repealed",
  OTHER: "op-modified",
};

export function OpBadge({ op }: { op: CodeChange["op"] }) {
  return <span className={`op-badge ${OP_CLASS[op]}`}>{OP_LABEL[op]}</span>;
}

/** "OUG nr. 52/2026, M. Of. nr. 1019 din 11 decembrie 2026", linked when the act is in the database. */
export function ChangeSource({ c }: { c: CodeChange }) {
  const pub = c.publication ? `M. Of. nr. ${c.publication.number}${c.publication.date ? ` din ${formatDate(c.publication.date)}` : ""}` : null;
  if (!c.byAct) return pub ? <span>{pub}</span> : null;
  return (
    <span>
      {c.byAct.slug ? <Link href={actPath(c.byAct.slug)}>{c.byAct.heading}</Link> : c.byAct.heading}
      {pub ? `, ${pub}` : ""}
    </span>
  );
}

function Lines({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`amend-text ${className ?? ""}`}>
      {text.split("\n").map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </div>
  );
}

/** Word diff split into lines; each side shows only its own words. */
function DiffLines({ parts, side }: { parts: NonNullable<CodeChange["diff"]>; side: "old" | "new" }) {
  const lines: React.ReactNode[][] = [[]];
  parts.forEach((p, i) => {
    if (side === "old" && p.type === "added") return;
    if (side === "new" && p.type === "removed") return;
    const chunks = p.text.split("\n");
    chunks.forEach((chunk, j) => {
      if (j > 0) lines.push([]);
      if (!chunk) return;
      const node =
        p.type === "same" ? (
          <span key={`${i}-${j}`}>{chunk}</span>
        ) : side === "old" ? (
          <del key={`${i}-${j}`} className="diff">
            {chunk}
          </del>
        ) : (
          <ins key={`${i}-${j}`} className="diff">
            {chunk}
          </ins>
        );
      lines[lines.length - 1]!.push(node);
    });
  });
  return (
    <div className="amend-text">
      {lines.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
    </div>
  );
}

function OldSide({ c }: { c: CodeChange }) {
  let body: React.ReactNode;
  if (c.oldStatus === "NEW_PROVISION") body = <p className="amend-empty">Prevederea nu exista înainte.</p>;
  else if (c.oldStatus === "PENDING") body = <p className="amend-empty">Versiunea veche se preia la următoarea actualizare.</p>;
  else if (c.oldStatus === "NOT_FOUND" || c.oldText === null)
    body = (
      <p className="amend-empty">
        {c.oldGapUntil && c.oldAsOf
          ? `Prevederea nu apare în forma consolidată la ${formatDate(c.oldAsOf)}. Probabil a fost introdusă între ${formatDate(c.oldAsOf)} și ${formatDate(c.oldGapUntil)}, interval pentru care legislatie.just.ro nu publică forme consolidate.`
          : "Versiunea veche nu a putut fi găsită în forma consolidată anterioară."}
      </p>
    );
  else if (c.diff) body = <DiffLines parts={c.diff} side="old" />;
  else body = <Lines text={c.oldText} className="amend-all-removed" />;
  return (
    <div className="amend-col amend-old">
      <h4 className="amend-col-title">Versiunea veche</h4>
      {body}
      {c.oldAsOf && c.oldStatus === "FOUND" ? (
        <p className="amend-from">
          Din forma consolidată la {formatDate(c.oldAsOf)}
          {c.oldSourceUrl ? (
            <>
              {" "}
              (
              <a href={c.oldSourceUrl} rel="external noopener">
                legislatie.just.ro
              </a>
              )
            </>
          ) : null}
          .
        </p>
      ) : null}
      {c.oldGapUntil && c.oldAsOf && c.oldStatus === "FOUND" ? (
        <p className="amend-from amend-gap">
          legislatie.just.ro nu publică forme consolidate între {formatDate(c.oldAsOf)} și {formatDate(c.oldGapUntil)}. Dacă prevederea a fost modificată și în
          acest interval, textul de mai sus nu este cel imediat anterior modificării.
        </p>
      ) : null}
    </div>
  );
}

function NewSide({ c }: { c: CodeChange }) {
  let body: React.ReactNode;
  if (c.diff && c.oldStatus === "FOUND") body = <DiffLines parts={c.diff} side="new" />;
  else body = <Lines text={c.newText} className={c.op === "REPEALED" ? "" : "amend-all-added"} />;
  return (
    <div className="amend-col amend-new">
      <h4 className="amend-col-title">Versiunea actuală (cea mai nouă)</h4>
      {body}
      <p className="amend-from">Aplicabilă de la {formatDate(c.effectiveDate)}, potrivit formei consolidate.</p>
    </div>
  );
}

/** One provision's last change: what it was, what it is, and which act changed it. */
export function ChangeView({ c, codeKey, showArticleLink = false }: { c: CodeChange; codeKey: string; showArticleLink?: boolean }) {
  return (
    <article className="amend-change" id={`schimbare-${provisionAnchorId(c.provisionKey)}`}>
      <header className="change-head">
        <h3 className="amend-change-title">
          {showArticleLink ? (
            <Link href={`${codeArticlePath(codeKey, c.articleKey)}#${provisionAnchorId(c.provisionKey)}`}>{c.label}</Link>
          ) : (
            c.label
          )}{" "}
          <OpBadge op={c.op} />
        </h3>
        <p className="change-meta">
          La {formatDate(c.effectiveDate)}, prin <ChangeSource c={c} />
        </p>
      </header>
      <div className="amend-cols">
        <OldSide c={c} />
        <NewSide c={c} />
      </div>
      <details className="amend-note">
        <summary>Nota din forma consolidată</summary>
        <p>({c.note})</p>
      </details>
    </article>
  );
}
