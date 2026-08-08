import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { SettingsAdminService } from '../../src/admin/settings-admin.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Feature 3 — the admin surface, against the real database.
 *
 * Three things are being proven, and only the first is about the happy path:
 *
 *   1. A change actually takes effect (the settings cache is invalidated, the
 *      resolver sees the new tier).
 *   2. EVERY MUTATION LEAVES AN AUDIT ROW with before and after. This is the one the
 *      brief calls non-negotiable, and the one that is silently easy to skip.
 *   3. Nothing here can destroy history — a retired label keeps its recognitions,
 *      and the last active label cannot be retired at all.
 */

const fingerprint = { ip: '10.0.0.9', userAgent: 'vitest' };

function makeServices(): SettingsAdminService {
  const prismaService = { db: prisma } as unknown as PrismaService;
  const settings = new SettingsService(prismaService);
  const audit = new AuditService(prismaService);
  return new SettingsAdminService(prismaService, settings, audit);
}

async function auditRows(action: string) {
  return prisma.auditLog.findMany({ where: { action }, orderBy: { createdAt: 'asc' } });
}

describe('changing a business rule', () => {
  let admin: SettingsAdminService;
  let actor: { id: string };

  beforeEach(async () => {
    admin = makeServices();
    actor = await makeUser();
  });

  it('lists every editable setting, marking the ones that have never been saved', async () => {
    const { settings } = await admin.listSettings();
    const allowance = settings.find((s) => s.key === 'allowance.monthlyAmount');
    expect(allowance?.isDefault).toBe(true);
    expect(allowance?.value).toBe(allowance?.defaultValue);
    expect(allowance?.affectsMoney).toBe(true);
  });

  it('writes the value and stops reporting it as a default', async () => {
    await admin.updateSettings({ 'allowance.monthlyAmount': 750 }, actor.id, fingerprint);

    const { settings } = await admin.listSettings();
    const allowance = settings.find((s) => s.key === 'allowance.monthlyAmount');
    expect(allowance?.value).toBe(750);
    expect(allowance?.isDefault).toBe(false);
    expect(allowance?.updatedBy).toBe(actor.id);
  });

  it('RECORDS AN AUDIT ROW WITH BEFORE AND AFTER', async () => {
    await admin.updateSettings({ 'allowance.monthlyAmount': 750 }, actor.id, fingerprint);

    const rows = await auditRows('admin.setting.changed');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entityType: 'Setting',
      entityId: 'allowance.monthlyAmount',
      actorId: actor.id,
      ip: '10.0.0.9',
    });
    // "The allowance changed in March" is useless without the two numbers.
    expect(rows[0]?.before).toMatchObject({ value: 500 });
    expect(rows[0]?.after).toMatchObject({ value: 750 });
  });

  it('writes one audit row per key, not one per request', async () => {
    await admin.updateSettings(
      { 'allowance.monthlyAmount': 750, 'recognition.maxPerDay': 20 },
      actor.id,
      fingerprint,
    );
    const rows = await auditRows('admin.setting.changed');
    expect(rows.map((r) => r.entityId).sort()).toEqual([
      'allowance.monthlyAmount',
      'recognition.maxPerDay',
    ]);
  });

  it('records nothing when the submitted value is the one already in force', async () => {
    // An admin who opens the form and saves it unchanged should not add noise to the
    // trail that a real change has to be found in.
    await admin.updateSettings({ 'allowance.monthlyAmount': 500 }, actor.id, fingerprint);
    expect(await auditRows('admin.setting.changed')).toHaveLength(0);
    expect(await prisma.setting.count()).toBe(0);
  });

  it('applies none of a patch when any part of it is invalid', async () => {
    await expect(
      admin.updateSettings(
        { 'allowance.monthlyAmount': 750, 'recognition.maxAmount': -5 },
        actor.id,
        fingerprint,
      ),
    ).rejects.toThrow();

    // The valid half must not have landed — half a policy is a state nobody chose.
    expect(await prisma.setting.count()).toBe(0);
    expect(await auditRows('admin.setting.changed')).toHaveLength(0);
  });

  it('refuses a key outside the registry without writing anything', async () => {
    await expect(
      admin.updateSettings({ 'auth.jwtSecret': 'hunter2' }, actor.id, fingerprint),
    ).rejects.toThrow();
    expect(await prisma.setting.count()).toBe(0);
  });

  it('makes the new value visible to the next read, not five seconds later', async () => {
    // SettingsService memoises for 5s; a write that did not invalidate would leave
    // the admin looking at a form that says one thing while the product does another.
    await admin.updateSettings({ 'allowance.monthlyAmount': 750 }, actor.id, fingerprint);
    const settings = new SettingsService({ db: prisma } as unknown as PrismaService);
    expect(await settings.monthlyAllowanceDefault()).toBe(750);
  });
});

describe('allowance rules and overrides through the admin service', () => {
  let admin: SettingsAdminService;
  let actor: { id: string };
  let subject: { id: string };
  let department: { id: string };

  beforeEach(async () => {
    admin = makeServices();
    actor = await makeUser();
    subject = await makeUser();
    department = await prisma.department.create({
      data: { slug: `eng-${Date.now()}`, name: { en: 'Engineering', fa: 'مهندسی' } },
      select: { id: true },
    });
  });

  it('creates a rule and audits it', async () => {
    const rule = await admin.createAllowanceRule(
      { departmentId: department.id, role: null, amount: 600, isActive: true },
      actor.id,
      fingerprint,
    );
    expect(rule.amount).toBe(600);

    const rows = await auditRows('admin.allowance_rule.changed');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.after).toMatchObject({ amount: 600 });
  });

  it('refuses a duplicate rule instead of silently overwriting one', async () => {
    await admin.createAllowanceRule(
      { departmentId: department.id, role: null, amount: 600, isActive: true },
      actor.id,
      fingerprint,
    );
    await expect(
      admin.createAllowanceRule(
        { departmentId: department.id, role: null, amount: 900, isActive: true },
        actor.id,
        fingerprint,
      ),
    ).rejects.toThrow(/already covers/i);
  });

  it('refuses a rule for a department that does not exist', async () => {
    await expect(
      admin.createAllowanceRule(
        {
          departmentId: '019fd400-0000-7000-8000-0000000000ff',
          role: null,
          amount: 600,
          isActive: true,
        },
        actor.id,
        fingerprint,
      ),
    ).rejects.toThrow(/department/i);
  });

  it('records both sides of an edit', async () => {
    const rule = await admin.createAllowanceRule(
      { departmentId: department.id, role: null, amount: 600, isActive: true },
      actor.id,
      fingerprint,
    );
    await admin.updateAllowanceRule(rule.id, { amount: 800 }, actor.id, fingerprint);

    const rows = await auditRows('admin.allowance_rule.changed');
    expect(rows).toHaveLength(2);
    expect(rows[1]?.before).toMatchObject({ amount: 600 });
    expect(rows[1]?.after).toMatchObject({ amount: 800 });
  });

  it('keeps the deleted rule in the audit trail', async () => {
    const rule = await admin.createAllowanceRule(
      { departmentId: department.id, role: null, amount: 600, isActive: true },
      actor.id,
      fingerprint,
    );
    await admin.deleteAllowanceRule(rule.id, actor.id, fingerprint);

    expect(await prisma.allowanceRule.count()).toBe(0);
    const rows = await auditRows('admin.allowance_rule.deleted');
    expect(rows[0]?.before).toMatchObject({ amount: 600 });
  });

  it('sets a per-user override and shows it winning in the preview', async () => {
    await admin.createAllowanceRule(
      { departmentId: department.id, role: null, amount: 600, isActive: true },
      actor.id,
      fingerprint,
    );
    await prisma.user.update({
      where: { id: subject.id },
      data: { departmentId: department.id },
    });

    const before = await admin.previewAllowance(subject.id);
    expect(before).toMatchObject({ amount: 600, tier: 'DEPARTMENT' });

    await admin.setAllowanceOverride(
      {
        userId: subject.id,
        amount: 1200,
        reason: 'Runs the internal mentoring programme across three teams.',
        },
      actor.id,
      fingerprint,
    );

    const after = await admin.previewAllowance(subject.id);
    expect(after).toMatchObject({ amount: 1200, tier: 'USER' });
    expect(await auditRows('admin.allowance_override.set')).toHaveLength(1);
  });

  it('replaces an existing override rather than failing on the unique constraint', async () => {
    const args = {
      userId: subject.id,
      reason: 'Runs the internal mentoring programme across three teams.',
    };
    await admin.setAllowanceOverride({ ...args, amount: 1200 }, actor.id, fingerprint);
    await admin.setAllowanceOverride({ ...args, amount: 900 }, actor.id, fingerprint);

    expect(await prisma.userAllowanceOverride.count()).toBe(1);
    const rows = await auditRows('admin.allowance_override.set');
    expect(rows).toHaveLength(2);
    expect(rows[1]?.before).toMatchObject({ amount: 1200 });
    expect(rows[1]?.after).toMatchObject({ amount: 900 });
  });

  it('clearing an override hands the person back to the rules', async () => {
    await admin.createAllowanceRule(
      { departmentId: department.id, role: null, amount: 600, isActive: true },
      actor.id,
      fingerprint,
    );
    await prisma.user.update({
      where: { id: subject.id },
      data: { departmentId: department.id },
    });
    await admin.setAllowanceOverride(
      {
        userId: subject.id,
        amount: 1200,
        reason: 'Runs the internal mentoring programme across three teams.',
      },
      actor.id,
      fingerprint,
    );

    await admin.clearAllowanceOverride(subject.id, actor.id, fingerprint);

    expect(await admin.previewAllowance(subject.id)).toMatchObject({
      amount: 600,
      tier: 'DEPARTMENT',
    });
    const rows = await auditRows('admin.allowance_override.cleared');
    expect(rows[0]?.before).toMatchObject({ amount: 1200 });
  });
});

describe('labels', () => {
  let admin: SettingsAdminService;
  let actor: { id: string };

  const label = (slug: string) => ({
    slug,
    label: { en: 'Ownership', fa: 'مالکیت' },
    description: null,
    icon: 'flag',
    color: '#F2A93B',
    multiplierBps: 10_000,
    suggestedAmount: 25,
    isActive: true,
    sortOrder: 0,
  });

  beforeEach(async () => {
    admin = makeServices();
    actor = await makeUser();
  });

  it('creates a label and audits it', async () => {
    const tag = await admin.createTag(label('ownership'), actor.id, fingerprint);
    expect(tag.slug).toBe('ownership');
    expect(tag.suggestedAmount).toBe(25);
    expect(await auditRows('admin.tag.created')).toHaveLength(1);
  });

  it('refuses a duplicate slug', async () => {
    await admin.createTag(label('ownership'), actor.id, fingerprint);
    await expect(admin.createTag(label('ownership'), actor.id, fingerprint)).rejects.toThrow(
      /already exists/i,
    );
  });

  it('edits the multiplier and records both weights', async () => {
    const tag = await admin.createTag(label('ownership'), actor.id, fingerprint);
    await admin.updateTag(tag.id, { multiplierBps: 12_500 }, actor.id, fingerprint);

    const rows = await auditRows('admin.tag.changed');
    expect(rows[0]?.before).toMatchObject({ multiplierBps: 10_000 });
    expect(rows[0]?.after).toMatchObject({ multiplierBps: 12_500 });
  });

  it('RETIRES A LABEL WITHOUT TOUCHING THE RECOGNITIONS THAT CARRY IT', async () => {
    const tag = await admin.createTag(label('ownership'), actor.id, fingerprint);
    const keep = await admin.createTag(label('teamwork'), actor.id, fingerprint);

    const sender = await makeUser();
    const receiver = await makeUser();
    const recognition = await prisma.recognition.create({
      data: {
        senderId: sender.id,
        receiverId: receiver.id,
        amount: 25,
        spendableAmount: 25,
        message: 'Took the on-call handover so the rest of us could rest.',
        tags: { create: [{ tagId: tag.id, multiplierBps: 10_000 }] },
      },
      select: { id: true },
    });

    const retired = await admin.deactivateTag(tag.id, actor.id, fingerprint);

    expect(retired.isActive).toBe(false);
    // The row still exists, and so does its link to the recognition.
    expect(await prisma.tag.findUnique({ where: { id: tag.id } })).not.toBeNull();
    expect(
      await prisma.recognitionTag.count({ where: { recognitionId: recognition.id } }),
    ).toBe(1);
    expect(await auditRows('admin.tag.deactivated')).toHaveLength(1);
    expect(keep.isActive).toBe(true);
  });

  it('refuses to retire the last active label', async () => {
    // Every send requires at least one label, so this would take the core loop down
    // in a way that looks like an outage rather than a setting.
    const only = await admin.createTag(label('ownership'), actor.id, fingerprint);
    await expect(admin.deactivateTag(only.id, actor.id, fingerprint)).rejects.toThrow(
      /at least one label/i,
    );
    expect((await prisma.tag.findUniqueOrThrow({ where: { id: only.id } })).isActive).toBe(true);
  });

  it('lists retired labels too, with their usage count', async () => {
    const tag = await admin.createTag(label('ownership'), actor.id, fingerprint);
    await admin.createTag(label('teamwork'), actor.id, fingerprint);
    await admin.deactivateTag(tag.id, actor.id, fingerprint);

    const tags = await admin.listTags();
    expect(tags).toHaveLength(2);
    expect(tags.find((t) => t.slug === 'ownership')?.isActive).toBe(false);
    expect(tags.find((t) => t.slug === 'ownership')?._count.recognitions).toBe(0);
  });

  it('rejects a multiplier the database would refuse anyway', async () => {
    const tag = await admin.createTag(label('ownership'), actor.id, fingerprint);
    // Below ×1.00 would mean a label that costs the receiver. The CHECK constraint
    // is the backstop behind the Zod bound on the contract.
    await expect(
      prisma.tag.update({ where: { id: tag.id }, data: { multiplierBps: 5_000 } }),
    ).rejects.toThrow();
  });

  it('refuses a suggested amount of zero at the database level', async () => {
    const tag = await admin.createTag(label('ownership'), actor.id, fingerprint);
    await expect(
      prisma.tag.update({ where: { id: tag.id }, data: { suggestedAmount: 0 } }),
    ).rejects.toThrow();
  });
});
