import { describe, expect, it } from 'vitest';

import { LedgerBook, makePeriod, makeUser, pool, prisma } from '../setup/db.js';

/**
 * Invariant 1 (ADR-0001): LedgerEntry is append-only, enforced by a database
 * trigger rather than by convention.
 *
 * The trigger — not REVOKE — is the mechanism, because the application connects as
 * the table owner and owners bypass their own grants. These tests therefore assert
 * against the connection the app actually uses, which IS the owner. If they were
 * run as an unprivileged role they would prove nothing about production.
 */
describe('the ledger is append-only', () => {
  async function anEntry(): Promise<{ id: string; userId: string; periodId: string }> {
    const user = await makeUser();
    const period = await makePeriod();
    const book = new LedgerBook();
    const entry = await book.post({
      userId: user.id,
      wallet: 'GIVING',
      type: 'MONTHLY_GRANT',
      delta: 500,
      refType: 'AllowancePeriod',
      refId: period.id,
      periodId: period.id,
    });
    return { id: entry.id, userId: user.id, periodId: period.id };
  }

  it('lets a new entry be appended — append-only must not mean write-only-once', async () => {
    const { userId, periodId } = await anEntry();
    const book = new LedgerBook();
    await expect(
      prisma.ledgerEntry.create({
        data: {
          userId,
          wallet: 'EARNED',
          type: 'RECEIVE',
          delta: 25,
          balanceAfter: 25,
          periodId,
        },
      }),
    ).resolves.toBeTruthy();
    expect(await prisma.ledgerEntry.count()).toBe(2);
    void book;
  });

  it('refuses to UPDATE an existing ledger entry', async () => {
    const { id } = await anEntry();
    await expect(
      prisma.ledgerEntry.update({ where: { id }, data: { delta: 999999 } }),
    ).rejects.toThrow(/append-only/i);
  });

  it('refuses to DELETE an existing ledger entry', async () => {
    const { id } = await anEntry();
    await expect(prisma.ledgerEntry.delete({ where: { id } })).rejects.toThrow(/append-only/i);
  });

  it('refuses a bulk UPDATE, not only a single-row one', async () => {
    await anEntry();
    await expect(
      prisma.ledgerEntry.updateMany({ where: {}, data: { reason: 'tampered' } }),
    ).rejects.toThrow(/append-only/i);
  });

  it('refuses a bulk DELETE, not only a single-row one', async () => {
    await anEntry();
    await expect(prisma.ledgerEntry.deleteMany({ where: {} })).rejects.toThrow(/append-only/i);
  });

  it('refuses raw SQL just as firmly as the ORM — the guard is in the database', async () => {
    await anEntry();
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "LedgerEntry" SET "delta" = 1`),
    ).rejects.toThrow(/append-only/i);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "LedgerEntry"`)).rejects.toThrow(
      /append-only/i,
    );
  });

  it('blocks the table OWNER, which is why a trigger was used instead of REVOKE', async () => {
    await anEntry();

    const rows = await prisma.$queryRawUnsafe<{ owner: string; me: string }[]>(`
      SELECT tableowner AS owner, current_user AS me
      FROM pg_tables WHERE schemaname = 'public' AND tablename = 'LedgerEntry'
    `);
    const { owner, me } = rows[0]!;

    // If this ever stops being true, the whole premise of ADR-0001 changed and the
    // REVOKE-is-not-enough reasoning needs revisiting.
    expect(me).toBe(owner);

    await expect(prisma.$executeRawUnsafe(`DELETE FROM "LedgerEntry"`)).rejects.toThrow(
      /append-only/i,
    );
  });

  it('tells the caller to post a compensating entry instead of editing history', async () => {
    const { id } = await anEntry();
    await expect(prisma.ledgerEntry.update({ where: { id }, data: { delta: 1 } })).rejects.toThrow(
      /REFUND\s*\/\s*ADMIN_ADJUST/i,
    );
  });

  it('rolls back everything else in a transaction that tries to rewrite history', async () => {
    const { id, userId, periodId } = await anEntry();

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.ledgerEntry.create({
          data: {
            userId,
            wallet: 'EARNED',
            type: 'RECEIVE',
            delta: 10,
            balanceAfter: 10,
            periodId,
          },
        });
        await tx.ledgerEntry.update({ where: { id }, data: { delta: 0 } });
      }),
    ).rejects.toThrow(/append-only/i);

    // The legitimate insert in the same transaction must be gone too, or a partial
    // write survives a rejected tampering attempt.
    expect(await prisma.ledgerEntry.count()).toBe(1);
  });

  it('corrects a mistake the only permitted way: a compensating entry', async () => {
    const user = await makeUser();
    const period = await makePeriod();
    const book = new LedgerBook();

    await book.post({
      userId: user.id,
      wallet: 'EARNED',
      type: 'RECEIVE',
      delta: 60,
      refType: 'Recognition',
      refId: '019fd400-0000-7000-8000-0000000000a9',
      periodId: period.id,
    });
    await book.post({
      userId: user.id,
      wallet: 'EARNED',
      type: 'REDEEM_HOLD',
      delta: -60,
      refType: 'Redemption',
      refId: '019fd400-0000-7000-8000-0000000000aa',
      periodId: period.id,
    });
    // A hold that should never have happened is released, not deleted.
    await book.post({
      userId: user.id,
      wallet: 'EARNED',
      type: 'REFUND',
      delta: 60,
      refType: 'Redemption',
      refId: '019fd400-0000-7000-8000-0000000000aa',
      periodId: period.id,
    });

    const rows = await prisma.ledgerEntry.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(3);
    // The hold and its release cancel out; the original credit is untouched.
    expect(rows.reduce((s, r) => s + r.delta, 0)).toBe(60);
    expect(rows.map((r) => r.type).sort()).toEqual(['RECEIVE', 'REDEEM_HOLD', 'REFUND']);
  });

  it('will not let a user be deleted out from under their ledger', async () => {
    const { userId } = await anEntry();
    // ON DELETE RESTRICT. Without it, cascading a user delete would silently
    // destroy ledger rows without ever firing the row trigger's error path first.
    await expect(prisma.user.delete({ where: { id: userId } })).rejects.toThrow();
    expect(await prisma.ledgerEntry.count()).toBe(1);
  });

  it('collides instead of minting coins twice when the same movement is posted again', async () => {
    // The backstop behind the Idempotency-Key header: one entry per
    // (userId, type, refType, refId).
    const user = await makeUser();
    const period = await makePeriod();
    const ref = { refType: 'Recognition', refId: '019fd400-0000-7000-8000-0000000000bb' };

    await prisma.ledgerEntry.create({
      data: { userId: user.id, wallet: 'EARNED', type: 'RECEIVE', delta: 25, balanceAfter: 25, periodId: period.id, ...ref },
    });
    await expect(
      prisma.ledgerEntry.create({
        data: { userId: user.id, wallet: 'EARNED', type: 'RECEIVE', delta: 25, balanceAfter: 50, periodId: period.id, ...ref },
      }),
    ).rejects.toThrow();

    expect(await prisma.ledgerEntry.count()).toBe(1);
  });

  it('refuses TRUNCATE, which row-level triggers would never have seen', async () => {
    // Row-level BEFORE UPDATE / DELETE triggers do not fire for TRUNCATE at all, so
    // a statement-level guard is a separate object and a separate decision. Without
    // it, anyone able to TRUNCATE — including the application's own owner
    // connection — could erase the entire journal in one statement.
    await anEntry();
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "LedgerEntry" CASCADE`)).rejects.toThrow(
      /append-only/i,
    );
    expect(await prisma.ledgerEntry.count()).toBe(1);
  });

  it('refuses a TRUNCATE that only reaches the ledger by CASCADE', async () => {
    // Truncating "User" cascades into "LedgerEntry" through the FK. The guard has
    // to fire there too, or the hole is open via any parent table.
    await anEntry();
    await expect(prisma.$executeRawUnsafe(`TRUNCATE TABLE "User" CASCADE`)).rejects.toThrow(
      /append-only/i,
    );
    expect(await prisma.ledgerEntry.count()).toBe(1);
  });

  it('cannot be bypassed with session_replication_role = replica', async () => {
    // The subtle one. An ordinary trigger is created ENABLE ORIGIN ('O') and is
    // SKIPPED whenever session_replication_role is 'replica' — a GUC any superuser
    // can set. That made the "applies to every role" claim in ADR-0001 false until
    // the triggers were changed to ENABLE ALWAYS. This test is the reason it stays
    // that way.
    const { id } = await anEntry();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL session_replication_role = 'replica'`);

      await expect(
        client.query(`UPDATE "LedgerEntry" SET delta = delta + 1000 WHERE id = $1`, [id]),
      ).rejects.toThrow(/append-only/i);
      await client.query('ROLLBACK');

      await client.query('BEGIN');
      await client.query(`SET LOCAL session_replication_role = 'replica'`);
      await expect(
        client.query(`DELETE FROM "LedgerEntry" WHERE id = $1`, [id]),
      ).rejects.toThrow(/append-only/i);
      await client.query('ROLLBACK');

      await client.query('BEGIN');
      await client.query(`SET LOCAL session_replication_role = 'replica'`);
      await expect(client.query(`TRUNCATE TABLE "LedgerEntry" CASCADE`)).rejects.toThrow(
        /append-only/i,
      );
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }

    expect(await prisma.ledgerEntry.count()).toBe(1);
  });

  it('keeps all three guards armed as ENABLE ALWAYS, not merely enabled', async () => {
    // 'A' = ENABLE ALWAYS, 'O' = ENABLE ORIGIN (bypassable, see above), 'D' =
    // disabled. The test suite's own teardown toggles the TRUNCATE guard off for a
    // single transaction, so this also proves it always puts it back.
    const rows = await prisma.$queryRawUnsafe<{ tgname: string; tgenabled: string }[]>(`
      SELECT tgname, tgenabled::text AS tgenabled FROM pg_trigger
      WHERE tgrelid = '"LedgerEntry"'::regclass AND NOT tgisinternal
      ORDER BY tgname
    `);
    expect(rows).toEqual([
      { tgname: 'LedgerEntry_no_delete', tgenabled: 'A' },
      { tgname: 'LedgerEntry_no_truncate', tgenabled: 'A' },
      { tgname: 'LedgerEntry_no_update', tgenabled: 'A' },
    ]);
  });

  it('KNOWN GAP: the app connects as a superuser, which can still drop the guards', async () => {
    // The remaining hole, and it cannot be closed from inside a migration: a
    // superuser can DROP TRIGGER and then do as it likes. The hardening migration
    // documents the fix (a NOSUPERUSER `kudora_app` runtime role with UPDATE,
    // DELETE and TRUNCATE revoked on "LedgerEntry"); until that role exists in
    // deployment, append-only is enforced against bugs but not against a
    // compromised application credential.
    //
    // When the runtime role lands, this test should start failing — that is the
    // signal to rewrite it as an assertion that the app is NOT a superuser.
    const rows = await prisma.$queryRawUnsafe<{ super: boolean }[]>(
      `SELECT rolsuper AS super FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]?.super).toBe(true);
  });
});
