import { Fragment } from "react";

const START = "\u0001";
const END = "\u0002";

/**
 * Renders search text whose matches the API wrapped in \u0001…\u0002.
 * The text is never interpreted as HTML.
 */
export function Highlight({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let rest = text;
  let i = 0;
  while (rest.length > 0) {
    const s = rest.indexOf(START);
    if (s === -1) {
      out.push(<Fragment key={i}>{strip(rest)}</Fragment>);
      break;
    }
    if (s > 0) out.push(<Fragment key={i++}>{strip(rest.slice(0, s))}</Fragment>);
    const e = rest.indexOf(END, s + 1);
    const marked = e === -1 ? rest.slice(s + 1) : rest.slice(s + 1, e);
    out.push(<mark key={i++}>{strip(marked)}</mark>);
    rest = e === -1 ? "" : rest.slice(e + 1);
  }
  return <>{out}</>;
}

function strip(s: string): string {
  return s.replaceAll(START, "").replaceAll(END, "");
}

/** Plain text without markers (for titles and attributes). */
export function stripMarkers(s: string): string {
  return strip(s);
}
