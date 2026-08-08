/**
 * Health checks.
 *
 * Two endpoints with different jobs, because conflating them is how a rolling
 * deploy takes an entire cluster down:
 *
 *   liveness   Is this process itself broken? Answers without touching anything
 *              external, so a Redis outage never gets the pods restarted in a loop.
 *   readiness  Can this process serve traffic? Checks Postgres and Redis, so an
 *              instance that has lost its database is taken out of the load balancer
 *              instead of returning 500s.
 *
 * The directory is deliberately NOT part of readiness. If AD is unreachable, login
 * fails but everything else — the feed, balances, the café counter — still works,
 * and marking the API unready would turn a login outage into a total outage.
 */
import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

export type CheckStatus = 'up' | 'down';

export interface DependencyCheck {
  readonly status: CheckStatus;
  readonly latencyMs: number;
  readonly error?: string;
}

export interface HealthReport {
  readonly status: 'ok' | 'degraded';
  readonly uptimeSeconds: number;
  readonly checks: Record<string, DependencyCheck>;
}

async function timed(probe: () => Promise<void>): Promise<DependencyCheck> {
  const started = Date.now();
  try {
    await probe();
    return { status: 'up', latencyMs: Date.now() - started };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : 'unknown error',
    };
  }
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async readiness(): Promise<HealthReport> {
    // Probed in parallel: a down dependency should not add its timeout to the
    // others', or the health endpoint itself becomes the slow thing.
    const [postgres, redis] = await Promise.all([
      timed(() => this.prisma.ping()),
      timed(() => this.redis.ping()),
    ]);

    const checks = { postgres, redis };
    const status = Object.values(checks).every((c) => c.status === 'up') ? 'ok' : 'degraded';

    return { status, uptimeSeconds: Math.floor(process.uptime()), checks };
  }
}
