import { formatDate, formatDateTime } from "@/lib/format";
import type { CodeSummary } from "@/lib/types";

/** What the reader is looking at: an unofficial consolidated form, its date and its source. */
export function ConsolidationNotice({ code }: { code: CodeSummary }) {
  return (
    <div className="notice notice-info consolidation-notice">
      <p className="notice-title">Formă consolidată la {formatDate(code.asOf)}, neoficială</p>
      <p>
        Textul include modificările aplicate de Portalul Legislativ (legislatie.just.ro, Ministerul Justiției) până la această dată. Formele
        consolidate nu sunt oficiale: textul autentic este cel publicat în Monitorul Oficial.
        {code.sourceUrl ? (
          <>
            {" "}
            <a href={code.sourceUrl} rel="external noopener">
              Vezi forma consolidată pe legislatie.just.ro
            </a>
            .
          </>
        ) : null}
      </p>
      {code.lastCheckedAt ? <p className="fine">Verificat ultima dată la {formatDateTime(code.lastCheckedAt)}. Actualizăm zilnic la 6, 10, 14 și 18.</p> : null}
      {code.pendingOldTexts ? (
        <p className="fine">Pentru {code.pendingOldTexts} prevederi, versiunea veche se preia la următoarele actualizări.</p>
      ) : null}
    </div>
  );
}
