/**
 * Registers the directory sync with the job queue: one handler, one schedule.
 *
 * This replaced a BullMQ processor. The behaviour it had to keep is all here —
 * one run at a time, the cron evaluated in COMPANY_TIMEZONE, and a restart that
 * updates the schedule instead of stacking another copy beside it.
 *
 * The lease is deliberately long. A full pull of ~140 directory entries takes
 * seconds, but a slow or half-answering AD can stretch that, and declaring the
 * job dead while it is still talking to the directory would start a second copy —
 * which the advisory lock inside LdapSyncService would then refuse anyway, so the
 * only outcome would be a burnt retry.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { AppConfigService } from '../config/config.service.js';
import { JobsScheduler } from '../jobs/jobs.scheduler.js';
import { JobsWorker } from '../jobs/jobs.worker.js';
import { LdapSyncService } from './ldap-sync.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export const JOB_DIRECTORY_SYNC = 'directory-sync';

const LEASE_SECONDS = 30 * 60;

export interface LdapSyncJobData {
  readonly trigger: 'cron' | 'manual';
  readonly actorId: string | null;
}

function readJobData(data: Prisma.JsonValue): LdapSyncJobData {
  const record: Record<string, unknown> =
    typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {};
  const trigger = record.trigger === 'manual' ? 'manual' : 'cron';
  const actorId = typeof record.actorId === 'string' ? record.actorId : null;
  return { trigger, actorId };
}

@Injectable()
export class LdapSyncJob implements OnModuleInit {
  private readonly logger = new Logger(LdapSyncJob.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly worker: JobsWorker,
    private readonly scheduler: JobsScheduler,
    private readonly sync: LdapSyncService,
  ) {}

  onModuleInit(): void {
    this.worker.register(JOB_DIRECTORY_SYNC, (data) => this.run(data), LEASE_SECONDS);
    this.scheduler.register({
      name: JOB_DIRECTORY_SYNC,
      cron: this.config.ldap.syncCron,
      timezone: this.config.company.timezone,
    });
  }

  private async run(data: Prisma.JsonValue): Promise<Prisma.InputJsonValue> {
    const { trigger, actorId } = readJobData(data);
    this.logger.log({ trigger }, 'Directory sync job started');

    const summary = await this.sync.run(trigger, actorId);
    // null means another process held the advisory lock. Not a failure — reporting
    // it as one would retry a job whose work has already been done.
    if (summary === null) return { skipped: true };

    // The summary carries Dates and readonly arrays, neither of which is a JSON
    // input value. The round trip is the cheapest correct conversion, and produces
    // exactly what the jsonb column would store anyway.
    return JSON.parse(JSON.stringify({ trigger, ...summary })) as Prisma.InputJsonValue;
  }
}
