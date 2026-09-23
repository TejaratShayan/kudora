import cronParser from 'cron-parser';
import { describe, expect, it } from 'vitest';

import { envSchema } from '../../src/config/env.schema.js';
import { jalaliMonthStart } from '../../src/common/time/company-time.js';

/**
 * The rollover has to fire on the first day of every JALALI month.
 *
 * It was `0 0 1 * *`, which is the first of the GREGORIAN month — a date the
 * allowance period shares with it roughly never. 1 Mehr 1405 is 23 September
 * 2026, so the run that should have opened Mehr was sitting in the queue for
 * 1 October: eight days of an expired allowance nobody could give from, with the
 * balances card counting down to a reset that had already been missed.
 *
 * Shahrivar was worse than late. A run only ever opens the period it finds itself
 * in, so when 1 September came and went the month it should have opened was
 * already the month before, and it never opened at all.
 *
 * Cron has no Jalali calendar, so the pattern cannot say this directly. What it
 * can do is ask every night — which is what this asserts, in the only terms that
 * matter: for every month of the year, is there a run inside its first day?
 */

const TZ = 'Asia/Tehran';
const A_DAY = 24 * 3600_000;

/** The default is what runs when a deployment has not overridden it. */
const pattern = envSchema.shape.PERIOD_ROLLOVER_CRON.parse(undefined);

function firstRunAfter(from: Date): Date {
  return cronParser
    .parseExpression(pattern, { currentDate: from, tz: TZ })
    .next()
    .toDate();
}

describe('the period rollover schedule', () => {
  it('RUNS ON THE FIRST DAY OF EVERY JALALI MONTH', async () => {
    const late: string[] = [];

    for (let month = 1; month <= 12; month++) {
      const opensAt = jalaliMonthStart(1405, month, TZ);
      // A second before the month opens, so the next run is the one that would
      // have to open it.
      const run = firstRunAfter(new Date(opensAt.getTime() - 1_000));
      const lateBy = run.getTime() - opensAt.getTime();

      if (lateBy >= A_DAY) {
        late.push(`month ${month}: ${Math.floor(lateBy / A_DAY)} days late`);
      }
    }

    expect(late).toEqual([]);
  });

  it('is not a day-of-month pattern, which is the shape of the bug', () => {
    // Stated separately because the test above passes for any pattern frequent
    // enough, and this is the specific mistake to keep out: 1405/07 begins on
    // 23 September, so "1" can only ever mean the wrong calendar's first.
    const dayOfMonth = pattern.trim().split(/\s+/)[2];
    expect(dayOfMonth).toBe('*');
  });

  it('fires at most a day after any instant, so an outage costs a day', () => {
    // The scheduler computes the NEXT occurrence from now, so a process that was
    // down across a monthly slot never catches it up — everybody would wait for
    // the following month.
    const someInstant = new Date('2026-09-23T10:00:00Z');
    const run = firstRunAfter(someInstant);
    expect(run.getTime() - someInstant.getTime()).toBeLessThanOrEqual(A_DAY);
  });
});
