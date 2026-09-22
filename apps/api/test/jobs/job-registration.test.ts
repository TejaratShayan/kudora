import { describe, expect, it, vi } from 'vitest';

import { CelebrationsJob, JOB_CELEBRATIONS } from '../../src/celebrations/celebrations.job.js';
import { CelebrationsModule } from '../../src/celebrations/celebrations.module.js';
import { JOB_VOUCHER_SWEEP, VoucherSweepJob } from '../../src/redemptions/voucher-sweep.job.js';
import { RedemptionsModule } from '../../src/redemptions/redemptions.module.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { CelebrationsService } from '../../src/celebrations/celebrations.service.js';
import type { JobsScheduler } from '../../src/jobs/jobs.scheduler.js';
import type { JobsWorker } from '../../src/jobs/jobs.worker.js';
import type { VouchersService } from '../../src/redemptions/vouchers.service.js';

/**
 * Two engines that ran nothing.
 *
 * `CelebrationsService.runFor` — which decides who is celebrating today and creates
 * the coins for it — had no caller anywhere in `src`. Neither did
 * `VouchersService.sweepExpired`, which is what returns the coins behind a café
 * voucher nobody collected. Both were fully implemented, both were covered by tests
 * that called them directly, and in a running deployment neither ever fired: every
 * birthday was announced and unpaid, and every abandoned voucher held its owner's
 * coins for good.
 *
 * A unit test of the handler cannot catch that, because the handler was never the
 * broken part. So these assert the WIRING: that a job class exists, that it asks the
 * scheduler for a slot under a name and a cron, and — the part that actually failed —
 * that its module declares it as a provider, because a job Nest never instantiates
 * is a job that never registers.
 */

/**
 * The two `register` spies are returned separately from the objects they stand in
 * for: asserting on `worker.register` reads as an unbound method, which the lint
 * rules refuse, and holding the spy directly says what is being checked anyway.
 */
function fakes() {
  const onWorker = vi.fn();
  const onScheduler = vi.fn();
  return {
    onWorker,
    onScheduler,
    worker: { register: onWorker } as unknown as JobsWorker,
    scheduler: { register: onScheduler } as unknown as JobsScheduler,
    config: {
      company: { timezone: 'Asia/Tehran' },
      celebrationCron: '0 1 * * *',
      voucherSweepCron: '*/5 * * * *',
    } as unknown as AppConfigService,
  };
}

/** Nest stores `providers` as class metadata; this is what actually gets wired. */
const providersOf = (module: unknown): unknown[] =>
  (Reflect.getMetadata('providers', module as object) as unknown[] | undefined) ?? [];

describe('the celebration run is scheduled', () => {
  it('registers a handler and a daily slot in company time', () => {
    const { worker, scheduler, config, onWorker, onScheduler } = fakes();
    new CelebrationsJob(config, worker, scheduler, {} as CelebrationsService).onModuleInit();

    expect(onWorker).toHaveBeenCalledWith(
      JOB_CELEBRATIONS,
      expect.any(Function),
      expect.any(Number),
    );
    expect(onScheduler).toHaveBeenCalledWith({
      name: JOB_CELEBRATIONS,
      cron: '0 1 * * *',
      timezone: 'Asia/Tehran',
    });
  });

  it('is a provider of its module, or Nest never constructs it', () => {
    expect(providersOf(CelebrationsModule)).toContain(CelebrationsJob);
  });
});

describe('the expired-voucher sweep is scheduled', () => {
  it('registers a handler and a frequent slot, because a voucher lives 15 minutes', () => {
    const { worker, scheduler, config, onWorker, onScheduler } = fakes();
    new VoucherSweepJob(config, worker, scheduler, {} as VouchersService).onModuleInit();

    expect(onWorker).toHaveBeenCalledWith(
      JOB_VOUCHER_SWEEP,
      expect.any(Function),
      expect.any(Number),
    );
    expect(onScheduler).toHaveBeenCalledWith({
      name: JOB_VOUCHER_SWEEP,
      cron: '*/5 * * * *',
      timezone: 'Asia/Tehran',
    });
  });

  it('is a provider of its module, or Nest never constructs it', () => {
    expect(providersOf(RedemptionsModule)).toContain(VoucherSweepJob);
  });
});
