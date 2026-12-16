import { VALIDATION_STATUS, VERSION_KIND } from "@/lib/labels";
import type { ValidationStatus, VersionKind } from "@/lib/types";

/** Shapes differ per tone so the status is readable without colour. */
function ToneMark({ tone }: { tone: "ok" | "neutral" | "warn" | "bad" }) {
  const common = { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": true, focusable: false } as const;
  switch (tone) {
    case "ok":
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="5.25" fill="currentColor" />
          <path d="M3.4 6.2l1.8 1.8 3.4-3.6" stroke="var(--paper)" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "warn":
      return (
        <svg {...common}>
          <path d="M6 1l5.2 9.5H.8z" fill="currentColor" />
          <path d="M6 4.6v2.6" stroke="var(--paper)" strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="6" cy="8.7" r=".8" fill="var(--paper)" />
        </svg>
      );
    case "bad":
      return (
        <svg {...common}>
          <rect x=".75" y=".75" width="10.5" height="10.5" rx="1.5" fill="currentColor" />
          <path d="M4 4l4 4M8 4l-4 4" stroke="var(--paper)" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
  }
}

export function ValidationBadge({ status, compact = false }: { status: ValidationStatus; compact?: boolean }) {
  const info = VALIDATION_STATUS[status] ?? { label: status, tone: "neutral" as const, explanation: "" };
  return (
    <span className={`badge badge-${info.tone}${compact ? " badge-compact" : ""}`} title={compact ? info.explanation : undefined}>
      <ToneMark tone={info.tone} />
      <span>{info.label}</span>
    </span>
  );
}

export function KindBadge({ kind, compact = false }: { kind: VersionKind; compact?: boolean }) {
  const info = VERSION_KIND[kind] ?? { label: kind, official: false, explanation: "" };
  return (
    <span className={`badge badge-kind${info.official ? "" : " badge-kind-unofficial"}${compact ? " badge-compact" : ""}`} title={compact ? info.explanation : undefined}>
      <span>{info.label}</span>
    </span>
  );
}
