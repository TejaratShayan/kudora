import { describe, expect, it } from 'vitest';
import { DEPARTMENTS } from '@kudora/shared';

import { DepartmentBootstrap } from '../../src/directory/department-bootstrap.js';
import { DepartmentResolverService } from '../../src/directory/department-resolver.service.js';
import { prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Departments existing outside the seed.
 *
 * `DEPARTMENTS` has always been the real list and only `prisma/seed.ts` ever
 * wrote it down — a development fixture that also creates demo people, so it
 * never ran in production. The Department table was therefore EMPTY there, and
 * the effect was silent: the resolver folded each AD value to a canonical slug
 * correctly, looked the slug up, found nothing, and provisioned everybody with
 * no department at all. The nightly sync logged "Unmapped AD department" once
 * per department, every night, and the screens showed nothing.
 */

function bootstrap(): DepartmentBootstrap {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new DepartmentBootstrap(prismaService, new DepartmentResolverService(prismaService));
}

describe('department bootstrap', () => {
  it('creates every canonical department', async () => {
    await bootstrap().reconcile();

    for (const department of DEPARTMENTS) {
      const row = await prisma.department.findUnique({ where: { slug: department.slug } });
      expect(row, department.slug).not.toBeNull();
      expect(row?.name).toMatchObject(department.name);
    }
  });

  it('creates the aliases the directory actually sends', async () => {
    await bootstrap().reconcile();

    // Straight from a production sync log: every one of these was reported
    // unmapped on every run.
    for (const raw of [
      'logistics',
      'infrastructure & devops',
      'product',
      'product design',
      'business & support',
    ]) {
      const alias = await prisma.departmentAlias.findUnique({ where: { rawValue: raw } });
      expect(alias, raw).not.toBeNull();
    }
  });

  it('is idempotent — a restart does not duplicate anything', async () => {
    await bootstrap().reconcile();
    const first = await prisma.department.count();
    await bootstrap().reconcile();

    expect(await prisma.department.count()).toBe(first);
  });

  it('RESOLVES the AD values that were being reported unmapped', async () => {
    await bootstrap().reconcile();
    const resolver = new DepartmentResolverService({ db: prisma } as unknown as PrismaService);

    for (const raw of ['Logistics', 'Infrastructure & DevOps', 'Product Design']) {
      const resolution = await resolver.resolve(raw);
      expect(resolution.unmapped, raw).toBe(false);
      expect(resolution.departmentId, raw).not.toBeNull();
    }
  });

  it('does not switch a retired department back on', async () => {
    await bootstrap().reconcile();
    const slug = DEPARTMENTS[0]?.slug ?? 'development';
    await prisma.department.update({ where: { slug }, data: { isActive: false } });

    await bootstrap().reconcile();

    // Retiring one is an administrator's decision; a restart is not a review.
    const row = await prisma.department.findUnique({ where: { slug } });
    expect(row?.isActive).toBe(false);
  });

  it('updates a name the constant has changed', async () => {
    await bootstrap().reconcile();
    const slug = DEPARTMENTS[0]?.slug ?? 'development';
    await prisma.department.update({ where: { slug }, data: { name: { en: 'Stale', fa: 'کهنه' } } });

    await bootstrap().reconcile();

    const row = await prisma.department.findUnique({ where: { slug } });
    expect(row?.name).toMatchObject(DEPARTMENTS[0]?.name ?? {});
  });
});
