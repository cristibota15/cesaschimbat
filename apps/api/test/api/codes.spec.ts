import { consolidatedArticles, foldForMatching, latestChanges, parseConsolidatedPage, unitText } from "@lege/core";
import { createPrismaClient, type Db, type Prisma } from "@lege/db";
import { expect, test } from "@playwright/test";
import { TEST_DATABASE_URL } from "../../playwright.config";
import { CodeArticleResponse, CodeChangesResponse, CodeDetail, CodeList, CodeSearchResponse, ErrorBody } from "./schemas";

/*
 * SYNTHETIC consolidation of Codul fiscal: articles 330 and 331 (the latter
 * with two changes, one old text found, one from a gap in the portal's
 * history). Stored straight in the consolidated tables, against the act,
 * source and raw document the global seed made, and removed afterwards, so
 * the other files see the seed unchanged.
 */

// Same markup as packages/core/test/consolidated-pages.ts (another package's tests are outside this tsconfig).
const unit = (kind: string, label: string, body: string) =>
  `<span class="S_${kind}"><span class="S_${kind}_TTL">${label}</span> <span class="S_${kind}_BDY">${body}</span></span>`;
const note = (text: string) => `<span class="S_PAR" style="color:blue;">(${text})</span>`;
function page(body: string, history: string[]): string {
  const links = history.map((h) => {
    const [date, id] = h.split(":");
    return id ? `<a href='~/../../../Public/DetaliiDocument/${id}'>${date}</a><br/>` : `<a>${date}</a><br/>`;
  });
  return `<html><body><input type="hidden" id="id_act" value="316786" /><div id="istoric_fa">${links.join("")}</div>
<div id="div_Formaconsolidata"><span class="S_DEN">CODUL FISCAL din 8 septembrie 2015</span><span class="S_HDR">(Legea nr. 227/2015)</span>${body}</div></body></html>`;
}
const ART_331_NOW = unit(
  "TTL",
  `Titlul VII</span><span class="S_TTL_DEN">Taxa pe valoarea adăugată`,
  unit(
    "CAP",
    `Capitolul XIV</span><span class="S_CAP_DEN">Dispoziții comune`,
    unit(
      "ART",
      "Articolul 331",
      `<span class="S_PAR">Măsuri de simplificare</span>` +
        unit("ALN", "(1)", "Furnizorii aplică taxarea inversă.") +
        unit(
          "ALN",
          "(2)",
          "Se aplică pentru:" +
            unit("LIT", "a)", "livrarea de deșeuri;") +
            unit(
              "LIT",
              "l)",
              "livrarea de energie;" +
                note(
                  "la 24-12-2020, Litera l) din Alineatul (2) , Articolul 331 a fost completată de Punctul 9, Articolul I din LEGEA nr. 296 din 18 decembrie 2020, publicată în MONITORUL OFICIAL nr. 1269 din 21 decembrie 2020",
                ),
            ),
        ) +
        unit(
          "ALN",
          "(6)",
          "Prevederile alin. (2) se aplică până la data de 31 decembrie 2030 inclusiv." +
            note(
              "la 11-12-2026, Alineatul (6) din Articolul 331 a fost modificat de Punctul 3, Articolul I din ORDONANȚA DE URGENȚĂ nr. 52 din 11 decembrie 2026, publicată în MONITORUL OFICIAL nr. 1019 din 11 decembrie 2026",
            ),
        ),
    ),
  ),
);

const GAP_NOTE =
  "la 01-01-2019, Alineatul (1) din Articolul 330 a fost modificat de Punctul 1, Articolul I din ORDONANȚA DE URGENȚĂ nr. 114 din 28 decembrie 2018, publicată în MONITORUL OFICIAL nr. 1116 din 29 decembrie 2018";
const ART_330 = unit("ART", "Articolul 330", `<span class="S_PAR">Regimul special</span>` + unit("ALN", "(1)", "Persoanele impozabile aplică regimul special." + note(GAP_NOTE)));
const HISTORY = ["11.12.2026", "25.10.2026:315385", "21.01.2021:234680", "06.12.2016:184312"];

let db: Db;
let textId = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  db = createPrismaClient(TEST_DATABASE_URL);
  const parsed = parseConsolidatedPage(page(ART_330 + ART_331_NOW, HISTORY));
  const act = await db.legalAct.findFirstOrThrow({ select: { id: true } });
  const raw = await db.rawSourceDocument.findFirstOrThrow({ select: { id: true, sourceId: true } });
  const articles = consolidatedArticles(parsed);
  const changes = articles.flatMap((a) => latestChanges(a));
  const text = await db.consolidatedText.create({
    data: {
      watchKey: "codul-fiscal",
      legalActId: act.id,
      sourceId: raw.sourceId,
      pageId: "171282",
      documentId: parsed.documentId,
      asOf: new Date("2026-12-11"),
      title: parsed.title,
      subtitle: parsed.subtitle,
      history: parsed.history.map((h) => ({
        documentId: h.documentId,
        date: `${h.date.year}-${String(h.date.month).padStart(2, "0")}-${String(h.date.day).padStart(2, "0")}`,
      })) as Prisma.InputJsonValue,
      preamble: [] as Prisma.InputJsonValue,
      contentHash: "f".repeat(64),
      articleCount: articles.length,
      changeCount: changes.length,
      isCurrent: true,
      rawSourceDocumentId: raw.id,
      fetchedAt: new Date(),
      lastCheckedAt: new Date(),
    },
  });
  textId = text.id;
  await db.consolidatedArticle.createMany({
    data: articles.map((a, position) => ({
      consolidatedTextId: text.id,
      articleKey: a.key,
      kind: a.kind,
      position,
      label: a.label,
      title: a.title,
      divisions: a.divisions,
      body: a.unit as unknown as Prisma.InputJsonValue,
      text: unitText(a.unit),
      searchText: foldForMatching(`${a.label} ${a.title} ${unitText(a.unit)}`),
    })),
  });
  const old: Record<string, Partial<Prisma.ConsolidatedChangeCreateManyInput>> = {
    "331|(6)": { oldStatus: "FOUND", oldText: "(6) Prevederile alin. (2) se aplică până la data de 31 decembrie 2026 inclusiv.", oldAsOf: new Date("2026-10-25"), oldDocumentId: "315385" },
    "331|(2)|l)": { oldStatus: "NEW_PROVISION" },
    "330|(1)": { oldStatus: "FOUND", oldText: "(1) Persoanele impozabile pot aplica regimul special.", oldAsOf: new Date("2016-12-06"), oldDocumentId: "184312" },
  };
  await db.consolidatedChange.createMany({
    data: changes.map((c) => ({
      consolidatedTextId: text.id,
      articleKey: c.articleKey,
      provisionKey: c.provisionKey,
      label: c.label,
      position: c.position,
      op: c.details.op,
      effectiveDate: new Date(Date.UTC(c.note.date.year, c.note.date.month - 1, c.note.date.day)),
      note: c.note.text,
      byActHeading: c.details.byAct?.heading ?? null,
      newText: c.newText,
      oldStatus: "PENDING",
      ...old[`${c.articleKey}|${c.provisionKey}`],
    })),
  });
});

test.afterAll(async () => {
  // Articles and changes go with the text (ON DELETE CASCADE).
  if (textId) await db.consolidatedText.delete({ where: { id: textId } });
  await db.$disconnect();
});

test("lists the fiscal codes, with the consolidation date of those already read", async ({ request }) => {
  const res = await request.get("/v1/codes");
  expect(res.status()).toBe(200);
  const body = CodeList.parse(await res.json());
  expect(body.items.map((i) => i.key).sort()).toEqual(["codul-de-procedura-fiscala", "codul-fiscal", "normele-codului-fiscal"]);
  expect(body.items.find((i) => i.key === "codul-fiscal")).toMatchObject({ asOf: "2026-12-11", articleCount: 2, changeCount: 3 });
  expect(body.items.find((i) => i.key === "normele-codului-fiscal")).toMatchObject({ asOf: null });
});

test("a code has its table of contents with change counts", async ({ request }) => {
  const body = CodeDetail.parse(await (await request.get("/v1/codes/codul-fiscal")).json());
  expect(body.articles.map((a) => [a.key, a.title, a.changeCount])).toEqual([
    ["330", "Regimul special", 1],
    ["331", "Măsuri de simplificare", 2],
  ]);
});

test("an article has its keyed text and its changes, old against new", async ({ request }) => {
  const body = CodeArticleResponse.parse(await (await request.get("/v1/codes/codul-fiscal/articles/331")).json());
  expect(body.article).toMatchObject({ label: "Articolul 331", divisions: ["Titlul VII Taxa pe valoarea adăugată", "Capitolul XIV Dispoziții comune"] });
  expect(body.article.body.children.map((c) => c.key)).toEqual(["par#1", "(1)", "(2)", "(6)"]);
  expect(body.prev).toEqual({ key: "330", label: "Articolul 330" });
  expect(body.next).toBeNull();
  const six = body.changes.find((c) => c.provisionKey === "(6)")!;
  expect(six).toMatchObject({ op: "MODIFIED", oldStatus: "FOUND", oldAsOf: "2026-10-25", oldGapUntil: null, oldSourceUrl: "https://legislatie.just.ro/Public/DetaliiDocument/315385" });
  expect(six.diff!.filter((p) => p.type !== "same").map((p) => [p.type, p.text])).toEqual([
    ["removed", "2026"],
    ["added", "2030"],
  ]);
  expect(body.changes.find((c) => c.provisionKey === "(2)|l)")).toMatchObject({ op: "INSERTED", oldStatus: "NEW_PROVISION", diff: null });
});

test("an old text from before a gap in the portal's history says so", async ({ request }) => {
  const body = CodeArticleResponse.parse(await (await request.get("/v1/codes/codul-fiscal/articles/330")).json());
  expect(body.changes[0]).toMatchObject({ oldAsOf: "2016-12-06", oldGapUntil: "2021-01-21" });
});

test("changes list newest first", async ({ request }) => {
  const body = CodeChangesResponse.parse(await (await request.get("/v1/codes/codul-fiscal/changes?limit=2")).json());
  expect(body.total).toBe(3);
  expect(body.items.map((c) => c.effectiveDate)).toEqual(["2026-12-11", "2020-12-24"]);
});

test("search finds articles by words and by citation", async ({ request }) => {
  const words = CodeSearchResponse.parse(await (await request.get("/v1/codes/search?q=regimul%20special")).json());
  expect(words.items.map((i) => i.articleKey)).toEqual(["330"]);
  const cite = CodeSearchResponse.parse(await (await request.get("/v1/codes/search?q=art.%20331")).json());
  expect(cite.items.map((i) => i.articleKey)).toEqual(["331"]);
  expect((await request.get("/v1/codes/search?q=x")).status()).toBe(400);
});

test("unknown codes, unread codes and missing articles are 404", async ({ request }) => {
  for (const [path, error] of [
    ["/v1/codes/codul-penal", "CODE_NOT_FOUND"],
    ["/v1/codes/normele-codului-fiscal", "CONSOLIDATION_NOT_FOUND"],
    ["/v1/codes/codul-fiscal/articles/999", "ARTICLE_NOT_FOUND"],
    ["/v1/codes/codul-fiscal/articles/..%2F331", "ARTICLE_NOT_FOUND"],
  ] as const) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(404);
    expect(ErrorBody.parse(await res.json()).error, path).toBe(error);
  }
});

test("a long provision is compared line by line, quickly and losslessly", async ({ request }) => {
  // A 200 000-character annex once held the API for minutes with a word diff over the whole text.
  const rows = Array.from({ length: 3000 }, (_, i) => `${i + 1}. Rândul ${i + 1} din anexă, cu text de completare pentru volum.`);
  const oldText = rows.join("\n");
  const newText = [...rows.slice(0, 1500), "1500^1. Rând nou.", ...rows.slice(1500).map((r, i) => (i === 10 ? r.replace("volum", "volum modificat") : r))].join("\n") + "\nRând final.";
  const change = await db.consolidatedChange.create({
    data: {
      consolidatedTextId: textId,
      articleKey: "330",
      provisionKey: "anexa-lunga",
      label: "test",
      position: 99,
      op: "MODIFIED",
      effectiveDate: new Date("2026-12-01"),
      note: "test",
      newText,
      oldText,
      oldStatus: "FOUND",
      oldAsOf: new Date("2026-10-25"),
    },
  });
  try {
    const started = Date.now();
    const body = CodeArticleResponse.parse(await (await request.get("/v1/codes/codul-fiscal/articles/330")).json());
    expect(Date.now() - started).toBeLessThan(3000);
    const diff = body.changes.find((c) => c.provisionKey === "anexa-lunga")!.diff!;
    expect(diff.filter((p) => p.type !== "added").map((p) => p.text).join("")).toBe(oldText);
    expect(diff.filter((p) => p.type !== "removed").map((p) => p.text).join("")).toBe(newText);
    expect(diff.filter((p) => p.type === "added").map((p) => p.text)).toEqual(["1500^1. Rând nou.\n", " modificat", "\nRând final."]);
  } finally {
    await db.consolidatedChange.delete({ where: { id: change.id } });
  }
});
