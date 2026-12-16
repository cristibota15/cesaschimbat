import type { ActType } from "@lege/db";
import { ACT_TYPE_SLUG } from "./act-type.js";
import { foldForMatching } from "./normalize.js";

export function slugify(input: string, maxWords = 12): string {
  return foldForMatching(input)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, maxWords)
    .join("-");
}

/**
 * "legea-53-2003", optionally followed by a common name ("legea-53-2003-codul-muncii").
 * Uniqueness is NOT guaranteed by this function: callers add a disambiguator
 * (the source identifier) when the base slug is already taken.
 */
export function baseActSlug(args: {
  actType: ActType;
  actNumber: string | null;
  actYear: number | null;
  commonName?: string | null;
}): string {
  const parts = [ACT_TYPE_SLUG[args.actType]];
  if (args.actNumber) parts.push(slugify(args.actNumber));
  if (args.actYear) parts.push(String(args.actYear));
  if (args.commonName) parts.push(slugify(args.commonName, 6));
  return parts.filter(Boolean).join("-");
}
