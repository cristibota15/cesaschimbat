import { describe, expect, it } from "vitest";
import { SourceFaultError, SourceFormatError } from "../../src/http/errors.js";
import {
  parseSearchResponse,
  parseTokenResponse,
  sourceIdentifierFromUrl,
} from "../../src/providers/just-ro/soap-parser.js";
import { realSearchFixture, syntheticAct, syntheticSearchResponse } from "../helpers.js";

describe("parseSearchResponse on the captured real response", () => {
  const { records, failures } = parseSearchResponse(realSearchFixture());

  it("extracts all three Legi records and no failures", () => {
    expect(failures).toEqual([]);
    expect(records.map((r) => [r.rawActType, r.sourceIdentifier])).toEqual([
      ["DECRET", "197400"],
      ["ORDIN", "198769"],
      ["HOTĂRÂRE", "199582"],
    ]);
  });

  it("keeps field values verbatim, including the source's lost diacritics", () => {
    const decret = records[0]!;
    expect(decret.rawIssuingAuthority).toBe("Pre?edintele României");
    expect(decret.rawEffectiveDate).toBe("2018-02-02");
    expect(decret.rawNumber).toBe("190");
    expect(decret.rawPublicationName).toBe("Monitorul Oficial");
    expect(decret.rawText).toContain("ARTICOL UNIC");
  });

  it("upgrades the document URL to https and keeps the numeric id", () => {
    expect(records[1]!.sourceUrl).toBe("https://legislatie.just.ro/Public/DetaliiDocument/198769");
  });

  it("attaches each record's own XML fragment", () => {
    for (const r of records) {
      expect(r.rawFragment.startsWith("<a:Legi>")).toBe(true);
      expect(r.rawFragment.endsWith("</a:Legi>")).toBe(true);
      expect(r.rawFragment).toContain(`DetaliiDocument/${r.sourceIdentifier}<`);
    }
  });
});

describe("parseSearchResponse edge cases", () => {
  it("returns no records for an empty SearchResult", () => {
    const empty =
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><SearchResponse xmlns="http://tempuri.org/"><SearchResult/></SearchResponse></s:Body></s:Envelope>';
    expect(parseSearchResponse(empty)).toEqual({ records: [], failures: [] });
  });

  it("reports a record with missing required fields as a failure instead of dropping it", () => {
    const body = syntheticSearchResponse([syntheticAct(1), syntheticAct(2, { LinkHtml: null }), syntheticAct(3, { TipAct: "" })]);
    const { records, failures } = parseSearchResponse(body);
    expect(records.map((r) => r.sourceIdentifier)).toEqual(["1"]);
    expect(failures.map((f) => f.index)).toEqual([1, 2]);
    expect(failures[0]!.reason).toMatch(/LinkHtml/);
    expect(failures[1]!.reason).toMatch(/TipAct/);
    expect(failures[0]!.rawFragment).toContain("<a:Legi>");
  });

  it("reports an unrecognised LinkHtml as a failure", () => {
    const body = syntheticSearchResponse([syntheticAct(5, { LinkHtml: "http://example.org/x/5" })]);
    const { failures } = parseSearchResponse(body);
    expect(failures[0]!.reason).toMatch(/Unrecognised LinkHtml/);
  });

  it("decodes XML entities in text", () => {
    const body = syntheticSearchResponse([syntheticAct(7, { Text: "Articolul 1 A & B <c>" })]);
    expect(parseSearchResponse(body).records[0]!.rawText).toBe("Articolul 1 A & B <c>");
  });

  it("throws SourceFormatError on malformed XML", () => {
    expect(() => parseSearchResponse("<s:Envelope><s:Body>")).toThrow(SourceFormatError);
  });

  it("throws SourceFormatError when the response shape changed", () => {
    const changed =
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><SearchV2Response><Items/></SearchV2Response></s:Body></s:Envelope>';
    expect(() => parseSearchResponse(changed)).toThrow(/Missing SearchResponse/);
  });

  it("throws SourceFormatError on an HTML error page", () => {
    expect(() => parseSearchResponse("<html><body><h1>403 Forbidden</h1></body></html>")).toThrow(SourceFormatError);
  });

  it("surfaces SOAP faults with their message", () => {
    const fault =
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring xml:lang="en-US">Invalid token</faultstring></s:Fault></s:Body></s:Envelope>';
    expect(() => parseSearchResponse(fault, 500)).toThrow(SourceFaultError);
    expect(() => parseSearchResponse(fault, 500)).toThrow("Invalid token");
  });
});

describe("parseTokenResponse", () => {
  it("reads GetTokenResult", () => {
    const body =
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetTokenResponse xmlns="http://tempuri.org/"><GetTokenResult>abc-123</GetTokenResult></GetTokenResponse></s:Body></s:Envelope>';
    expect(parseTokenResponse(body)).toBe("abc-123");
  });

  it("rejects an empty token", () => {
    const body =
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetTokenResponse xmlns="http://tempuri.org/"><GetTokenResult/></GetTokenResponse></s:Body></s:Envelope>';
    expect(() => parseTokenResponse(body)).toThrow(SourceFormatError);
  });
});

describe("sourceIdentifierFromUrl", () => {
  it.each([
    ["http://legislatie.just.ro/Public/DetaliiDocument/197400", "197400"],
    ["https://legislatie.just.ro/Public/DetaliiDocument/197400/", "197400"],
    ["https://legislatie.just.ro/Public/DetaliiDocumentAfis/197400", "197400"],
    ["https://evil.example/Public/DetaliiDocument/1", null],
    ["https://legislatie.just.ro/Public/DetaliiDocument/abc", null],
  ])("%s -> %s", (url, expected) => {
    expect(sourceIdentifierFromUrl(url)).toBe(expected);
  });
});
