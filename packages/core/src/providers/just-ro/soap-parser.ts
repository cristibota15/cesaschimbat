import { XMLParser, XMLValidator } from "fast-xml-parser";
import { SourceFaultError, SourceFormatError } from "../../http/errors.js";
import type { RecordParseFailure, SourceActRecord } from "../types.js";

/**
 * Parsing for legislatie.just.ro FreeWebService SOAP responses.
 *
 * Shape documented by the third-party ro-eli-mcp project (see DATA_SOURCES.md):
 *   Envelope/Body/SearchResponse/SearchResult/Legi*
 *   Legi: DataVigoare, Emitent, LinkHtml, Numar, Publicatie, Text, TipAct, Titlu
 * Namespace prefixes vary, so matching is on local names.
 */

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: false,
  isArray: (name) => name === "Legi",
});

const LEGI_FRAGMENT = /<((?:[A-Za-z_][\w.-]*:)?)Legi(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/\1Legi>)/g;
const DETAIL_URL = /^https?:\/\/legislatie\.just\.ro\/Public\/DetaliiDocument(?:Afis)?\/(\d+)\/?$/i;

function parseXml(body: string): Record<string, unknown> {
  const valid = XMLValidator.validate(body);
  if (valid !== true) {
    throw new SourceFormatError(`Response is not well-formed XML: ${valid.err.msg} (line ${valid.err.line})`);
  }
  return parser.parse(body) as Record<string, unknown>;
}

function child(node: unknown, name: string): unknown {
  if (node && typeof node === "object" && name in node) {
    return (node as Record<string, unknown>)[name];
  }
  return undefined;
}

function text(node: unknown): string | null {
  if (node === undefined || node === null || node === "") return null;
  if (typeof node === "string") return node;
  if (typeof node === "number" || typeof node === "boolean") return String(node);
  // An element with only attributes or children; treat as missing text.
  return null;
}

function getBody(doc: Record<string, unknown>): unknown {
  const env = child(doc, "Envelope");
  const body = child(env, "Body");
  if (body === undefined) {
    throw new SourceFormatError("Missing SOAP Envelope/Body");
  }
  return body;
}

/** Throws SourceFaultError if the body carries a SOAP Fault. */
function throwIfFault(body: unknown, httpStatus: number | null): void {
  const fault = child(body, "Fault");
  if (fault === undefined) return;
  const faultString = text(child(fault, "faultstring")) ?? text(child(child(fault, "Reason"), "Text")) ?? "SOAP Fault";
  const faultCode = text(child(fault, "faultcode")) ?? text(child(child(fault, "Code"), "Value"));
  throw new SourceFaultError(faultString.trim(), faultCode, httpStatus);
}

export function parseTokenResponse(body: string, httpStatus: number | null = null): string {
  const soapBody = getBody(parseXml(body));
  throwIfFault(soapBody, httpStatus);
  const token = text(child(child(soapBody, "GetTokenResponse"), "GetTokenResult"));
  if (!token || !token.trim()) {
    throw new SourceFormatError("GetTokenResponse/GetTokenResult missing or empty");
  }
  return token.trim();
}

export function sourceIdentifierFromUrl(url: string): string | null {
  const m = DETAIL_URL.exec(url.trim());
  return m ? m[1]! : null;
}

export interface ParsedSearchResponse {
  records: SourceActRecord[];
  failures: RecordParseFailure[];
}

export function parseSearchResponse(body: string, httpStatus: number | null = null): ParsedSearchResponse {
  const soapBody = getBody(parseXml(body));
  throwIfFault(soapBody, httpStatus);

  const response = child(soapBody, "SearchResponse");
  if (response === undefined) {
    throw new SourceFormatError("Missing SearchResponse element");
  }
  const result = child(response, "SearchResult");
  if (result === undefined) {
    throw new SourceFormatError("Missing SearchResult element");
  }

  const fragments = [...body.matchAll(LEGI_FRAGMENT)].map((m) => m[0]);
  const parsedLegi = (child(result, "Legi") as unknown[] | undefined) ?? [];

  if (fragments.length !== parsedLegi.length) {
    // Raw fragments and parsed nodes must line up one-to-one, otherwise we
    // cannot attach the right raw XML to each record.
    throw new SourceFormatError(
      `Legi count mismatch: ${parsedLegi.length} parsed vs ${fragments.length} raw fragments`,
    );
  }

  const records: SourceActRecord[] = [];
  const failures: RecordParseFailure[] = [];

  parsedLegi.forEach((node, index) => {
    const r = recordFromLegi(node, fragments[index]!);
    if ("reason" in r) failures.push({ index, rawFragment: fragments[index]!, reason: r.reason });
    else records.push(r);
  });

  return { records, failures };
}

function recordFromLegi(node: unknown, rawFragment: string): SourceActRecord | { reason: string } {
  const linkHtml = text(child(node, "LinkHtml"))?.trim() ?? null;
  const rawTitle = text(child(node, "Titlu"));
  const rawText = text(child(node, "Text"));
  const rawActType = text(child(node, "TipAct"))?.trim() ?? null;

  const missing: string[] = [];
  if (!linkHtml) missing.push("LinkHtml");
  if (!rawTitle?.trim()) missing.push("Titlu");
  if (!rawActType) missing.push("TipAct");
  if (missing.length) return { reason: `Missing required field(s): ${missing.join(", ")}` };

  const sourceIdentifier = sourceIdentifierFromUrl(linkHtml!);
  if (!sourceIdentifier) return { reason: `Unrecognised LinkHtml format: ${linkHtml}` };

  return {
    sourceIdentifier,
    sourceUrl: `https://legislatie.just.ro/Public/DetaliiDocument/${sourceIdentifier}`,
    rawActType: rawActType!,
    rawNumber: text(child(node, "Numar"))?.trim() || null,
    rawTitle: rawTitle!,
    rawText: rawText ?? "",
    rawIssuingAuthority: text(child(node, "Emitent"))?.trim() || null,
    rawPublicationName: text(child(node, "Publicatie"))?.trim() || null,
    rawEffectiveDate: text(child(node, "DataVigoare"))?.trim() || null,
    rawFragment,
  };
}

/**
 * Re-reads one stored ACT_RECORD fragment (a single <Legi> element, as cut out
 * of a search response) into the same record the search parser produced.
 */
export function parseLegiFragment(fragment: string): SourceActRecord {
  const doc = parseXml(fragment);
  const node = (child(doc, "Legi") as unknown[] | undefined)?.[0];
  if (node === undefined) throw new SourceFormatError("Stored fragment is not a Legi element");
  const r = recordFromLegi(node, fragment);
  if ("reason" in r) throw new SourceFormatError(r.reason);
  return r;
}
