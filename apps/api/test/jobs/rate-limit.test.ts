import { describe, expect, it } from 'vitest';

import { RateLimitService } from '../../src/auth/rate-limit.service.js';
import { prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * The login throttle, after Redis (ADR-0006).
 *
 * The property that had to survive the move is atomicity. Redis got it from being
 * single-threaded; here it comes from an upsert against a primary key that
 * includes the window, so there is no read-modify-write for two replicas to
 * interleave. The concurrency test below is the one that would have caught a
 * naive `findFirst`-then-`update` implementation, which passes every sequential
 * test ever written and loses counts under load.
 */

const service = (): RateLimitService =>
  new RateLimitService({ db: prisma } as unknown as PrismaService);

describe('login rate limiting', () => {
  it('COUNTS HITS WITHIN A WINDOW', async () => {
    const limiter = service();

    expect(await limiter.hit('auth:login:nima', 300)).toBe(1);
    expect(await limiter.hit('auth:login:nima', 300)).toBe(2);
    expect(await limiter.hit('auth:login:nima', 300)).toBe(3);
    // A different account has its own budget — the throttle is per credential,
    // not per office.
    expect(await limiter.hit('auth:login:sara', 300)).toBe(1);
  });

  it('LOSES NO COUNTS UNDER CONCURRENCY', async () => {
    const limiter = service();

    const counts = await Promise.all(
      Array.from({ length: 10 }, () => limiter.hit('auth:login:sprayed', 300)),
    );

    // Ten concurrent attempts must produce the ten distinct values 1..10. Any
    // duplicate is a lost update, and a lost update is free attempts for a
    // password spray.
    expect([...counts].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('STARTS A NEW WINDOW WHEN THE OLD ONE ELAPSES', async () => {
    const limiter = service();

    // A one-second window, quantised: the second hit lands in a different bucket
    // and therefore a different row.
    await limiter.hit('auth:login:rolls-over', 1);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(await limiter.hit('auth:login:rolls-over', 1)).toBe(1);

    expect(await prisma.rateLimitCounter.count({ where: { key: 'auth:login:rolls-over' } })).toBe(2);
  });

  it('CLEARS THE COUNTER ON A SUCCESSFUL SIGN-IN', async () => {
    const limiter = service();

    await limiter.hit('auth:login:nima', 300);
    await limiter.hit('auth:login:nima', 300);
    await limiter.reset('auth:login:nima');

    // Somebody who mistyped twice and then got in must not be one attempt away
    // from being locked out tomorrow.
    expect(await limiter.hit('auth:login:nima', 300)).toBe(1);
  });

  it('SWEEPS SPENT WINDOWS AND LEAVES LIVE ONES', async () => {
    const limiter = service();
    await limiter.hit('auth:login:current', 300);
    await prisma.rateLimitCounter.create({
      data: {
        key: 'auth:login:ancient',
        windowStart: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
        count: 4,
      },
    });

    expect(await limiter.pruneExpired()).toBe(1);
    expect(await prisma.rateLimitCounter.count({ where: { key: 'auth:login:current' } })).toBe(1);
  });
});
