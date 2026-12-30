import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

// Requires the API on API_URL with Codul muncii imported (pnpm import:search, see README).
const CODUL_MUNCII = "/acte/codul-muncii-2003-128647";

test("home page shows the search and the catalogue", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Legislația României");
  await expect(page.getByRole("heading", { name: "Coduri" })).toBeVisible();
  await page.getByLabel("Căutați în acte și articole").fill("concediu de odihna");
  await page.getByRole("button", { name: "Caută" }).first().click();
  await expect(page).toHaveURL(/\/cautare\?q=concediu/);
  await expect(page.locator(".result-summary")).toContainText("găsite");
  await expect(page.locator(".snippet mark").first()).toBeVisible();
});

test("act page shows provenance, status and the text; an article link lands on the article", async ({ page }) => {
  await page.goto(CODUL_MUNCII);
  await expect(page.locator(".act-ref")).toHaveText("Cod din 2003");
  await expect(page.locator(".provenance-status .badge").first()).toBeVisible();
  await expect(page.locator(".authentic-note")).toContainText("Monitorul Oficial");
  await expect(page.locator("article.art").first()).toBeVisible();
  await page.goto(`${CODUL_MUNCII}/articolul/144`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("144");
  await page.getByRole("link", { name: "În textul complet" }).click();
  await expect(page).toHaveURL(/#art-144$/);
});

test("versions page lists stored versions", async ({ page }) => {
  await page.goto(`${CODUL_MUNCII}/versiuni`);
  await expect(page.locator("table.data-table tbody tr").first()).toBeVisible();
  await expect(page.locator("tbody strong", { hasText: "afișată" })).toHaveCount(1);
});

test("acts list filters by type", async ({ page }) => {
  await page.goto("/acte?tip=COD");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Coduri");
  const refs = await page.locator(".act-item-meta span:first-child").allTextContents();
  expect(refs.length).toBeGreaterThan(0);
  for (const r of refs) expect(r).toMatch(/^Cod/);
});

test("unknown act is a 404 page in Romanian", async ({ page }) => {
  const res = await page.goto("/acte/nu-exista-acest-act");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pagina nu a fost găsită");
});

test("sign in with an emailed link, save an article, follow an act, sign out", async ({ page }) => {
  const email = `e2e-${randomUUID().slice(0, 8)}@example.test`;
  await page.goto("/autentificare");
  await page.getByLabel("Adresa de e-mail").fill(email);
  await page.getByRole("button", { name: "Trimite linkul" }).click();
  // Outside production the API returns the link instead of mailing it.
  const link = page.getByRole("link", { name: "deschideți linkul de autentificare" });
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  await page.goto(new URL(href!).pathname + new URL(href!).search);
  await page.getByRole("button", { name: "Intră în cont" }).click();
  await expect(page).toHaveURL(/\/cont$/);
  await expect(page.getByText(email).first()).toBeVisible();

  await page.goto(`${CODUL_MUNCII}/articolul/144`);
  await page.getByRole("button", { name: "Salvează" }).click();
  await expect(page.locator(".toast")).toContainText("salvat");

  await page.goto(CODUL_MUNCII);
  const follow = page.getByRole("button", { name: "Adaugă la favorite" });
  await expect(follow).toBeEnabled();
  await follow.click();
  await expect(page.getByRole("button", { name: "Scoate din favorite" })).toBeVisible();

  await page.goto("/cont");
  await expect(page.locator("#marcaje .act-item")).toHaveCount(1);
  await expect(page.locator("#alerte .act-item")).toHaveCount(1);

  await page.getByRole("button", { name: "Ieșire din cont" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("link", { name: "Autentificare" })).toBeVisible();
});

test("latest changes page renders, and the old address leads to it", async ({ page }) => {
  await page.goto("/fiscal");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ultimele modificări");
  await expect(page).toHaveURL(/\/ultimele-modificari$/);
  await expect(page.getByRole("link", { name: "Toate codurile" })).toBeVisible();
});
