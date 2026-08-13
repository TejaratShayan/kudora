import { describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS, AuditService } from '../../src/audit/audit.service.js';
import { AuditController } from '../../src/audit/audit.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Reading the audit trail.
 *
 * The first test is the load-bearing one. Paging orders by the primary key
 * rather than by `createdAt`, which is only correct because the id default is
 * `uuidv7()` — byte-ordered by time. Swap that default for a v4 uuid and the
 * trail comes back shuffled with nothing else failing, so the ordering property
 * is asserted directly against the timestamps rather than assumed.
 */

function services() {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return { audit: new AuditService(prismaService), controller: new AuditController(prismaService) };
}

/** Rows are written one at a time so their ids are generated in a known order. */
async function writeSeries(
  audit: AuditService,
  entries: { action: string; entityType?: string; entityId?: string | null; actorId?: string | null }[],
): Promise<void> {
  for (const entry of entries) {
    await audit.record({
      action: entry.action as never,
      entityType: entry.entityType ?? 'User',
      entityId: entry.entityId ?? null,
      actorId: entry.actorId ?? null,
    });
  }
}

describe('reading the audit trail', () => {
  it('RETURNS NEWEST FIRST, AND THE ID ORDER AGREES WITH THE TIMESTAMPS', async () => {
    const { audit, controller } = services();
    await writeSeries(
      audit,
      Array.from({ length: 12 }, (_, i) => ({ action: `admin.setting.changed`, entityId: null, entityType: `T${i}` })),
    );

    const { rows } = await controller.list();
    expect(rows.length).toBe(12);

    // The claim that makes keyset-on-primary-key legal. If the id default ever
    // stops being time-ordered this is the assertion that notices.
    const times = rows.map((r) => r.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it('PAGES WITHOUT DROPPING OR REPEATING A ROW', async () => {
    const { audit, controller } = services();
    await writeSeries(
      audit,
      Array.from({ length: 25 }, (_, i) => ({ action: 'admin.setting.changed', entityType: `E${i}` })),
    );

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const result: { rows: { id: string }[]; nextCursor: string | null } = await controller.list(
        undefined, undefined, undefined, undefined, undefined, undefined,
        cursor ?? undefined,
        '7',
      );
      seen.push(...result.rows.map((r) => r.id));
      cursor = result.nextCursor;
      if (cursor === null) break;
    }

    expect(seen.length).toBe(25);
    expect(new Set(seen).size).toBe(25);
  });

  it('STOPS PAGING RATHER THAN OFFERING A CURSOR TO NOTHING', async () => {
    const { audit, controller } = services();
    await writeSeries(audit, [{ action: 'admin.setting.changed' }, { action: 'admin.setting.changed' }]);

    // Exactly one full page and no more: the extra-row probe must not report
    // more work, or the client loops forever on an empty last page.
    const result = await controller.list(undefined, undefined, undefined, undefined, undefined, undefined, undefined, '2');
    expect(result.rows.length).toBe(2);
    expect(result.nextCursor).toBeNull();
  });

  it('FILTERS BY EXACT ACTION AND BY PREFIX', async () => {
    const { audit, controller } = services();
    await writeSeries(audit, [
      { action: AUDIT_ACTIONS.userSuspended },
      { action: AUDIT_ACTIONS.settingChanged },
      { action: AUDIT_ACTIONS.loginFailed },
      { action: AUDIT_ACTIONS.loginSucceeded },
    ]);

    expect((await controller.list(AUDIT_ACTIONS.loginFailed)).rows.length).toBe(1);

    // A prefix is the whole story of one subsystem — "everything an
    // administrator did" without naming twenty actions.
    const auth = await controller.list('auth.');
    expect(auth.rows.map((r) => r.action).sort()).toEqual(
      [AUDIT_ACTIONS.loginFailed, AUDIT_ACTIONS.loginSucceeded].sort(),
    );
    expect((await controller.list('admin.')).rows.length).toBe(2);
  });

  it('INCLUDES THE WHOLE OF THE LAST DAY IN A RANGE', async () => {
    const { audit, controller } = services();
    await writeSeries(audit, [{ action: AUDIT_ACTIONS.settingChanged }]);

    const row = await prisma.auditLog.findFirstOrThrow();
    const day = row.createdAt.toISOString().slice(0, 10);

    // The bug this guards: parsing `to` as midnight excludes everything that
    // happened on the day the reader actually asked about, which is all of it.
    expect((await controller.list(undefined, undefined, undefined, undefined, day, day)).rows.length).toBe(1);
  });

  it('REJECTS A RANGE THAT STARTS AFTER IT ENDS, AND A CURSOR THAT IS NOT AN ID', async () => {
    const { controller } = services();

    await expect(
      controller.list(undefined, undefined, undefined, undefined, '2026-08-13', '2026-08-01'),
    ).rejects.toThrow(/starts after/i);

    await expect(
      controller.list(undefined, undefined, undefined, undefined, undefined, undefined, 'not-an-id'),
    ).rejects.toThrow(/uuid/i);

    await expect(controller.list(undefined, 'nope')).rejects.toThrow(/uuid/i);
  });

  it('RESOLVES THE SUBJECT TO A NAME INSTEAD OF A BARE ID', async () => {
    const { audit, controller } = services();
    const person = await makeUser({ displayName: 'Named In The Trail' });
    const actor = await makeUser({ displayName: 'The Administrator' });

    await writeSeries(audit, [
      { action: AUDIT_ACTIONS.userSuspended, entityType: 'User', entityId: person.id, actorId: actor.id },
    ]);

    const { rows } = await controller.list();
    expect(rows[0]?.entityLabel).toBe('Named In The Trail');
    expect(rows[0]?.actor?.displayName).toBe('The Administrator');
  });

  it('LEAVES A ROW ALONE WHEN THE SUBJECT IS NOT A UUID OR NO LONGER EXISTS', async () => {
    const { audit, controller } = services();
    await writeSeries(audit, [
      // A setting is keyed by name, not by uuid; it must not reach a uuid column.
      { action: AUDIT_ACTIONS.settingChanged, entityType: 'Setting', entityId: 'kudos.allowance.default' },
      {
        action: AUDIT_ACTIONS.userSuspended,
        entityType: 'User',
        entityId: '01928700-0000-7000-8000-000000000000',
      },
    ]);

    const { rows } = await controller.list();
    // An audit trail outlives what it describes; a missing name is not an error.
    expect(rows.every((r) => r.entityLabel === null)).toBe(true);
  });

  it('KEEPS A FAILED SIGN-IN WITH NO ACTOR AT ALL', async () => {
    const { audit, controller } = services();
    await audit.record({
      action: AUDIT_ACTIONS.loginFailed,
      entityType: 'User',
      after: { username: 'nobody.here', reason: 'unknown_user' },
      fingerprint: { ip: '10.0.0.5', userAgent: 'curl/8' },
    });

    const { rows } = await controller.list();
    // The row with no actor is the one worth querying for, so it must survive
    // the actor join rather than being filtered out by it.
    expect(rows[0]?.actor).toBeNull();
    expect(rows[0]?.ip).toBe('10.0.0.5');
  });

  it('ANSWERS THE HISTORY OF ONE RECORD', async () => {
    const { audit, controller } = services();
    const person = await makeUser({ displayName: 'Subject' });
    const other = await makeUser({ displayName: 'Somebody Else' });

    await writeSeries(audit, [
      { action: AUDIT_ACTIONS.userSuspended, entityId: person.id },
      { action: AUDIT_ACTIONS.userRestored, entityId: person.id },
      { action: AUDIT_ACTIONS.userSuspended, entityId: other.id },
    ]);

    const { rows } = await controller.entity('User', person.id);
    expect(rows.length).toBe(2);
    expect(rows.map((r) => r.action)).toEqual([AUDIT_ACTIONS.userRestored, AUDIT_ACTIONS.userSuspended]);
  });

  it('OFFERS EVERY ACTION THE CODE CAN WRITE, INCLUDING ONES THAT NEVER HAPPENED', async () => {
    const { controller } = services();
    const offered = controller.actions().flatMap((group) => group.actions);

    // From the constant, not from `SELECT DISTINCT`: a filter for "payout
    // rejected" that only appears after the first rejection is missing on the
    // one day somebody needs it — and the distinct scan would read the whole
    // table to build a dropdown.
    expect(new Set(offered)).toEqual(new Set(Object.values(AUDIT_ACTIONS)));
  });
});
