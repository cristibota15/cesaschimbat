import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const FIXTURE_DIR = resolve(__dirname, "fixtures");

export function readFixture(relativePath: string): string {
  return readFileSync(resolve(FIXTURE_DIR, relativePath), "utf8");
}

/** The real (third-party captured) Search response. See fixtures/third-party/ro-eli-mcp/PROVENANCE.md. */
export function realSearchFixture(): string {
  return readFixture("third-party/ro-eli-mcp/search_2018_190.xml");
}

export interface SyntheticLegi {
  DataVigoare?: string | null;
  Emitent?: string | null;
  LinkHtml?: string | null;
  Numar?: string | null;
  Publicatie?: string | null;
  Text?: string | null;
  TipAct?: string | null;
  Titlu?: string | null;
}

function escape(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * SYNTHETIC test data in the documented response shape. Not legislation:
 * titles and texts built with this helper are invented for tests only.
 */
export function syntheticSearchResponse(records: SyntheticLegi[]): string {
  const legi = records
    .map((r) => {
      const fields = (["DataVigoare", "Emitent", "LinkHtml", "Numar", "Publicatie", "Text", "TipAct", "Titlu"] as const)
        .map((k) => {
          const v = r[k];
          if (v === undefined) return "";
          if (v === null) return `<a:${k} i:nil="true"/>`;
          return `<a:${k}>${escape(v)}</a:${k}>`;
        })
        .join("");
      return `<a:Legi>${fields}</a:Legi>`;
    })
    .join("");
  return (
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
    '<SearchResponse xmlns="http://tempuri.org/"><SearchResult xmlns:a="http://schemas.datacontract.org/2004/07/FreeWebService" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">' +
    legi +
    "</SearchResult></SearchResponse></s:Body></s:Envelope>"
  );
}

/** A synthetic act with two articles. Clearly fake: "TEST" in the title. */
export function syntheticAct(id: number, overrides: SyntheticLegi = {}): SyntheticLegi {
  return {
    DataVigoare: "2020-03-10",
    Emitent: "Parlamentul",
    LinkHtml: `http://legislatie.just.ro/Public/DetaliiDocument/${id}`,
    Numar: String(id % 1000),
    Publicatie: "Monitorul Oficial",
    TipAct: "LEGE",
    Titlu: ` LEGE nr. ${id % 1000} din 2 martie 2020  privind un act de TEST sintetic      EMITENT      Parlamentul       PUBLICAT ÎN \n Monitorul Oficial nr. 180 din 05 martie 2020     `,
    Text:
      ` LEGE nr. ${id % 1000} din 2 martie 2020  privind un act de TEST sintetic   \n\t + \n  Articolul 1      Prima prevedere de test.  \n\t + \n  Articolul 2       (1)     Primul alineat de test.    (2)     Al doilea alineat de test.   `,
    ...overrides,
  };
}
