// Browser-side calls. They go through the /api rewrite so the session cookie is first-party.

export type ClientResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string | null; body: Record<string, unknown> | null };

export async function clientApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<ClientResult<T>> {
  const method = init.method ?? "GET";
  const headers: Record<string, string> = { accept: "application/json" };
  if (method !== "GET" && method !== "HEAD") headers["x-lege-csrf"] = "1";
  if (init.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: "same-origin",
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    return { ok: false, status: 0, error: "NETWORK", body: null };
  }
  let body: unknown = null;
  if (res.status !== 204) {
    try {
      body = await res.json();
    } catch {
      body = null;
    }
  }
  if (res.ok) return { ok: true, status: res.status, data: body as T };
  const obj = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  return { ok: false, status: res.status, error: typeof obj?.["error"] === "string" ? obj["error"] : null, body: obj };
}

/** Romanian message for a failed account or assistant call. */
export function failureMessage(r: { status: number; error: string | null }): string {
  if (r.status === 0) return "Nu s-a putut contacta serverul. Verificați conexiunea și încercați din nou.";
  if (r.status === 401) return "Sesiunea a expirat. Autentificați-vă din nou.";
  if (r.status === 403) return "Cererea a fost refuzată.";
  if (r.status === 404 || r.status === 501) return "Această funcție nu este încă disponibilă. Revenim în curând.";
  if (r.status === 429) return "Prea multe cereri într-un timp scurt. Încercați din nou peste câteva minute.";
  if (r.status === 503) return "Serviciul este temporar indisponibil. Încercați din nou mai târziu.";
  return "A apărut o eroare neașteptată. Încercați din nou.";
}
