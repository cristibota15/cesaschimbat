import { formatDate } from "@/lib/format";
import type { CodeChange, CodeUnit } from "@/lib/types";
import { provisionAnchorId } from "@/lib/urls";
import { OpBadge } from "./ChangeView";

const KIND_CLASS: Record<string, string> = {
  ALN: "u-aln",
  LIT: "u-lit",
  PCT: "u-pct",
  LIN: "u-lin",
  PAR: "u-par",
  BLC: "u-blc",
};

const DONE: Record<CodeChange["op"], string> = {
  MODIFIED: "modificată",
  INSERTED: "introdusă",
  REPEALED: "abrogată",
  OTHER: "schimbată",
};

/**
 * The text of an article as consolidated, unit by unit. A unit whose last
 * change is listed says it is the newest version (in green) and links to the
 * old one (in red), shown side by side further down.
 */
export function UnitView({ unit, changes, depth = 0 }: { unit: CodeUnit; changes: Map<string, CodeChange>; depth?: number }) {
  const change = changes.get(unit.key);
  const isArticle = depth === 0;
  const head = isArticle ? unit.text : [unit.label, unit.text].filter(Boolean).join(" ");
  return (
    <div className={`unit ${KIND_CLASS[unit.kind] ?? ""} ${change ? "unit-changed" : ""}`} id={unit.key ? provisionAnchorId(unit.key) : undefined}>
      {change ? (
        <p className="unit-marker">
          <OpBadge op={change.op} /> <strong className="unit-current">Aceasta este cea mai nouă versiune.</strong> Prevederea a fost {DONE[change.op]} la{" "}
          {formatDate(change.effectiveDate)}
          {change.byAct ? ` prin ${shortAct(change.byAct.heading)}` : ""}.{" "}
          <a className="unit-old-link" href={`#schimbare-${provisionAnchorId(unit.key)}`}>
            {change.oldStatus === "NEW_PROVISION" ? "Nu are versiune veche" : "Vezi versiunea veche"}
          </a>
        </p>
      ) : null}
      {head ? <p className="unit-text">{head}</p> : null}
      {unit.editorial.map((e, i) => (
        <details key={i} className="unit-editorial">
          <summary>Notă</summary>
          <p>{e}</p>
        </details>
      ))}
      {unit.children.map((c, i) => (
        <UnitView key={i} unit={c} changes={changes} depth={depth + 1} />
      ))}
    </div>
  );
}

/** "ORDONANȚA DE URGENȚĂ nr. 52 din 11 decembrie 2026" -> "OUG nr. 52/2026". */
export function shortAct(heading: string): string {
  const m = /^(.+?)\s+nr\.\s*([\d.]+)\s+din\s+\d{1,2}\s+\p{L}+\s+(\d{4})$/u.exec(heading);
  if (!m) return heading;
  const type = m[1]!.toUpperCase();
  const abbr = type.startsWith("ORDONANȚA DE URGENȚĂ")
    ? "OUG"
    : type.startsWith("ORDONANȚA")
      ? "OG"
      : type.startsWith("LEGEA")
        ? "Legea"
        : type.startsWith("HOTĂRÂREA")
          ? "HG"
          : type.charAt(0) + type.slice(1).toLowerCase();
  return `${abbr} nr. ${m[2]}/${m[3]}`;
}
