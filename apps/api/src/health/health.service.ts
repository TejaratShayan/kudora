/**
 * Two health endpoints, because conflating them is how a dependency blip during a
 * deploy takes an entire cluster down:
 *
 *   liveness   Is this process itself broken? Answers without touching anything
 *              external, so a database blip never gets the pods restarted in a loop.
 *   readiness  Can this process serve traffic? Checks Postgres, so an instance that
 *              has lost its database is taken out of the load balancer instead of
 *              returning 500s.
 *
 * Since the platform moved to a single data store, readiness has exactly one
 * dependency to report. That is the point of the move: the set of things that can
 * be down and the set of things that must be operated are the same set, and it has
 * one member.
 *
 * The directory is deliberately NOT part of readiness. If AD is unreachable, login
 * fails but everything else — the feed, balances, the café counter — still works,
 * and marking the API unready would turn a login outage into a total outage.
 *
 * Neither is the job worker. A replica with JOBS_ENABLED=false is healthy by
 * design, and a stalled worker is an alerting concern, not a reason to stop
 * serving the feed.
 */
import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';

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
  const startedAt = Date.now();
  try {
    await probe();
    return { status: 'up', latencyMs: Date.now() - startedAt };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async readiness(): Promise<HealthReport> {
    const postgres = await timed(() => this.prisma.ping());
    const checks = { postgres };
    const status = Object.values(checks).every((c) => c.status === 'up') ? 'ok' : 'degraded';

    return { status, uptimeSeconds: Math.floor(process.uptime()), checks };
  }
}
