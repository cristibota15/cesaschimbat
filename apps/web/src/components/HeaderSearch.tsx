"use client";

import { usePathname } from "next/navigation";

/** Compact search in the header; hidden where the page has its own search form. */
export function HeaderSearch() {
  const pathname = usePathname();
  if (pathname === "/" || pathname === "/cautare") return <div className="header-search-spacer" />;
  return (
    <form action="/cautare" method="get" role="search" className="header-search">
      <label htmlFor="header-q" className="visually-hidden">
        Caută în codurile fiscale
      </label>
      <input id="header-q" name="q" type="search" placeholder="Caută în coduri, de ex. taxare inversă" autoComplete="off" />
      <button type="submit">Caută</button>
    </form>
  );
}
