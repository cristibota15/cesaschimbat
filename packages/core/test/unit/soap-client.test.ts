import { describe, expect, it, vi } from "vitest";
import {
  SourceAccessDeniedError,
  SourceFormatError,
  SourceHttpError,
  SourceUnavailableError,
} from "../../src/http/errors.js";
import { JustRoSoapProvider } from "../../src/providers/just-ro/provider.js";
import { buildSearchEnvelope, JustRoSoapClient } from "../../src/providers/just-ro/soap-client.js";
import { realSearchFixture } from "../helpers.js";

const TOKEN_BODY =
  '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetTokenResponse xmlns="http://tempuri.org/"><GetTokenResult>tok-1</GetTokenResult></GetTokenResponse></s:Body></s:Envelope>';
const FAULT_BODY =
  '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>Token expired</faultstring></s:Fault></s:Body></s:Envelope>';

function xml(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { "content-type": "text/xml; charset=utf-8", ...headers } });
}

function makeClient(fetchImpl: typeof fetch, extra: Partial<ConstructorParameters<typeof JustRoSoapClient>[0]> = {}) {
  return new JustRoSoapClient({
    userAgent: "lege-update-test/0.0",
    minIntervalMs: 0,
    maxRetries: 2,
    fetchImpl,
    retry: { sleep: async () => undefined, random: () => 0 },
    ...extra,
  });
}

function actionOf(init: RequestInit | undefined): string {
  return String((init?.headers as Record<string, string>)["SOAPAction"]);
}

describe("buildSearchEnvelope", () => {
  it("escapes user input and sends empty elements for unset fields", () => {
    const env = buildSearchEnvelope({ title: 'a<b & "c"' }, 2, 10, "t&k");
    expect(env).toContain("<free:SearchTitlu>a&lt;b &amp; &quot;c&quot;</free:SearchTitlu>");
    expect(env).toContain("<free:SearchAn/>");
    expect(env).toContain("<free:NumarPagina>2</free:NumarPagina>");
    expect(env).toContain("<tem:tokenKey>t&amp;k</tem:tokenKey>");
  });

  it("rejects invalid page numbers", () => {
    expect(() => buildSearchEnvelope({}, 0, 10, "t")).toThrow(RangeError);
  });
});

describe("JustRoSoapClient", () => {
  it("gets a token once and reuses it", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      actionOf(init).endsWith('GetToken"') ? xml(TOKEN_BODY) : xml(realSearchFixture()),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.search({ year: 2018, number: 190 }, 1, 10);
    await client.search({ year: 2018, number: 190 }, 2, 10);
    const actions = fetchImpl.mock.calls.map((c) => actionOf(c[1]));
    expect(actions.filter((a) => a.endsWith('GetToken"'))).toHaveLength(1);
    expect(actions.filter((a) => a.endsWith('Search"'))).toHaveLength(2);
  });

  it("identifies itself with the configured User-Agent", async () => {
    const fetchImpl = vi.fn(async () => xml(TOKEN_BODY));
    await makeClient(fetchImpl as unknown as typeof fetch).getToken();
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("lege-update-test/0.0");
  });

  it("maps 403 to SourceAccessDeniedError without retrying", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>403 Forbidden</html>", { status: 403, headers: { "content-type": "text/html" } }));
    await expect(makeClient(fetchImpl as unknown as typeof fetch).getToken()).rejects.toBeInstanceOf(SourceAccessDeniedError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries 503 then succeeds", async () => {
    let n = 0;
    const fetchImpl = vi.fn(async () => (n++ < 2 ? new Response("busy", { status: 503 }) : xml(TOKEN_BODY)));
    await expect(makeClient(fetchImpl as unknown as typeof fetch).getToken()).resolves.toBe("tok-1");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up after maxRetries on persistent network errors", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(makeClient(fetchImpl as unknown as typeof fetch).getToken()).rejects.toBeInstanceOf(SourceUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("times out slow responses", async () => {
    const fetchImpl = vi.fn(
      (_u: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch, { timeoutMs: 20, maxRetries: 0 });
    await expect(client.getToken()).rejects.toThrow(/timeout after 20 ms/);
  });

  it("refreshes the token once when Search returns a SOAP fault", async () => {
    let searches = 0;
    const fetchImpl = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      if (actionOf(init).endsWith('GetToken"')) return xml(TOKEN_BODY);
      return searches++ === 0 ? xml(FAULT_BODY, 500) : xml(realSearchFixture());
    });
    const res = await makeClient(fetchImpl as unknown as typeof fetch).search({ number: 190 }, 1, 10);
    expect(res.body).toContain("SearchResponse");
    expect(fetchImpl.mock.calls.filter((c) => actionOf(c[1]).endsWith('GetToken"'))).toHaveLength(2);
  });

  it("treats a 404 as a non-retryable HTTP error", async () => {
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 404 }));
    await expect(makeClient(fetchImpl as unknown as typeof fetch).getToken()).rejects.toBeInstanceOf(SourceHttpError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("JustRoSoapProvider", () => {
  it("declares only documented capabilities", () => {
    const p = new JustRoSoapProvider({ userAgent: "t" });
    expect([...p.capabilities].sort()).toEqual(["search", "search.fullText"]);
    expect(p.authoritative).toBe(true);
  });

  it("returns parsed records together with the raw payload", async () => {
    const fetchImpl = vi.fn(async (_u: string | URL | Request, init?: RequestInit) =>
      actionOf(init).endsWith('GetToken"') ? xml(TOKEN_BODY) : xml(realSearchFixture()),
    );
    const p = new JustRoSoapProvider(makeClient(fetchImpl as unknown as typeof fetch));
    const page = await p.searchPage({ year: 2018, number: 190 }, 1);
    expect(page.records).toHaveLength(3);
    expect(page.isLastPage).toBe(true);
    expect(page.raw.body).toBe(realSearchFixture());
    expect(page.raw.requestSummary).toMatchObject({ operation: "Search", page: 1 });
  });

  it("attaches the raw payload to format errors", async () => {
    const fetchImpl = vi.fn(async (_u: string | URL | Request, init?: RequestInit) =>
      actionOf(init).endsWith('GetToken"') ? xml(TOKEN_BODY) : xml("<html>maintenance</html>"),
    );
    const p = new JustRoSoapProvider(makeClient(fetchImpl as unknown as typeof fetch));
    const err = await p.searchPage({}, 1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceFormatError);
    expect((err as SourceFormatError).rawPayload?.body).toBe("<html>maintenance</html>");
  });

  it("reports ACCESS_DENIED availability on 403", async () => {
    const fetchImpl = vi.fn(async () => new Response("Forbidden", { status: 403 }));
    const p = new JustRoSoapProvider(makeClient(fetchImpl as unknown as typeof fetch));
    await expect(p.checkAvailability()).resolves.toMatchObject({ status: "ACCESS_DENIED" });
  });
});
