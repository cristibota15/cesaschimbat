import { LIST_MARKER_RE, textLines } from "@/lib/document";

/**
 * Plain legal text, broken into lines where the source marks them. Every
 * character comes from the API; the source's "..." line separators are kept
 * but drawn in a lighter colour.
 */
export function TextLines({ text }: { text: string }) {
  const lines = textLines(text);
  return (
    <>
      {lines.map((line, i) => {
        if (/^-{5,}$/.test(line)) {
          return <span key={i} className="ln-rule" role="separator" aria-label="Notă" />;
        }
        const sep = /\s\.\.\.$/.exec(line);
        const body = sep ? line.slice(0, sep.index) : line;
        return (
          <span key={i} className={LIST_MARKER_RE.test(body) ? "ln ln-item" : "ln"}>
            {body}
            {sep ? (
              <span className="sep" aria-hidden="true">
                {" ..."}
              </span>
            ) : null}
          </span>
        );
      })}
    </>
  );
}
