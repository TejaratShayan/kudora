/**
 * Registers the expired-voucher sweep with the job queue.
 *
 * ── The coins were never coming back ─────────────────────────────────────────
 *
 * `VouchersService.sweepExpired` had no caller outside the test suite. The README
 * says an unburned voucher releases its hold and the coins return; in a running
 * deployment they did not. The redemption stayed APPROVED, the earned balance
 * stayed debited and `heldBalance` stayed held — for good — every time somebody
 * bought a coffee and walked away from the counter.
 *
 * ── Why every five minutes ───────────────────────────────────────────────────
 *
 * The voucher TTL is fifteen minutes by default, deliberately short so a code
 * cannot become an informal tradeable token. A nightly sweep would hold somebody's
 * coins for the rest of the day over a coffee they never collected, which is a
 * worse answer than the bug being fixed. Five minutes makes the refund feel
 * immediate without the sweep ever doing meaningful work on an empty queue — the
 * query is an indexed lookup for expired-and-unburned, and the job rows it creates
 * are pruned on the worker's own maintenance beat.
 *
 * Safe at any frequency: the sweep claims each redemption with a conditional
 * `UPDATE ... WHERE status = 'APPROVED'`, so two runs racing produce one refund.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { AppConfigService } from '../config/config.service.js';
import { JobsScheduler } from '../jobs/jobs.scheduler.js';
import { JobsWorker } from '../jobs/jobs.worker.js';
import { VouchersService } from './vouchers.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export const JOB_VOUCHER_SWEEP = 'voucher-sweep';

const LEASE_SECONDS = 2 * 60;

@Injectable()
export class VoucherSweepJob implements OnModuleInit {
  private readonly logger = new Logger(VoucherSweepJob.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly worker: JobsWorker,
    private readonly scheduler: JobsScheduler,
    private readonly vouchers: VouchersService,
  ) {}

  onModuleInit(): void {
    this.worker.register(JOB_VOUCHER_SWEEP, () => this.run(), LEASE_SECONDS);
    this.scheduler.register({
      name: JOB_VOUCHER_SWEEP,
      cron: this.config.voucherSweepCron,
      timezone: this.config.company.timezone,
    });
  }

  private async run(): Promise<Prisma.InputJsonValue> {
    const result = await this.vouchers.sweepExpired(new Date());
    // Silent on a quiet beat: this runs 288 times a day and a log line per run
    // would bury everything else.
    if (result.refunded > 0 || result.failed > 0) {
      this.logger.log(result, 'Expired voucher sweep finished');
    }
    return { ...result };
  }
}
