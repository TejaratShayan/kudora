/**
 * Fixed-window rate limiting, in Postgres.
 *
 * This replaced a Redis INCR/EXPIRE pair when the platform dropped its second
 * data store. The window is quantised by the caller and forms part of the primary
 * key, which turns "increment this counter" into one upsert: no read-modify-write,
 * so two replicas checking the same username at the same instant cannot both see
 * the pre-increment value. Redis got that property from single-threadedness; here
 * it comes from the unique index.
 *
 * ── Failure policy: OPEN ──────────────────────────────────────────────────────
 *
 * A counter error allows the request. Returning "too many attempts" because the
 * limiter itself is broken would lock every employee out of the product over a
 * bookkeeping table, and this throttle is not the only defence: Active Directory
 * enforces its own lockout policy underneath, which is the control that actually
 * protects the account. What this exists for is to stop Kudora relaying a
 * password-spray at the directory.
 */
import { Injectable, Logger } from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Start of the window `at` falls in, so every caller in it shares one row. */
  private windowStart(windowSeconds: number, at: Date = new Date()): Date {
    const size = Math.max(1, windowSeconds) * 1000;
    return new Date(Math.floor(at.getTime() / size) * size);
  }

  /**
   * Counts this hit and returns the running total for the current window.
   *
   * Returns 0 — never a number that could exceed a limit — when the count cannot
   * be taken, so the caller's `count > max` check fails open by construction.
   */
  async hit(key: string, windowSeconds: number): Promise<number> {
    try {
      const windowStart = this.windowStart(windowSeconds);
      const rows = await this.prisma.db.$queryRaw<{ count: number }[]>(Prisma.sql`
        INSERT INTO "RateLimitCounter" ("key", "windowStart", "count")
        VALUES (${key}, ${windowStart}, 1)
        ON CONFLICT ("key", "windowStart")
        DO UPDATE SET "count" = "RateLimitCounter"."count" + 1
        RETURNING "count"
      `);
      return rows[0]?.count ?? 0;
    } catch (error) {
      this.logger.warn({ err: error, key }, 'Rate-limit counter failed; allowing request');
      return 0;
    }
  }

  /** Clears the counter for a key — called on a successful sign-in. */
  async reset(key: string): Promise<void> {
    try {
      await this.prisma.db.rateLimitCounter.deleteMany({ where: { key } });
    } catch (error) {
      this.logger.warn({ err: error, key }, 'Rate-limit reset failed; ignoring');
    }
  }

  /**
   * Drops windows nobody can still be inside.
   *
   * Expiry was free with Redis and is not here, so somebody has to sweep. One day
   * is far longer than any window this table holds, which keeps the sweep
   * independent of whatever the administrator has configured.
   */
  async pruneExpired(): Promise<number> {
    return this.prisma.db.$executeRaw(Prisma.sql`
      DELETE FROM "RateLimitCounter" WHERE "windowStart" < now() - interval '1 day'
    `);
  }
}
