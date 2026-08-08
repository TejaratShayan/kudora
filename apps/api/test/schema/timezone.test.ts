import { voucherExpiresAt } from '@kudora/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { LedgerBook, makePeriod, makeUser, pool, prisma } from '../setup/db.js';
import { issueVoucher } from '../setup/cafe.js';

/**
 * Invariant 7: every instant is stored as `timestamptz`, and Postgres runs in UTC.
 *
 * THE BUG THIS DEFENDS AGAINST — it already happened once.
 * Prisma maps `DateTime` to `timestamp(3)` WITHOUT time zone by default. Node wrote
 * UTC values; Postgres `now()` returned a timestamptz in the container's zone
 * (Asia/Tehran, +03:30). So `expiresAt < now()` compared a naive UTC value against
 * a local one and was wrong by the offset: freshly issued café vouchers appeared to
 * have expired three and a half hours before they were created.
 *
 * The failure mode that makes this worth a regression test is that it is silent and
 * it reappears by accident: any future `prisma migrate dev` on a column declared
 * without `@db.Timestamptz(3)` reintroduces a naive column, and nothing complains.
 */
describe('every timestamp is stored with a time zone', () => {
  it('has not a single naive timestamp column left anywhere in the schema', async () => {
    const naive = await prisma.$queryRawUnsafe<{ table_name: string; column_name: string }[]>(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND data_type = 'timestamp without time zone'
      ORDER BY table_name, column_name
    `);

    // The failure message is the point: it names exactly which column regressed.
    expect(
      naive.map((c) => `${c.table_name}.${c.column_name}`),
      'these columns reverted to `timestamp WITHOUT time zone`; add @db.Timestamptz(3) ' +
        "and convert with USING col AT TIME ZONE 'UTC'",
    ).toEqual([]);
  });

  it('still has the full set of timestamptz columns, so nothing was quietly dropped', async () => {
    const rows = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`
      SELECT count(*)::bigint AS count FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'timestamp with time zone'
    `);
    // Was 61 at the time of the conversion migration and has grown since. A sharp
    // drop means a table or a migration went missing.
    expect(Number(rows[0]?.count ?? 0)).toBeGreaterThanOrEqual(61);
  });

  it('keeps birthday as a DATE, because it is a calendar date and not an instant', async () => {
    const rows = await prisma.$queryRawUnsafe<{ data_type: string }[]>(`
      SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'User' AND column_name = 'birthday'
    `);
    expect(rows[0]?.data_type).toBe('date');
  });

  it('runs the database in UTC', async () => {
    const [row] = await prisma.$queryRawUnsafe<{ tz: string }[]>(
      `SELECT current_setting('TimeZone') AS tz`,
    );
    expect(row?.tz).toBe('UTC');
  });
});

describe('a freshly issued voucher is not already expired', () => {
  let clients: { release: () => void }[] = [];

  afterEach(() => {
    for (const c of clients) c.release();
    clients = [];
  });

  it('is live the instant it is created — the exact symptom that was reported', async () => {
    const user = await makeUser();
    const periodId = (await makePeriod({ year: 2026, month: 8, status: 'OPEN' })).id;
    const book = new LedgerBook();
    await book.post({
      userId: user.id,
      wallet: 'EARNED',
      type: 'RECEIVE',
      delta: 200,
      refType: 'Recognition',
      refId: '019fd400-0000-7000-8000-0000000000d1',
      periodId,
    });

    const voucher = await issueVoucher({ userId: user.id, book, periodId, ttlMinutes: 15 });

    // Asked of the database, in the database's own terms — this is the comparison
    // the burn query and the expiry sweep both make.
    const [row] = await prisma.$queryRawUnsafe<{ expired: boolean; secondsLeft: number }[]>(
      `SELECT "expiresAt" <= now() AS expired,
              EXTRACT(EPOCH FROM ("expiresAt" - now()))::float8 AS "secondsLeft"
         FROM "RedemptionVoucher" WHERE "code" = $1`,
      voucher.code,
    );

    expect(row?.expired).toBe(false);
    // 15 minutes, not 15 minutes minus 3.5 hours.
    expect(row!.secondsLeft).toBeGreaterThan(14 * 60);
    expect(row!.secondsLeft).toBeLessThanOrEqual(15 * 60 + 5);
  });

  it('stays live when the reading session sits in Asia/Tehran rather than UTC', async () => {
    // The app, the sweep job and psql may all have different session zones. With
    // timestamptz the answer must not depend on that.
    const user = await makeUser();
    const periodId = (await makePeriod({ year: 2026, month: 8, status: 'OPEN' })).id;
    const book = new LedgerBook();
    await book.post({
      userId: user.id,
      wallet: 'EARNED',
      type: 'RECEIVE',
      delta: 200,
      refType: 'Recognition',
      refId: '019fd400-0000-7000-8000-0000000000d2',
      periodId,
    });
    const voucher = await issueVoucher({ userId: user.id, book, periodId, ttlMinutes: 15 });

    const c = await pool.connect();
    clients.push(c);
    for (const zone of ['UTC', 'Asia/Tehran', 'America/Los_Angeles']) {
      await c.query(`SET TIME ZONE '${zone}'`);
      const r = await c.query<{ expired: boolean }>(
        `SELECT "expiresAt" <= now() AS expired FROM "RedemptionVoucher" WHERE "code" = $1`,
        [voucher.code],
      );
      expect(r.rows[0]?.expired, `voucher looked expired in session zone ${zone}`).toBe(false);
    }
    await c.query(`SET TIME ZONE 'UTC'`);
  });

  it('agrees with the shared TTL helper about when the voucher dies', async () => {
    const issued = new Date('2026-08-08T10:00:00Z');
    expect(voucherExpiresAt(issued, 15).toISOString()).toBe('2026-08-08T10:15:00.000Z');
  });

  it('round-trips an instant unchanged whatever zone the session is in', async () => {
    const user = await makeUser();
    const at = new Date('2026-03-20T20:31:00Z'); // Nowruz, and a DST-ish edge in the west
    await prisma.user.update({ where: { id: user.id }, data: { joinedAt: at } });

    const c = await pool.connect();
    clients.push(c);
    for (const zone of ['UTC', 'Asia/Tehran', 'America/Los_Angeles']) {
      await c.query(`SET TIME ZONE '${zone}'`);
      const r = await c.query<{ ms: string }>(
        `SELECT (EXTRACT(EPOCH FROM "joinedAt") * 1000)::bigint::text AS ms FROM "User" WHERE id = $1`,
        [user.id],
      );
      expect(Number(r.rows[0]!.ms), `instant shifted in session zone ${zone}`).toBe(at.getTime());
    }
    await c.query(`SET TIME ZONE 'UTC'`);
  });

  it('REPRODUCES the old bug on a naive column, so the fix is not cargo cult', async () => {
    // A `timestamp WITHOUT time zone` holding a UTC wall clock, compared against
    // now() in a +03:30 session. Postgres reinterprets the naive value as local
    // time, which moves it 3.5 hours earlier in absolute terms — so a voucher with
    // 15 minutes left looks like it died over three hours ago.
    const c = await pool.connect();
    clients.push(c);

    await c.query(`SET TIME ZONE 'Asia/Tehran'`);
    // Inside a transaction that is rolled back, so the temp table never outlives
    // the test on this pooled connection.
    await c.query(`BEGIN`);
    await c.query(`CREATE TEMP TABLE naive_probe ("expiresAt" timestamp(3), "expiresAtTz" timestamptz(3))`);
    await c.query(`
      INSERT INTO naive_probe VALUES (
        (now() AT TIME ZONE 'UTC') + interval '15 minutes',   -- what Node used to write
        now() + interval '15 minutes'                         -- what it writes now
      )
    `);

    const r = await c.query<{ naive: boolean; tz: boolean; skewHours: string }>(`
      SELECT "expiresAt" <= now() AS naive,
             "expiresAtTz" <= now() AS tz,
             round(EXTRACT(EPOCH FROM (now() - "expiresAt"))/3600.0, 1)::text AS "skewHours"
      FROM naive_probe
    `);
    await c.query(`ROLLBACK`);
    await c.query(`SET TIME ZONE 'UTC'`);

    expect(r.rows[0]!.naive, 'the naive column should still show the historical bug').toBe(true);
    expect(r.rows[0]!.tz, 'the timestamptz column must not').toBe(false);
    // 3.5 hours of offset minus the 15-minute TTL ≈ 3.25 hours "already expired".
    expect(Number(r.rows[0]!.skewHours)).toBeGreaterThan(3);
  });
});
