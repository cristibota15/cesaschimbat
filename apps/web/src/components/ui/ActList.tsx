import Link from "next/link";
import { ValidationBadge } from "@/components/Status";
import { formatDate } from "@/lib/format";
import { actReference } from "@/lib/labels";
import type { ActSummary } from "@/lib/types";
import { actPath } from "@/lib/urls";

export function ActList({ items }: { items: ActSummary[] }) {
  return (
    <ol className="act-list">
      {items.map((a) => (
        <li key={a.id} className="act-item">
          <div className="act-item-meta">
            <span>{actReference(a)}</span>
            {a.publicationDate ? <span>publicat {formatDate(a.publicationDate)}</span> : null}
            {a.issuingAuthority ? <span>{a.issuingAuthority}</span> : null}
          </div>
          <h3 className="act-item-title">
            <Link href={actPath(a.slug)}>{a.title}</Link>
          </h3>
          <div className="badges">
            <ValidationBadge status={a.validationStatus} compact />
          </div>
        </li>
      ))}
    </ol>
  );
}
