import { describe, expect, it } from 'vitest';

import { LedgerBook, makePeriod, makeUser, prisma } from '../setup/db.js';

/**
 * Invariant 8 (ADR-0003): primary keys are uuidv7, and uuidv7 is time-ordered.
 *
 * This is not a cosmetic choice. `LedgerEntry` and `Recognition` grow without bound
 * and carry the highest insert rate in the system; random keys (Prisma's default
 * `cuid()`) would scatter every insert across the B-tree and split pages on exactly
 * the hot tables. Time-ordered keys also make cursor pagination in the recognition
 * explorer chronological without a secondary sort column — so if ordering by id
 * ever stops matching ordering by createdAt, the feed silently starts lying.
 */
describe('primary keys are time-ordered uuidv7 values', () => {
  it('generates ids in the database, never in the application', async () => {
    // If a table loses its uuidv7() default, ids start coming from the client and
    // the ordering guarantee is gone.
    const missing = await prisma.$queryRawUnsafe<{ table_name: string; column_default: string }[]>(`
      SELECT table_name, COALESCE(column_default, '(none)') AS column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND column_name = 'id'
        AND table_name NOT IN ('_prisma_migrations')
        AND (column_default IS NULL OR column_default NOT LIKE '%uuidv7()%')
      ORDER BY table_name
    `);
    expect(missing.map((m) => `${m.table_name}.id = ${m.column_default}`)).toEqual([]);
  });

  it('stamps every id with UUID version 7', async () => {
    const rows = await Promise.all([makeUser(), makeUser(), makeUser()]);
    for (const row of rows) {
      // xxxxxxxx-xxxx-7xxx-yxxx-xxxxxxxxxxxx
      expect(row.id[14]).toBe('7');
      expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it('produces strictly increasing ids for sequential ledger inserts', async () => {
    const user = await makeUser();
    const period = await makePeriod();
    const book = new LedgerBook();

    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      const row = await book.post({
        userId: user.id,
        wallet: 'EARNED',
        type: 'RECEIVE',
        delta: 1,
        refType: 'Recognition',
        refId: `019fd400-0000-7000-8000-${String(i).padStart(12, '0')}`,
        periodId: period.id,
      });
      ids.push(row.id);
    }

    // Lexicographic order over the canonical hex form is the same as byte order,
    // which is the same as the B-tree's insert position.
    expect([...ids].sort()).toEqual(ids);
    for (let i = 1; i < ids.length; i++) {
      expect(ids[i]! > ids[i - 1]!, `id ${i} went backwards`).toBe(true);
    }
  });

  it('keeps ordering by id equivalent to ordering by createdAt on the feed', async () => {
    // The property the recognition explorer's cursor pagination depends on.
    const a = await makeUser();
    const b = await makeUser();
    for (let i = 0; i < 25; i++) {
      await prisma.recognition.create({
        data: {
          senderId: i % 2 === 0 ? a.id : b.id,
          receiverId: i % 2 === 0 ? b.id : a.id,
          amount: 5,
          message: `Recognition number ${i} for the ordering test.`,
        },
      });
    }

    const byId = await prisma.recognition.findMany({ orderBy: { id: 'asc' }, select: { id: true } });
    const byTime = await prisma.recognition.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    expect(byId).toEqual(byTime);
  });

  it('carries a timestamp that matches when the row was actually written', async () => {
    // The first 48 bits are Unix milliseconds. A key whose embedded time drifts
    // from createdAt would make id-based cursors skip or repeat rows.
    const before = Date.now();
    const user = await makeUser();
    const after = Date.now();

    const embedded = Number.parseInt(user.id.replaceAll('-', '').slice(0, 12), 16);
    expect(embedded).toBeGreaterThanOrEqual(before - 1000);
    expect(embedded).toBeLessThanOrEqual(after + 1000);
  });

  it('stays ordered even when many rows land inside the same millisecond', async () => {
    // Postgres 18's uuidv7() keeps a sub-millisecond counter; without it a bulk
    // insert would produce a random order inside each millisecond and break cursor
    // pagination for exactly the busiest writes.
    const rows = await prisma.$queryRawUnsafe<{ inversions: bigint }[]>(`
      WITH t AS (SELECT uuidv7()::text AS u, row_number() OVER () AS rn FROM generate_series(1, 500))
      SELECT count(*)::bigint AS inversions
      FROM t a JOIN t b ON b.rn = a.rn + 1
      WHERE b.u <= a.u
    `);
    expect(Number(rows[0]?.inversions ?? -1)).toBe(0);
  });

  it('stores ids as native uuid, not as text', async () => {
    // A text column would sort by collation rather than by bytes and would cost
    // three times the space on the two largest tables.
    const rows = await prisma.$queryRawUnsafe<{ table_name: string; data_type: string }[]>(`
      SELECT table_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'id'
        AND table_name IN ('LedgerEntry', 'Recognition', 'User', 'RedemptionVoucher', 'PairCredit')
    `);
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(row.data_type).toBe('uuid');
  });
});
