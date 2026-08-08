/**
 * The BullMQ worker and scheduler for the nightly directory sync.
 *
 * The repeatable job is registered on boot with a fixed key, so a restart replaces
 * the schedule rather than adding a second one — the classic way a "nightly" job
 * becomes an hourly job after a few deploys.
 *
 * The cron is evaluated in COMPANY_TIMEZONE. `0 2 * * *` is meant to be 02:00 in
 * Tehran, when nobody is using the product; in UTC it would land at 22:30 local,
 * which is neither quiet nor what the admin configured.
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';

import { AppConfigService } from '../config/config.service.js';
import { QUEUE_LDAP_SYNC } from '../queue/queue.module.js';
import { LdapSyncService } from './ldap-sync.service.js';
import type { SyncSummary } from './ldap-sync.service.js';

export interface LdapSyncJobData {
  readonly trigger: 'cron' | 'manual';
  readonly actorId: string | null;
}

const REPEATABLE_JOB_ID = 'nightly-directory-sync';

@Processor(QUEUE_LDAP_SYNC, {
  // One at a time. The sync holds an advisory lock anyway, but a second concurrent
  // job would just fail to get it and burn a retry.
  concurrency: 1,
})
export class LdapSyncProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(LdapSyncProcessor.name);

  constructor(
    @InjectQueue(QUEUE_LDAP_SYNC) private readonly queue: Queue<LdapSyncJobData>,
    private readonly config: AppConfigService,
    private readonly sync: LdapSyncService,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    const { syncCron } = this.config.ldap;
    await this.queue.add(
      REPEATABLE_JOB_ID,
      { trigger: 'cron', actorId: null },
      {
        repeat: { pattern: syncCron, tz: this.config.company.timezone },
        // A stable jobId means re-registering on every boot updates the existing
        // schedule instead of stacking another one beside it.
        jobId: REPEATABLE_JOB_ID,
      },
    );
    this.logger.log(
      { pattern: syncCron, timezone: this.config.company.timezone },
      'Nightly directory sync scheduled',
    );
  }

  async process(job: Job<LdapSyncJobData>): Promise<SyncSummary | { skipped: true }> {
    this.logger.log({ jobId: job.id, trigger: job.data.trigger }, 'Directory sync job started');
    const summary = await this.sync.run(job.data.trigger, job.data.actorId);
    // null means another replica held the advisory lock. Not a failure — reporting
    // it as one would retry a job whose work has already been done.
    return summary ?? { skipped: true };
  }
}
