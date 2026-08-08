/**
 * PrismaClient as an injectable service, with the two things the rest of the API
 * needs from it: a lifecycle that actually closes the pool, and a transaction
 * helper that takes real row locks before touching coins.
 *
 * Composition rather than `extends PrismaClient`: in Prisma 7 the export is a
 * constructor value produced by `getPrismaClientClass()`, not a class declaration,
 * and subclassing it drags the whole generic parameter list into every reference.
 * `prisma.db.user.findMany()` costs one property access and keeps the types exact.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

import { AppConfigService } from '../config/config.service.js';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';

/** Prisma's in-transaction client: same models, no nested `$transaction`. */
export type TransactionClient = Prisma.TransactionClient;

export interface CoinLockInput {
  /** Every user whose wallet this operation will read or write. */
  readonly userIds: readonly string[];
  /** The allowance period whose wallet rows are being moved. */
  readonly periodId: string;
}

export interface CoinLockOptions {
  /** Milliseconds Prisma will wait for the transaction to finish. */
  readonly timeoutMs?: number;
}

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly pool: pg.Pool;
  readonly db: PrismaClient;

  constructor(config: AppConfigService) {
    // We own the pool rather than letting the adapter create one, so shutdown can
    // actually drain it. An adapter-owned pool keeps the process alive on SIGTERM.
    this.pool = new pg.Pool({
      connectionString: config.database.url,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      // Postgres runs in UTC on purpose (see common/time/company-time.ts). Pinning
      // it here stops a developer's local TZ from silently changing period edges.
      options: '-c timezone=UTC',
      application_name: 'kudora-api',
    });

    this.db = new PrismaClient({ adapter: new PrismaPg(this.pool) });
  }

  async onModuleInit(): Promise<void> {
    await this.db.$connect();
    this.logger.log('Database pool connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
    await this.pool.end();
    this.logger.log('Database pool closed');
  }

  /** Cheapest possible liveness probe: one round trip, no table access. */
  async ping(): Promise<void> {
    await this.db.$queryRaw`SELECT 1`;
  }

  /**
   * Runs `fn` inside a transaction that already holds `SELECT ... FOR UPDATE` on
   * every wallet it will touch.
   *
   * Why locks and not just the optimistic `Wallet.version` counter: a send reads a
   * balance, decides whether it is affordable, and then writes. Two concurrent
   * sends from the same wallet can both read 100, both decide 100 is enough, and
   * both write — and the CHECK constraint only catches it if the result goes
   * negative, which it does not when the second write is computed from the same
   * stale read. The lock serialises the read, so affordability is decided against
   * a balance nobody else can change.
   *
   * Rows are locked in a deterministic order (`userId` ascending). A multi-recipient
   * send touches several wallets, and two such sends with overlapping recipients in
   * opposite orders would otherwise deadlock. Ordering makes that impossible rather
   * than rare.
   */
  async withCoinLock<R>(
    input: CoinLockInput,
    fn: (tx: TransactionClient) => Promise<R>,
    options: CoinLockOptions = {},
  ): Promise<R> {
    const userIds = [...new Set(input.userIds)].sort();
    if (userIds.length === 0) {
      throw new Error('withCoinLock called with no users — a coin movement always has an owner');
    }

    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw(Prisma.sql`
          SELECT "id"
          FROM "Wallet"
          WHERE "periodId" = ${input.periodId}::uuid
            AND "userId" IN (${Prisma.join(userIds.map((id) => Prisma.sql`${id}::uuid`))})
          ORDER BY "userId"
          FOR UPDATE
        `);
        return fn(tx);
      },
      {
        timeout: options.timeoutMs ?? 10_000,
        maxWait: 5_000,
      },
    );
  }

  /**
   * Advisory lock for cluster-wide singletons — the nightly LDAP sync, period
   * rollover, reconciliation. Two API replicas both firing the same repeatable job
   * is normal in a rolling deploy; two of them writing the same grants is not.
   *
   * Returns false immediately if another holder has it, rather than queueing: a
   * missed nightly run is recoverable, a doubled one is not.
   */
  async withAdvisoryLock<R>(key: string, fn: () => Promise<R>): Promise<R | null> {
    const lockId = advisoryLockId(key);
    const rows = await this.db.$queryRaw<{ locked: boolean }[]>(
      Prisma.sql`SELECT pg_try_advisory_lock(${lockId}::bigint) AS "locked"`,
    );
    if (rows[0]?.locked !== true) {
      this.logger.warn({ key }, 'Advisory lock already held elsewhere; skipping run');
      return null;
    }
    try {
      return await fn();
    } finally {
      await this.db.$queryRaw(Prisma.sql`SELECT pg_advisory_unlock(${lockId}::bigint)`);
    }
  }
}

/**
 * Stable 63-bit hash of a lock name. Postgres advisory locks are keyed by bigint,
 * so the name has to collapse to a number; FNV-1a is deterministic across restarts
 * and replicas, which is the only property that matters here.
 */
export function advisoryLockId(key: string): bigint {
  let hash = 0xcbf2_9ce4_8422_2325n;
  const prime = 0x0000_0100_0000_01b3n;
  const mask = 0xffff_ffff_ffff_ffffn;
  for (const byte of Buffer.from(key, 'utf8')) {
    hash = ((hash ^ BigInt(byte)) * prime) & mask;
  }
  // Clear the sign bit: Postgres bigint is signed and a negative key is legal but
  // makes `pg_locks` output confusing to read during an incident.
  return hash & 0x7fff_ffff_ffff_ffffn;
}
