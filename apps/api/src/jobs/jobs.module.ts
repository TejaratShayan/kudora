/**
 * Background work, on Postgres.
 *
 * Global, like the BullMQ module it replaces, so a feature module can enqueue
 * without importing plumbing. The worker is wired to the scheduler here rather
 * than in either class, so neither has to know the other exists.
 */
import { Global, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { JobsScheduler } from './jobs.scheduler.js';
import { JobsService } from './jobs.service.js';
import { JobsWorker } from './jobs.worker.js';

@Global()
@Module({
  providers: [JobsService, JobsWorker, JobsScheduler],
  exports: [JobsService, JobsWorker, JobsScheduler],
})
export class JobsModule implements OnModuleInit {
  constructor(
    private readonly worker: JobsWorker,
    private readonly scheduler: JobsScheduler,
  ) {}

  onModuleInit(): void {
    this.worker.setMaintenanceHook(() => this.scheduler.ensureScheduled());
  }
}
