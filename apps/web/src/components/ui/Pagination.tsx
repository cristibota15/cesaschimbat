import Link from "next/link";

/** Page links; `href(n)` builds the URL of page n. */
export function Pagination({ page, totalPages, href, label = "Paginare" }: { page: number; totalPages: number; href: (n: number) => string; label?: string }) {
  if (totalPages <= 1) return null;
  const shown = new Set([1, totalPages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= totalPages));
  const nums = [...shown].sort((a, b) => a - b);
  const items: Array<number | "gap"> = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1]! > 1) items.push("gap");
    items.push(n);
  });
  return (
    <nav className="pagination" aria-label={label}>
      <ul>
        {page > 1 ? (
          <li>
            <Link href={href(page - 1)} rel="prev">
              ← Înapoi
            </Link>
          </li>
        ) : null}
        {items.map((n, i) =>
          n === "gap" ? (
            <li key={`g${i}`} className="gap" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={n}>
              {n === page ? (
                <span aria-current="page">{n}</span>
              ) : (
                <Link href={href(n)} aria-label={`Pagina ${n}`}>
                  {n}
                </Link>
              )}
            </li>
          ),
        )}
        {page < totalPages ? (
          <li>
            <Link href={href(page + 1)} rel="next">
              Înainte →
            </Link>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
