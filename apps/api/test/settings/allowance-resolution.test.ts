import { beforeEach, describe, expect, it } from 'vitest';

import { SettingsService } from '../../src/settings/settings.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Feature 3 — which tier decides someone's monthly giving allowance.
 *
 * The brief states the order plainly: **user → role → department → global**. The
 * original implementation scored department ABOVE role, so this file exists partly to
 * pin the corrected order and partly because allowance resolution is the kind of rule
 * that is obvious until two rules match, at which point everybody has a different
 * confident answer.
 *
 * Against the real database, not a stub, because `resolveAllowanceFor` is a query
 * plus a scoring pass and the query half is where the interesting mistakes live —
 * `isActive` forgotten, a NULL treated as a wildcard, an override of 0 dropped
 * because it is falsy.
 */

const service = (): SettingsService =>
  new SettingsService({ db: prisma } as unknown as PrismaService);

/** The company default lives in `Setting`, not in a rule row. */
async function setCompanyDefault(amount: number): Promise<void> {
  await prisma.setting.upsert({
    where: { key: 'allowance.monthlyAmount' },
    create: { key: 'allowance.monthlyAmount', value: amount },
    update: { value: amount },
  });
}

async function makeDepartment(name: string): Promise<{ id: string }> {
  return prisma.department.create({
    data: { slug: `${name}-${Date.now()}-${Math.random()}`, name: { en: name, fa: name } },
    select: { id: true },
  });
}

describe('allowance resolution order', () => {
  let settings: SettingsService;
  let admin: { id: string };
  let engineering: { id: string };
  let sales: { id: string };

  beforeEach(async () => {
    settings = service();
    admin = await makeUser();
    engineering = await makeDepartment('Engineering');
    sales = await makeDepartment('Sales');
    await setCompanyDefault(500);
  });

  const resolveFor = async (input: {
    userId?: string;
    departmentId: string | null;
    roles: string[];
  }) => settings.resolveAllowanceFor(input);

  it('falls back to the company default when nothing matches', async () => {
    const result = await resolveFor({ departmentId: engineering.id, roles: ['EMPLOYEE'] });
    expect(result).toMatchObject({ amount: 500, tier: 'DEFAULT', sourceId: null });
  });

  it('a department rule beats the company default', async () => {
    await prisma.allowanceRule.create({
      data: { departmentId: engineering.id, role: null, amount: 600, updatedBy: admin.id },
    });
    const result = await resolveFor({ departmentId: engineering.id, roles: ['EMPLOYEE'] });
    expect(result).toMatchObject({ amount: 600, tier: 'DEPARTMENT' });
  });

  it('A ROLE RULE BEATS A DEPARTMENT RULE — the order the brief states', async () => {
    // This is the assertion that changed. The original scoring made department more
    // specific than role, so this same fixture used to resolve to 600.
    await prisma.allowanceRule.create({
      data: { departmentId: engineering.id, role: null, amount: 600, updatedBy: admin.id },
    });
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'TEAM_LEAD', amount: 700, updatedBy: admin.id },
    });

    const result = await resolveFor({
      departmentId: engineering.id,
      roles: ['EMPLOYEE', 'TEAM_LEAD'],
    });
    expect(result).toMatchObject({ amount: 700, tier: 'ROLE' });
  });

  it('a rule naming both role and department beats either alone', async () => {
    await prisma.allowanceRule.create({
      data: { departmentId: engineering.id, role: null, amount: 600, updatedBy: admin.id },
    });
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'TEAM_LEAD', amount: 700, updatedBy: admin.id },
    });
    await prisma.allowanceRule.create({
      data: {
        departmentId: engineering.id,
        role: 'TEAM_LEAD',
        amount: 900,
        updatedBy: admin.id,
      },
    });

    const result = await resolveFor({
      departmentId: engineering.id,
      roles: ['TEAM_LEAD'],
    });
    expect(result).toMatchObject({ amount: 900, tier: 'ROLE_AND_DEPARTMENT' });
  });

  it("does not apply another department's rule", async () => {
    await prisma.allowanceRule.create({
      data: { departmentId: sales.id, role: null, amount: 800, updatedBy: admin.id },
    });
    const result = await resolveFor({ departmentId: engineering.id, roles: ['EMPLOYEE'] });
    expect(result.amount).toBe(500);
  });

  it('ignores a deactivated rule', async () => {
    await prisma.allowanceRule.create({
      data: {
        departmentId: engineering.id,
        role: null,
        amount: 600,
        isActive: false,
        updatedBy: admin.id,
      },
    });
    const result = await resolveFor({ departmentId: engineering.id, roles: ['EMPLOYEE'] });
    expect(result).toMatchObject({ amount: 500, tier: 'DEFAULT' });
  });

  it('treats a person with no department as unmatched by department rules', async () => {
    // 42% of the live directory has no department, so this is the common case, not
    // an edge one.
    await prisma.allowanceRule.create({
      data: { departmentId: engineering.id, role: null, amount: 600, updatedBy: admin.id },
    });
    const result = await resolveFor({ departmentId: null, roles: ['EMPLOYEE'] });
    expect(result.amount).toBe(500);
  });
});

describe('the per-user override — the most specific tier', () => {
  let settings: SettingsService;
  let admin: { id: string };
  let subject: { id: string };
  let engineering: { id: string };

  beforeEach(async () => {
    settings = service();
    admin = await makeUser();
    subject = await makeUser();
    engineering = await makeDepartment('Engineering');
    await setCompanyDefault(500);
  });

  it('beats every rule, however specific', async () => {
    await prisma.allowanceRule.create({
      data: {
        departmentId: engineering.id,
        role: 'TEAM_LEAD',
        amount: 900,
        updatedBy: admin.id,
      },
    });
    await prisma.userAllowanceOverride.create({
      data: {
        userId: subject.id,
        amount: 1200,
        reason: 'Runs the internal mentoring programme across three teams.',
        updatedBy: admin.id,
      },
    });

    const result = await settings.resolveAllowanceFor({
      userId: subject.id,
      departmentId: engineering.id,
      roles: ['TEAM_LEAD'],
    });
    expect(result).toMatchObject({ amount: 1200, tier: 'USER' });
    expect(result.reason).toContain('mentoring');
  });

  it('HONOURS AN OVERRIDE OF ZERO rather than treating it as absent', async () => {
    // The classic falsy bug. A zero override is how you stop someone giving without
    // deactivating their account, so `if (override.amount)` would silently hand them
    // the full company default instead.
    await prisma.userAllowanceOverride.create({
      data: {
        userId: subject.id,
        amount: 0,
        reason: 'On formal performance review; giving paused by agreement with HR.',
        updatedBy: admin.id,
      },
    });

    const result = await settings.resolveAllowanceFor({
      userId: subject.id,
      departmentId: engineering.id,
      roles: ['EMPLOYEE'],
    });
    expect(result).toMatchObject({ amount: 0, tier: 'USER' });
  });

  it("does not leak one person's override to anyone else", async () => {
    const other = await makeUser();
    await prisma.userAllowanceOverride.create({
      data: {
        userId: subject.id,
        amount: 1200,
        reason: 'Runs the internal mentoring programme across three teams.',
        updatedBy: admin.id,
      },
    });

    const result = await settings.resolveAllowanceFor({
      userId: other.id,
      departmentId: null,
      roles: ['EMPLOYEE'],
    });
    expect(result).toMatchObject({ amount: 500, tier: 'DEFAULT' });
  });

  it('is skipped entirely when the caller does not identify a user', async () => {
    // `allowanceFor` is also used to preview what a group would get, where there is
    // no person to override.
    await prisma.userAllowanceOverride.create({
      data: {
        userId: subject.id,
        amount: 1200,
        reason: 'Runs the internal mentoring programme across three teams.',
        updatedBy: admin.id,
      },
    });
    const amount = await settings.allowanceFor({ departmentId: null, roles: ['EMPLOYEE'] });
    expect(amount).toBe(500);
  });

  it('is one row per person — a second write replaces rather than accumulates', async () => {
    await prisma.userAllowanceOverride.create({
      data: {
        userId: subject.id,
        amount: 1200,
        reason: 'Runs the internal mentoring programme across three teams.',
        updatedBy: admin.id,
      },
    });
    await expect(
      prisma.userAllowanceOverride.create({
        data: {
          userId: subject.id,
          amount: 300,
          reason: 'A second, contradictory exception nobody would ever reconcile.',
          updatedBy: admin.id,
        },
      }),
    ).rejects.toThrow();
  });
});

describe('constraints the database enforces on an override', () => {
  let admin: { id: string };
  let subject: { id: string };

  beforeEach(async () => {
    admin = await makeUser();
    subject = await makeUser();
  });

  it('refuses a negative amount', async () => {
    await expect(
      prisma.userAllowanceOverride.create({
        data: {
          userId: subject.id,
          amount: -1,
          reason: 'Nonsense that the giving wallet could never represent.',
          updatedBy: admin.id,
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses a blank or trivially short reason', async () => {
    // An exception without a reason is indistinguishable from a mistake six months
    // later. Enforced in the database as well as in Zod, because the seed and any
    // future job write here too.
    await expect(
      prisma.userAllowanceOverride.create({
        data: { userId: subject.id, amount: 700, reason: '   ', updatedBy: admin.id },
      }),
    ).rejects.toThrow();
  });
});

describe('AllowanceRule uniqueness with NULL components', () => {
  let admin: { id: string };
  let engineering: { id: string };

  beforeEach(async () => {
    admin = await makeUser();
    engineering = await makeDepartment('Engineering');
  });

  /**
   * Postgres treats NULLs as DISTINCT in a unique index, so Prisma's
   * `@@unique([departmentId, role])` does NOT stop two role-only rules from
   * coexisting — and two active rules of identical specificity would make the
   * resolver's answer depend on scan order. The partial unique indexes added with
   * this feature's migration are what actually close it.
   */
  it('refuses a second role-only rule for the same role', async () => {
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'TEAM_LEAD', amount: 700, updatedBy: admin.id },
    });
    await expect(
      prisma.allowanceRule.create({
        data: { departmentId: null, role: 'TEAM_LEAD', amount: 800, updatedBy: admin.id },
      }),
    ).rejects.toThrow();
  });

  it('refuses a second department-only rule for the same department', async () => {
    await prisma.allowanceRule.create({
      data: { departmentId: engineering.id, role: null, amount: 600, updatedBy: admin.id },
    });
    await expect(
      prisma.allowanceRule.create({
        data: { departmentId: engineering.id, role: null, amount: 650, updatedBy: admin.id },
      }),
    ).rejects.toThrow();
  });

  it('still allows a role-only and a department-only rule to coexist', async () => {
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'TEAM_LEAD', amount: 700, updatedBy: admin.id },
    });
    await prisma.allowanceRule.create({
      data: { departmentId: engineering.id, role: null, amount: 600, updatedBy: admin.id },
    });
    expect(await prisma.allowanceRule.count()).toBe(2);
  });
});
