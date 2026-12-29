"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { codePath } from "@/lib/urls";

export interface CodeMenuGroup {
  name: string;
  codes: Array<{ key: string; label: string; citation: string }>;
}

/** "Coduri" in the main menu: a list of every code, grouped. Works without JavaScript; the script only closes it. */
export function CodesMenu({ groups }: { groups: CodeMenuGroup[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  const isCurrent = (key: string) => pathname === codePath(key) || pathname.startsWith(`${codePath(key)}/`);
  const current = groups.flatMap((g) => g.codes).find((c) => isCurrent(c.key));

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !ref.current?.open) return;
      ref.current.open = false;
      ref.current.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <details className="codes-menu" ref={ref}>
      <summary data-current={current ? "" : undefined}>{current?.label ?? "Coduri"}</summary>
      <div className="codes-menu-panel">
        {groups.map((g) => (
          <section key={g.name}>
            <h2>{g.name}</h2>
            <ul>
              {g.codes.map((c) => (
                <li key={c.key}>
                  <Link href={codePath(c.key)} aria-current={isCurrent(c.key) ? "page" : undefined} onClick={() => ref.current && (ref.current.open = false)}>
                    <span>{c.label}</span>
                    <small>{c.citation}</small>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}
