import { readFileSync } from 'node:fs';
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

/**
 * And what the CLUSTER runs, which is not the same question.
 *
 * The default was only half the bug. `k8s/configmap.yaml` set the value
 * explicitly, and an environment variable beats a default — so production would
 * have kept opening the month on the Gregorian first no matter what the schema
 * said. Anything asserting only the default would have passed while the deployed
 * system stayed broken, which is exactly the shape of failure that hid this for
 * two months.
 */
const CONFIGMAP = new URL('../../../../k8s/configmap.yaml', import.meta.url).pathname;

function configuredCron(key: string): string | null {
  const line = new RegExp(`^\\s*${key}:\\s*"([^"]+)"`, 'm').exec(readFileSync(CONFIGMAP, 'utf8'));
  return line === null ? null : line[1]!;
}

function firstRunAfter(from: Date, expression: string = pattern): Date {
  return cronParser.parseExpression(expression, { currentDate: from, tz: TZ }).next().toDate();
}

/** Every month of a year, and how late the first run after it opens would be. */
function monthsOpenedLateBy(expression: string): string[] {
  const late: string[] = [];
  for (let month = 1; month <= 12; month++) {
    const opensAt = jalaliMonthStart(1405, month, TZ);
    const run = firstRunAfter(new Date(opensAt.getTime() - 1_000), expression);
    const lateBy = run.getTime() - opensAt.getTime();
    if (lateBy >= A_DAY) late.push(`month ${month}: ${Math.floor(lateBy / A_DAY)} days late`);
  }
  return late;
}

describe('the period rollover schedule', () => {
  it('RUNS ON THE FIRST DAY OF EVERY JALALI MONTH', () => {
    expect(monthsOpenedLateBy(pattern)).toEqual([]);
  });

  it('and so does the value the cluster is actually configured with', () => {
    const deployed = configuredCron('PERIOD_ROLLOVER_CRON');
    expect(deployed, 'PERIOD_ROLLOVER_CRON is missing from k8s/configmap.yaml').not.toBeNull();
    expect(monthsOpenedLateBy(deployed!)).toEqual([]);
  });

  it('ships the two schedules that had no cron entry at all', () => {
    // Both jobs have a working default, so a missing entry breaks nothing — it
    // just means the cluster's copy of the schedule is silence, and the next
    // person to ask "when do birthday grants run?" reads a file that does not say.
    expect(configuredCron('CELEBRATION_CRON')).not.toBeNull();
    expect(configuredCron('VOUCHER_SWEEP_CRON')).not.toBeNull();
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
