import Link from "next/link";
import { KindBadge, ValidationBadge } from "@/components/Status";
import { formatDate, formatDateTime, plural, publicationLabel, shortUrl } from "@/lib/format";
import { actReference, issueText, kindNeedsNotice, SEVERITY_LABEL, VALIDATION_STATUS, VERSION_KIND } from "@/lib/labels";
import { FEATURES } from "@/lib/features";
import { SOURCE_PORTAL } from "@/lib/site";
import type { ActDetail } from "@/lib/types";
import { actPath, versionsPath } from "@/lib/urls";
import { BookmarkActButton } from "./BookmarkActButton";
import { FollowButton } from "./FollowButton";

/** What the reader is looking at: the act, the form of its text, the source and the checks. */
export function ActHeader({ act }: { act: ActDetail }) {
  const v = act.currentVersion;
  const status = VALIDATION_STATUS[act.validationStatus];
  const kind = v ? VERSION_KIND[v.kind] : null;
  const errors = act.issues.filter((i) => i.severity !== "INFO");
  return (
    <header className="act-header">
      <p className="act-ref">{actReference(act)}</p>
      <h1 className="act-title">{act.title}</h1>
      <div className="provenance">
        <dl className="facts">
          {act.issuingAuthority ? (
            <>
              <dt>Emitent</dt>
              <dd>{act.issuingAuthority}</dd>
            </>
          ) : null}
          {act.actDate ? (
            <>
              <dt>Adoptat</dt>
              <dd>{formatDate(act.actDate)}</dd>
            </>
          ) : null}
          {act.publication ? (
            <>
              <dt>Publicat în</dt>
              <dd>{publicationLabel(act.publication)}</dd>
            </>
          ) : null}
          {act.entryIntoForceDate ? (
            <>
              <dt>Aplicabil din</dt>
              <dd>
                {formatDate(act.entryIntoForceDate)} <span className="muted">(după sursă)</span>
              </dd>
            </>
          ) : null}
          <dt>Sursa</dt>
          <dd>
            {act.sourceUrl ? (
              <a href={act.sourceUrl} rel="external noopener">
                {shortUrl(act.sourceUrl)}
              </a>
            ) : (
              SOURCE_PORTAL.name
            )}
          </dd>
          {act.lastFetchedAt ? (
            <>
              <dt>Preluat ultima dată</dt>
              <dd>{formatDateTime(act.lastFetchedAt)}</dd>
            </>
          ) : null}
          {v ? (
            <>
              <dt>Versiuni stocate</dt>
              <dd>
                <Link href={versionsPath(act.slug)}>{plural(act.versionCount, "versiune", "versiuni")}</Link>
              </dd>
            </>
          ) : null}
        </dl>
        <div className="provenance-status">
          <div className="badges">
            <ValidationBadge status={act.validationStatus} />
            {v ? <KindBadge kind={v.kind} /> : null}
          </div>
          <p className="status-explanation">{status?.explanation}</p>
          {v && kind && kindNeedsNotice(v.kind) ? <p className="status-explanation">{kind.explanation}</p> : null}
          {act.lastVerifiedAt ? <p className="fine">Verificat cu sursa la {formatDateTime(act.lastVerifiedAt)}.</p> : null}
        </div>
      </div>
      {errors.length ? (
        <div className={`notice ${errors.some((e) => e.severity === "ERROR") ? "notice-bad" : "notice-warn"}`}>
          <p className="notice-title">Verificările automate au semnalat:</p>
          <ul>
            {errors.map((e, i) => (
              <li key={i}>
                <strong>{SEVERITY_LABEL[e.severity] ?? e.severity}:</strong> {issueText(e.ruleCode)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {act.textRecord ? <TextElsewhere textRecord={act.textRecord} /> : null}
      <p className="authentic-note">
        Textul autentic este cel publicat în Monitorul Oficial. Acest site nu stabilește dacă actul este în vigoare și nu aplică modificările
        ulterioare asupra textului.
      </p>
      <div className="act-actions">
        {FEATURES.accounts ? <FollowButton actId={act.id} path={actPath(act.slug)} /> : null}
        {FEATURES.accounts ? <BookmarkActButton actId={act.id} path={actPath(act.slug)} /> : null}
        {FEATURES.assistant ? <Link href={`/asistent?act=${act.id}`}>Întrebați asistentul despre acest act</Link> : null}
      </div>
    </header>
  );
}

/**
 * Joint orders are published once on legislatie.just.ro, under one ministry's
 * number; laws approving a code point to the code. The source says where.
 */
function TextElsewhere({ textRecord }: { textRecord: NonNullable<ActDetail["textRecord"]> }) {
  const target = textRecord.act;
  return (
    <div className="notice notice-info">
      <p className="notice-title">Textul acestui act este publicat la {textRecord.reference}</p>
      <p>
        Pe legislatie.just.ro, această înregistrare conține doar antetul și trimite la {textRecord.reference}. Este o situație normală pentru
        ordinele comune ale mai multor ministere, publicate o singură dată, și pentru legile care aprobă un cod.
      </p>
      {target ? (
        <p>
          <Link href={actPath(target.slug)}>Citiți textul: {target.title}</Link> <ValidationBadge status={target.validationStatus} />
        </p>
      ) : (
        <p className="fine">Actul indicat nu este încă în baza noastră de date; îl puteți căuta pe legislatie.just.ro.</p>
      )}
    </div>
  );
}
