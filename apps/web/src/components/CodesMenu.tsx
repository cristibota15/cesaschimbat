"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { codePath } from "@/lib/urls";

export interface CodeMenuGroup {
  name: string;
  codes: Array<{ key: string; label: string; citation: string }>;
}

/** One list of the main menu ("Coduri", "Proceduri", "Norme"). Works without JavaScript; the script only closes it. */
export function CodesMenu({ group }: { group: CodeMenuGroup }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  const isCurrent = (key: string) => pathname === codePath(key) || pathname.startsWith(`${codePath(key)}/`);
  const current = group.codes.some((c) => isCurrent(c.key));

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
    <details className="codes-menu" name="meniu-coduri" ref={ref}>
      <summary data-current={current ? "" : undefined}>{group.name}</summary>
      <ul className="codes-menu-panel">
        {group.codes.map((c) => (
          <li key={c.key}>
            <Link href={codePath(c.key)} aria-current={isCurrent(c.key) ? "page" : undefined} onClick={() => ref.current && (ref.current.open = false)}>
              <span>{c.label}</span>
              <small>{c.citation}</small>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
