import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

import { PrismaClient } from '../../src/generated/prisma/client.js';
import { testDatabaseUrl } from './env.js';

export const TEST_DATABASE_URL = testDatabaseUrl();

/**
 * One PrismaClient per worker process. The suite runs in a single fork
 * (see vitest.config.ts), so this is effectively one client for the whole run.
 */
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }),
});

/**
 * A raw `pg` pool alongside Prisma, for the tests that need genuinely concurrent
 * transactions on separate connections. Prisma's interactive transactions are
 * serialised on the client, so the café double-spend race cannot be expressed
 * through them — and a race test that quietly serialises is a test that can never
 * fail.
 */
export const pool = new Pool({ connectionString: TEST_DATABASE_URL, max: 10 });

let tableCache: string[] | null = null;

async function publicTables(): Promise<string[]> {
  if (tableCache) return tableCache;
  const rows = await prisma.$queryRawUnsafe<{ tablename: string }[]>(`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `);
  tableCache = rows.map((r) => r.tablename);
  return tableCache;
}

/**
 * The append-only tables, and the statement-level TRUNCATE guard on each.
 *
 * Two ledgers now: the employee one (ADR-0001) and the supplier settlement one,
 * which is the record of real money owed and paid. Both are guarded identically,
 * and both have to be toggled around the wipe.
 */
const GUARDED_LEDGERS = [
  { table: 'LedgerEntry', guard: 'LedgerEntry_no_truncate', row: ['LedgerEntry_no_update', 'LedgerEntry_no_delete'] },
  {
    table: 'VendorLedgerEntry',
    guard: 'VendorLedgerEntry_no_truncate',
    row: ['VendorLedgerEntry_no_update', 'VendorLedgerEntry_no_delete'],
  },
] as const;

/**
 * Wipes every table between tests.
 *
 * WHY TRUNCATE AND NOT DELETE. The append-only triggers raise on every UPDATE and
 * DELETE against "LedgerEntry" (ADR-0001), so DELETE-based cleanup is impossible by
 * design — the invariant this suite exists to prove is the same invariant that
 * blocks the obvious teardown.
 *
 * WHY THE TRIGGER IS TOGGLED. `20260808130000_ledger_append_only_hardening` closed
 * the TRUNCATE hole with a `BEFORE TRUNCATE ... ENABLE ALWAYS` statement trigger,
 * so plain TRUNCATE now raises too — correctly. That leaves a test database with no
 * legitimate way to reset the ledger short of re-running the migrations, which is
 * far too slow for a per-test hook.
 *
 * So the guard is disabled and re-enabled around the wipe, and the whole thing runs
 * inside ONE transaction. That matters: Postgres DDL is transactional, so if the
 * TRUNCATE fails — or the process dies mid-hook — the DISABLE rolls back with it
 * and the trigger is never left off. The post-condition below re-reads
 * `pg_trigger.tgenabled` and refuses to continue unless the guard is back to 'A'
 * (ENABLE ALWAYS), so a suite can never silently run against an unprotected ledger
 * and report that append-only "works".
 *
 * CASCADE is required because TRUNCATE refuses to touch a table that is the target
 * of a foreign key from a table not in the same statement. RESTART IDENTITY is
 * belt-and-braces: nothing here uses sequences (all keys are uuidv7), but a future
 * table that does must not leak counters across tests.
 */
export async function truncateAll(): Promise<void> {
  const tables = await publicTables();
  const list = tables.map((t) => `"public"."${t}"`).join(', ');

  await prisma.$transaction([
    ...GUARDED_LEDGERS.map((l) =>
      prisma.$executeRawUnsafe(`ALTER TABLE "${l.table}" DISABLE TRIGGER "${l.guard}"`),
    ),
    prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`),
    ...GUARDED_LEDGERS.map((l) =>
      prisma.$executeRawUnsafe(`ALTER TABLE "${l.table}" ENABLE ALWAYS TRIGGER "${l.guard}"`),
    ),
  ]);

  await assertTruncateGuardArmed();
}

/** Refuses to let the suite proceed with the append-only guard switched off. */
export async function assertTruncateGuardArmed(): Promise<void> {
  for (const ledger of GUARDED_LEDGERS) {
    const rows = await prisma.$queryRawUnsafe<{ tgname: string; tgenabled: string }[]>(`
      SELECT tgname, tgenabled::text AS tgenabled FROM pg_trigger
      WHERE tgrelid = '"${ledger.table}"'::regclass AND NOT tgisinternal
      ORDER BY tgname
    `);

    const guard = rows.find((r) => r.tgname === ledger.guard);
    if (!guard) {
      throw new Error(
        `"${ledger.guard}" is missing from "${ledger.table}". The append-only hardening ` +
          'migration did not apply, and the tests that assert TRUNCATE is blocked would ' +
          'pass for the wrong reason.',
      );
    }
    if (guard.tgenabled !== 'A') {
      throw new Error(
        `"${ledger.guard}" is ${guard.tgenabled}, expected 'A' (ENABLE ALWAYS). The ` +
          'test teardown left a ledger unprotected.',
      );
    }

    for (const name of ledger.row) {
      const t = rows.find((r) => r.tgname === name);
      // ENABLE ALWAYS, not merely enabled: an 'O' trigger is skipped whenever
      // session_replication_role is 'replica'.
      if (t?.tgenabled !== 'A') {
        throw new Error(`"${name}" is ${t?.tgenabled ?? 'missing'}, expected 'A' (ENABLE ALWAYS).`);
      }
    }
  }
}

export async function closeDb(): Promise<void> {
  await prisma.$disconnect();
  await pool.end();
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures
//
// Kept minimal and explicit. These build the smallest graph each invariant needs,
// rather than reusing the seed: a test that shares fixtures with the seed can only
// ever prove the seed is self-consistent.
// ─────────────────────────────────────────────────────────────────────────────

let counter = 0;
const uniq = (): string => `${process.pid}-${++counter}-${Math.floor(Math.random() * 1e6)}`;

export interface MadeUser {
  id: string;
  samAccountName: string;
  displayName: string;
}

export async function makeUser(
  overrides: { displayName?: string; roles?: string[]; locale?: string } = {},
): Promise<MadeUser> {
  const tag = uniq();
  const row = await prisma.user.create({
    data: {
      ldapUid: `test-guid-${tag}`,
      samAccountName: `test.user.${tag}`,
      distinguishedName: `uid=test.user.${tag},ou=people,dc=kudora,dc=test`,
      email: `test.user.${tag}@example.invalid`,
      userPrincipalName: `test.user.${tag}@example.invalid`,
      displayName: overrides.displayName ?? `Test User ${tag}`,
      joinedAt: new Date('2026-01-01T00:00:00Z'),
      locale: overrides.locale ?? 'en',
      ...(overrides.roles ? { roles: overrides.roles as never } : {}),
    },
    select: { id: true, samAccountName: true, displayName: true },
  });
  return row;
}

export async function makeSeason(
  opts: { name?: string; startsAt?: Date; endsAt?: Date; isActive?: boolean } = {},
): Promise<{ id: string }> {
  return prisma.season.create({
    data: {
      name: opts.name ?? `Season ${uniq()}`,
      startsAt: opts.startsAt ?? new Date('2026-07-01T00:00:00Z'),
      endsAt: opts.endsAt ?? new Date('2026-09-30T23:59:59Z'),
      isActive: opts.isActive ?? true,
    },
    select: { id: true },
  });
}

let periodMonth = 0;

export async function makePeriod(
  opts: { year?: number; month?: number; status?: 'SCHEDULED' | 'OPEN' | 'CLOSED' } = {},
): Promise<{ id: string }> {
  // Unique (year, month) per call so a test can create several periods without
  // colliding on the composite unique key.
  const month = opts.month ?? ((periodMonth++ % 12) + 1);
  const year = opts.year ?? 2026;
  return prisma.allowancePeriod.create({
    data: {
      year,
      month,
      defaultAmount: 500,
      opensAt: new Date(Date.UTC(year, month - 1, 1)),
      closesAt: new Date(Date.UTC(year, month, 1) - 1),
      status: opts.status ?? 'OPEN',
    },
    select: { id: true },
  });
}

export async function makeReward(
  opts: {
    cost?: number;
    category?: string;
    fulfillmentType?: string;
    dailyLimitPerUser?: number | null;
    voucherTtlMinutes?: number | null;
    requiresApproval?: boolean;
    stock?: number | null;
  } = {},
): Promise<{ id: string; cost: number; voucherTtlMinutes: number | null; dailyLimitPerUser: number | null }> {
  const tag = uniq();
  return prisma.reward.create({
    data: {
      slug: `test-reward-${tag}`,
      title: { en: 'Test Espresso', fa: 'اسپرسوی آزمایشی' },
      description: { en: 'A test café item.', fa: 'یک آیتم آزمایشی کافه.' },
      cost: opts.cost ?? 60,
      category: (opts.category ?? 'CAFE') as never,
      fulfillmentType: (opts.fulfillmentType ?? 'INSTANT_VOUCHER') as never,
      requiresApproval: opts.requiresApproval ?? false,
      stock: opts.stock ?? null,
      dailyLimitPerUser: opts.dailyLimitPerUser === undefined ? 2 : opts.dailyLimitPerUser,
      voucherTtlMinutes: opts.voucherTtlMinutes === undefined ? 15 : opts.voucherTtlMinutes,
    },
    select: { id: true, cost: true, voucherTtlMinutes: true, dailyLimitPerUser: true },
  });
}

/**
 * Posts ledger entries the way the production code must: `balanceAfter` is always
 * the arithmetic result of the running balance, never an invented number. This
 * mirrors `post()` in prisma/seed.ts on purpose — if the two ever disagree about
 * what a balance means, one of them is wrong and the drift test will say so.
 */
export class LedgerBook {
  private readonly balances = new Map<string, number>();

  private key(userId: string, wallet: 'GIVING' | 'EARNED'): string {
    return `${userId}:${wallet}`;
  }

  balance(userId: string, wallet: 'GIVING' | 'EARNED'): number {
    return this.balances.get(this.key(userId, wallet)) ?? 0;
  }

  async post(entry: {
    userId: string;
    wallet: 'GIVING' | 'EARNED';
    type: string;
    delta: number;
    refType?: string;
    refId?: string;
    periodId?: string;
    reason?: string;
    createdAt?: Date;
  }): Promise<{ id: string; balanceAfter: number }> {
    const k = this.key(entry.userId, entry.wallet);
    const balanceAfter = (this.balances.get(k) ?? 0) + entry.delta;
    if (balanceAfter < 0) {
      throw new Error(
        `test bug: ${entry.type} would drive ${entry.wallet} negative for ${entry.userId}`,
      );
    }
    this.balances.set(k, balanceAfter);

    const row = await prisma.ledgerEntry.create({
      data: {
        userId: entry.userId,
        wallet: entry.wallet as never,
        type: entry.type as never,
        delta: entry.delta,
        balanceAfter,
        refType: entry.refType ?? null,
        refId: entry.refId ?? null,
        periodId: entry.periodId ?? null,
        reason: entry.reason ?? null,
        ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
      },
      select: { id: true, balanceAfter: true },
    });
    return row;
  }

  /** Writes the wallet row so it agrees with the ledger, as the app must. */
  async snapshotWallet(userId: string, periodId: string, heldBalance = 0): Promise<void> {
    await prisma.wallet.upsert({
      where: { userId_periodId: { userId, periodId } },
      update: {
        givingBalance: this.balance(userId, 'GIVING'),
        earnedBalance: this.balance(userId, 'EARNED'),
        heldBalance,
      },
      create: {
        userId,
        periodId,
        givingBalance: this.balance(userId, 'GIVING'),
        earnedBalance: this.balance(userId, 'EARNED'),
        heldBalance,
      },
    });
  }
}

/** Sum of `delta` over one user's entries for one wallet, straight from the ledger. */
export async function ledgerSum(
  userId: string,
  wallet: 'GIVING' | 'EARNED',
): Promise<number> {
  const agg = await prisma.ledgerEntry.aggregate({
    _sum: { delta: true },
    where: { userId, wallet: wallet as never },
  });
  return agg._sum.delta ?? 0;
}

/** Signed total of `delta` for one ledger type across the whole book. */
export async function typeTotal(type: string): Promise<number> {
  const agg = await prisma.ledgerEntry.aggregate({
    _sum: { delta: true },
    where: { type: type as never },
  });
  return agg._sum.delta ?? 0;
}

/**
 * The ledger entries the send path writes for a recognition, posted for one that
 * a test inserted directly.
 *
 * The totals on the board, a profile and the balances card are read from the
 * ledger, so a bare `Recognition` row is a recognition that paid nobody — and is
 * correctly invisible to every total. This writes what `RecognitionsService.send`
 * writes: SEND on the sender's giving wallet; RECEIVE (face value), BONUS (the
 * multiplier top-up) and PAIR_CAP_FORFEIT on the receiver's earned wallet.
 * `balanceAfter` is not meaningful here; nothing in the totals reads it.
 */
export async function postLedgerFor(recognitionId: string): Promise<void> {
  const r = await prisma.recognition.findUniqueOrThrow({
    where: { id: recognitionId },
    select: { senderId: true, receiverId: true, amount: true, bonusAmount: true, forfeitedAmount: true },
  });
  const ref = { refType: 'Recognition', refId: recognitionId, balanceAfter: 0 };
  await prisma.ledgerEntry.createMany({
    data: [
      { ...ref, userId: r.senderId, wallet: 'GIVING', type: 'SEND', delta: -r.amount },
      { ...ref, userId: r.receiverId, wallet: 'EARNED', type: 'RECEIVE', delta: r.amount },
      ...(r.bonusAmount > 0
        ? [{ ...ref, userId: r.receiverId, wallet: 'EARNED' as const, type: 'BONUS' as const, delta: r.bonusAmount }]
        : []),
      ...(r.forfeitedAmount > 0
        ? [{ ...ref, userId: r.receiverId, wallet: 'EARNED' as const, type: 'PAIR_CAP_FORFEIT' as const, delta: -r.forfeitedAmount }]
        : []),
    ],
  });
}

/** `prisma.recognition.create`, plus the ledger entries a real send would post. */
export async function createRecognition(
  args: Parameters<typeof prisma.recognition.create>[0],
): Promise<{ id: string }> {
  const row = (await prisma.recognition.create(args)) as { id: string };
  await postLedgerFor(row.id);
  return row;
}

/** A recognition as the send path records it — the row and its ledger entries. */
export async function recordRecognition(opts: {
  sender: string;
  receiver: string;
  amount: number;
  bonusAmount?: number;
  forfeitedAmount?: number;
  createdAt?: Date;
  visibility?: 'PUBLIC' | 'PRIVATE';
  message?: string;
}): Promise<{ id: string }> {
  const bonus = opts.bonusAmount ?? 0;
  const forfeited = opts.forfeitedAmount ?? 0;
  return createRecognition({
    data: {
      senderId: opts.sender,
      receiverId: opts.receiver,
      amount: opts.amount,
      bonusAmount: bonus,
      forfeitedAmount: forfeited,
      spendableAmount: opts.amount + bonus - forfeited,
      message: opts.message ?? 'Something specific and true about what they actually did here.',
      visibility: opts.visibility ?? 'PUBLIC',
      ...(opts.createdAt === undefined ? {} : { createdAt: opts.createdAt }),
    },
    select: { id: true },
  });
}
