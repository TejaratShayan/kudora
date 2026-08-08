export type ClassValue = string | false | null | undefined;

/**
 * Minimal class joiner. Deliberately not `clsx` + `tailwind-merge`: adding two
 * dependencies to concatenate strings is not worth it, and conflicting-utility
 * merging is a crutch that hides components which are styling the same property
 * from two places. Where a variant needs to win, the component builds one
 * complete class string per variant instead of layering overrides.
 */
export function cn(...values: ClassValue[]): string {
  let out = '';
  for (const v of values) {
    if (!v) continue;
    out = out ? `${out} ${v}` : v;
  }
  return out;
}
