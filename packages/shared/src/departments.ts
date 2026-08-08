/**
 * Canonical departments and the Active Directory strings that map onto them.
 *
 * The live directory holds 17 distinct `department` values for 11 real
 * departments, including two straight misspellings. Grouping leaderboards or the
 * admin heatmap on the raw string splits a team in two and silently corrupts the
 * per-head-count normalisation that §6.3 relies on — which is exactly the metric
 * small teams win on.
 *
 * This map is the shared source of truth for BOTH the Prisma seed and
 * infra/ldap/export-from-ad.mjs, so the database and the offline directory can
 * never disagree about which team someone is on.
 *
 * Unmapped values are NOT guessed: the sync surfaces them in the admin panel as a
 * review queue.
 */

export interface DepartmentDef {
  slug: string;
  /** i18n label. Persian is the primary display locale for this deployment. */
  name: { en: string; fa: string };
  /** Raw AD `department` strings that fold into this department, lower-cased. */
  aliases: string[];
  sortOrder: number;
}

export const DEPARTMENTS: readonly DepartmentDef[] = [
  {
    slug: 'development',
    name: { en: 'Development', fa: 'توسعه' },
    aliases: ['development'],
    sortOrder: 1,
  },
  {
    slug: 'product',
    name: { en: 'Product', fa: 'محصول' },
    // "Product Design" is a single person, not a separate department.
    aliases: ['product', 'product design'],
    sortOrder: 2,
  },
  {
    slug: 'business-support',
    name: { en: 'Business & Support', fa: 'کسب‌وکار و پشتیبانی' },
    // "Bussiness & Support" is a misspelling in the directory, not a real team.
    aliases: ['business & support', 'bussiness & support', 'business'],
    sortOrder: 3,
  },
  {
    slug: 'security-ai',
    name: { en: 'Security & AI', fa: 'امنیت و هوش مصنوعی' },
    aliases: ['security & ai', 'security', 'ai'],
    sortOrder: 4,
  },
  {
    slug: 'infrastructure-devops',
    name: { en: 'Infrastructure & DevOps', fa: 'زیرساخت و دواپس' },
    // Case-only variant: "Infrastructure & Devops".
    aliases: ['infrastructure & devops', 'infrastructure'],
    sortOrder: 5,
  },
  {
    slug: 'logistics',
    name: { en: 'Logistics', fa: 'لجستیک' },
    aliases: ['logistics'],
    sortOrder: 6,
  },
  {
    slug: 'human-resources',
    name: { en: 'Human Resources', fa: 'منابع انسانی' },
    aliases: ['human resource', 'human resources'],
    sortOrder: 7,
  },
  {
    slug: 'finance',
    name: { en: 'Finance', fa: 'مالی' },
    aliases: ['financial', 'finance'],
    sortOrder: 8,
  },
  {
    slug: 'project-management',
    name: { en: 'Project Management', fa: 'مدیریت پروژه' },
    aliases: ['project management'],
    sortOrder: 9,
  },
  {
    slug: 'management',
    name: { en: 'Management', fa: 'مدیریت' },
    aliases: ['management'],
    sortOrder: 10,
  },
  {
    slug: 'office',
    name: { en: 'Office', fa: 'اداری' },
    aliases: ['office'],
    sortOrder: 11,
  },
] as const;

/** Raw AD value (lower-cased, trimmed) -> canonical department slug. */
export const DEPARTMENT_ALIAS_TO_SLUG: ReadonlyMap<string, string> = new Map(
  DEPARTMENTS.flatMap((d) => d.aliases.map((a) => [a, d.slug] as const)),
);

/** Returns null for unknown values rather than guessing — see the review queue. */
export function canonicalDepartmentSlug(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return DEPARTMENT_ALIAS_TO_SLUG.get(raw.trim().toLowerCase()) ?? null;
}
