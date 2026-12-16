import { describe, expect, it } from "vitest";
import { SourceAccessDeniedError } from "../../src/http/errors.js";
import { decodeHtmlText, MonitorulOficialClient, parseLatestActs } from "../../src/providers/monitorul-oficial/latest-acts.js";
import { classifyNotice } from "../../src/watch/watch-store.js";
import { readFixture } from "../helpers.js";

const excerpt = readFixture("monitoruloficial/2026-12-15/home-latest-acts.excerpt.html");

/** SYNTHETIC slide in the real markup, with our own values. */
function slide(o: { issue: string; date?: string; issuer?: string; title: string; nr?: string; href?: string }): string {
  return `<div class="swiper-slide">
    <div style="background-color:#F4F4F4;">
      <h4 style="margin-bottom:5px;"><a href="${o.href ?? `/Monitorul-Oficial--PI--${o.issue}--2026.html`}" target="_blank"><i class="fas fa-file-pdf fa-lg"></i>
        M. Of. nr. <strong>${o.issue}</strong> din <strong>${o.date ?? "16 Decembrie 2026"}</strong></a></h4>
      <p class="pemt">${o.issuer ?? "Guvernul României"}</p>
      <p style="text-align:justify;">${o.title}</p>
      <p class="pnr">${o.nr ?? "Nr. 60<br>12 Decembrie 2026"}</p>
    </div></div>`;
}
const page = (...slides: string[]) => `<html><h5>Cele mai recente acte publicate în Monitorul Oficial, Partea I.</h5><div class="swiper-wrapper">${slides.join("")}</div></section></html>`;

describe("parseLatestActs on the real home page (2026-12-15)", () => {
  const r = parseLatestActs(excerpt);

  it("reads all 12 listed acts", () => {
    expect(r.blockFound).toBe(true);
    expect(r.failures).toEqual([]);
    expect(r.records).toHaveLength(12);
  });

  it("reads issue, issuer, title and act number", () => {
    expect(r.records[0]).toEqual({
      issueNumber: "1024",
      issueDate: { year: 2026, month: 12, day: 15 },
      part: "I",
      issuer: "Autoritatea de Supraveghere Financiară",
      title: "Decizie privind aprobarea, la cerere, a suspendării activității companiei de brokeraj COMISASIG BROKER DE ASIGURARE - S.R.L.",
      actNumber: "1294",
      actDate: { year: 2026, month: 12, day: 7 },
      issueUrl: "https://monitoruloficial.ro/Monitorul-Oficial--PI--1024--2026.html",
    });
  });

  it("finds no watched act among them", () => {
    expect(r.records.map((x) => classifyNotice(x).watchKeys).flat()).toEqual([]);
  });
});

describe("parseLatestActs", () => {
  it("reports a missing block instead of an empty day", () => {
    expect(parseLatestActs("<html><body>Pagina principală</body></html>")).toEqual({ blockFound: false, records: [], failures: [] });
  });

  it("reads a Partea I bis issue", () => {
    const [x] = parseLatestActs(page(slide({ issue: "963 bis", title: "Ordin privind reglementările contabile" }))).records;
    expect(x).toMatchObject({ issueNumber: "963 bis", part: "I bis" });
  });

  it("keeps a malformed slide as a failure and reads the others", () => {
    const r = parseLatestActs(page(slide({ issue: "x12", title: "A" }), slide({ issue: "1030", title: "Hotărâre privind ceva" })));
    expect(r.records).toHaveLength(1);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]!.reason).toMatch(/issue number/);
  });

  it("removes thousands separators and accepts acts without a number", () => {
    const [a, b] = parseLatestActs(
      page(slide({ issue: "1030", title: "Ordin", nr: "Nr. 1.703<br>9 Decembrie 2026" }), slide({ issue: "1030", title: "Comunicat", nr: "" })),
    ).records;
    expect(a!.actNumber).toBe("1703");
    expect(b).toMatchObject({ actNumber: null, actDate: null });
  });

  it("classifies a fiscal notice from its title", () => {
    const [x] = parseLatestActs(page(slide({ issue: "1030", title: "Ordonanță de urgență pentru modificarea și completarea Legii nr. 227/2015 privind Codul fiscal" }))).records;
    expect(classifyNotice(x!)).toEqual({ watchKeys: ["codul-fiscal"], kind: "AMENDS", announce: ["codul-fiscal"] });
  });
});

describe("decodeHtmlText", () => {
  it("decodes entities, drops tags and fixes cedilla diacritics", () => {
    expect(decodeHtmlText("Ordin&nbsp;pentru &#8222;<b>Taxa</b>&#8221; &amp; ţară")).toBe("Ordin pentru „Taxa” & țară");
  });
});

describe("MonitorulOficialClient", () => {
  it("refuses a browser User-Agent", () => {
    expect(() => new MonitorulOficialClient({ userAgent: "Mozilla/5.0" })).toThrow(/honestly/);
  });

  it("sends its own User-Agent and maps 403", async () => {
    const seen: string[] = [];
    const client = new MonitorulOficialClient({
      userAgent: "lege-update-test/0",
      baseUrl: "https://mo.test",
      minIntervalMs: 1000,
      maxRetries: 0,
      fetchImpl: async (_url, init) => {
        seen.push(new Headers(init?.headers).get("user-agent") ?? "");
        return new Response("forbidden", { status: 403 });
      },
    });
    await expect(client.fetchHome()).rejects.toBeInstanceOf(SourceAccessDeniedError);
    expect(seen).toEqual(["lege-update-test/0"]);
  });
});
