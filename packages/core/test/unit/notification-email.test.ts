import { describe, expect, it } from "vitest";
import { composeNotificationEmail, describeNotification } from "../../src/accounts/notification-email.js";

const WEB = "https://lege.example";
const at = new Date("2026-12-15T10:00:00Z");

describe("describeNotification", () => {
  it("a fiscal update names the watched act, the kind, the act and its gazette", () => {
    const lines = describeNotification(
      {
        kind: "watch.update",
        createdAt: at,
        payload: {
          watchKey: "codul-fiscal",
          commonName: "Codul fiscal",
          kind: "AMENDS",
          slug: "oug-52-2026",
          title: "ORDONANȚĂ DE URGENȚĂ nr. 52 din 10 decembrie 2026",
          publication: { number: "1019", date: "2026-12-11", part: "I" },
        },
      },
      WEB,
    );
    expect(lines).toEqual([
      "Codul fiscal: act de modificare",
      "ORDONANȚĂ DE URGENȚĂ nr. 52 din 10 decembrie 2026",
      "Monitorul Oficial, Partea I, nr. 1019 din 11.12.2026",
      "Versiune veche vs nouă: https://lege.example/acte/oug-52-2026/modificari",
    ]);
  });

  it("a Monitorul Oficial notice says the text is not yet available and keeps Partea I bis", () => {
    const lines = describeNotification(
      {
        kind: "watch.mo_notice",
        createdAt: at,
        payload: { commonName: "Codul fiscal", title: "Ordin pentru aprobarea…", issue: { number: "963 bis", date: "2026-12-15", part: "I bis" } },
      },
      WEB,
    );
    expect(lines[0]).toContain("textul nu este încă disponibil");
    expect(lines).toContain("Monitorul Oficial, Partea I bis, nr. 963 bis din 15.12.2026");
    expect(lines.at(-1)).toBe("https://lege.example/ultimele-modificari");
  });

  it("a new version gives the reason and the act link; unknown kinds degrade to the title", () => {
    expect(describeNotification({ kind: "act.new_version", createdAt: at, payload: { slug: "a b", title: "Legea X", reason: "source" } }, WEB)).toEqual([
      "Legea X: text nou preluat din sursa oficială",
      "https://lege.example/acte/a%20b",
    ]);
    expect(describeNotification({ kind: "other", createdAt: at, payload: null }, WEB)).toEqual(["Notificare nouă"]);
  });
});

describe("composeNotificationEmail", () => {
  const user = { email: "ana@example.ro", unsubscribeToken: "6f1c2c1e-1111-4222-8333-944455556666" };
  const item = { kind: "act.new_version", createdAt: at, payload: { slug: "x", title: "Legea X", reason: "source" } };

  it("one item: singular subject, unsubscribe link in the body and the List-Unsubscribe header", () => {
    const e = composeNotificationEmail(user, [item], { webUrl: WEB });
    expect(e.to).toBe("ana@example.ro");
    expect(e.subject).toBe("O noutate pentru actele favorite");
    const unsub = "https://lege.example/dezabonare?t=6f1c2c1e-1111-4222-8333-944455556666";
    expect(e.text).toContain(unsub);
    expect(e.headers["List-Unsubscribe"]).toBe(`<${unsub}>`);
    expect(e.text).toContain("* Legea X: text nou preluat din sursa oficială");
    expect(e.text).toContain("https://lege.example/cont/notificari");
  });

  it("counts items left out of the email", () => {
    const e = composeNotificationEmail(user, [item, item], { webUrl: WEB, more: 3 });
    expect(e.subject).toBe("5 noutăți pentru actele favorite");
    expect(e.text).toContain("Încă 3 notificări în cont.");
  });
});
