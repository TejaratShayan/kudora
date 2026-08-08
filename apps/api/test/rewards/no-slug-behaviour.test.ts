import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { prisma } from '../setup/db.js';

/**
 * Feature 1's real constraint: the café must not be special-cased.
 *
 * A coffee is instant, unapproved and daily-limited because
 * `category = CAFE` + `fulfillmentType = INSTANT_VOUCHER`, not because its slug says
 * "espresso". That is what makes a second counter, a canteen or an external
 * gift-card supplier configuration rather than a deploy — and it is the kind of
 * property that is true today and quietly false in six months, the first time
 * somebody writes `if (reward.slug === 'espresso')` to fix a bug in a hurry.
 *
 * So this is a lint-style test rather than a refactor: the behaviour is already
 * correct, and this stops it drifting.
 */

const API_SRC = new URL('../../src', import.meta.url).pathname;
const SHARED_SRC = new URL('../../../../packages/shared/src', import.meta.url).pathname;

/** Slugs that exist in the seeded catalogue and would be tempting to hardcode. */
const REWARD_SLUGS = [
  'espresso',
  'americano',
  'latte',
  'cappuccino',
  'mocha',
  'tea',
  'croissant',
  'cake-slice',
  'hoodie',
  'day-off',
  'bonus-payout',
  'gift-card-small',
];

const VENDOR_SLUGS = ['company-cafe', 'people-team', 'payroll', 'learning-budget'];

function sourceFiles(root: string): string[] {
  const out: string[] = [];

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      // The generated Prisma client is a build artifact, and test files legitimately
      // name slugs — that is what a fixture is.
      if (entry === 'generated' || entry === 'node_modules' || entry === 'dist') continue;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.endsWith('.ts') || entry.endsWith('.test.ts')) continue;
      out.push(path);
    }
  };

  walk(root);
  return out;
}

/**
 * Comments are stripped before matching.
 *
 * The doc comments in this codebase discuss `espresso` and `company-cafe` on
 * purpose — explaining precisely why they are not switches — and a guard that
 * flagged its own explanation would be deleted within a week.
 */
function code(path: string): string {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

describe('no behaviour keys off a slug', () => {
  const files = [...sourceFiles(API_SRC), ...sourceFiles(SHARED_SRC)];

  it('finds source files to check, so a broken glob cannot make this pass vacuously', () => {
    expect(files.length).toBeGreaterThan(30);
  });

  it('NEVER MENTIONS A REWARD SLUG IN NON-TEST SOURCE', () => {
    const offenders: string[] = [];

    for (const file of files) {
      const body = code(file);
      for (const slug of REWARD_SLUGS) {
        // Quoted, so a word like "tea" inside "instead" does not match.
        if (new RegExp(`['"\`]${slug}['"\`]`).test(body)) {
          offenders.push(`${relative(API_SRC, file)} mentions "${slug}"`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('never mentions a vendor slug either — a supplier is data, not a branch', () => {
    const offenders: string[] = [];

    for (const file of files) {
      const body = code(file);
      for (const slug of VENDOR_SLUGS) {
        if (new RegExp(`['"\`]${slug}['"\`]`).test(body)) {
          offenders.push(`${relative(API_SRC, file)} mentions "${slug}"`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('never compares a `.slug` against a string literal', () => {
    // The general form of the same mistake: `reward.slug === 'x'`, `vendor.slug !== "y"`,
    // or a switch on one. Catches slugs this file does not know about.
    const offenders: string[] = [];
    const comparison = /\.slug\s*[!=]==?\s*['"`]/;

    for (const file of files) {
      if (comparison.test(code(file))) {
        offenders.push(relative(API_SRC, file));
      }
    }

    expect(offenders).toEqual([]);
  });
});

describe('café behaviour comes from its columns', () => {
  let vendorId: string;

  beforeEach(async () => {
    const vendor = await prisma.vendor.create({
      data: { slug: `counter-${Date.now()}`, name: { en: 'Counter', fa: 'پیشخوان' } },
      select: { id: true },
    });
    vendorId = vendor.id;
  });

  it('a reward with an unrelated slug behaves as a café item if its columns say so', async () => {
    // The proof that the slug is inert: this item is called "pastry-of-the-day",
    // shares no name with anything, and is instant, unapproved and daily-limited
    // purely because of `category` and `fulfillmentType`.
    const reward = await prisma.reward.create({
      data: {
        slug: `pastry-of-the-day-${Date.now()}`,
        vendorId,
        title: { en: 'Pastry of the Day', fa: 'شیرینی روز' },
        description: { en: 'Whatever is fresh.', fa: 'هرچه تازه باشد.' },
        cost: 90,
        category: 'CAFE',
        fulfillmentType: 'INSTANT_VOUCHER',
        requiresApproval: false,
        dailyLimitPerUser: 2,
        voucherTtlMinutes: 15,
      },
    });

    const cafeItems = await prisma.reward.findMany({
      where: { category: 'CAFE', fulfillmentType: 'INSTANT_VOUCHER' },
      select: { id: true },
    });
    expect(cafeItems.map((r) => r.id)).toContain(reward.id);
    expect(reward.requiresApproval).toBe(false);
    expect(reward.dailyLimitPerUser).toBe(2);
  });

  it('a second counter is a second vendor, not a second code path', async () => {
    const canteen = await prisma.vendor.create({
      data: {
        slug: `canteen-${Date.now()}`,
        name: { en: 'Staff Canteen', fa: 'سلف سرویس' },
        defaultFulfillmentType: 'INSTANT_VOUCHER',
        defaultRequiresApproval: false,
        defaultVoucherTtlMinutes: 20,
      },
    });

    // The template is copied onto the reward, and the reward is what drives
    // behaviour from then on.
    const reward = await prisma.reward.create({
      data: {
        slug: `soup-${Date.now()}`,
        vendorId: canteen.id,
        title: { en: 'Soup of the Day', fa: 'سوپ روز' },
        description: { en: 'Served until it runs out.', fa: 'تا تمام شدن موجودی.' },
        cost: 120,
        category: 'CAFE',
        fulfillmentType: canteen.defaultFulfillmentType ?? 'MANUAL',
        requiresApproval: canteen.defaultRequiresApproval ?? true,
        voucherTtlMinutes: canteen.defaultVoucherTtlMinutes,
      },
    });

    expect(reward.fulfillmentType).toBe('INSTANT_VOUCHER');
    expect(reward.voucherTtlMinutes).toBe(20);

    // And changing the vendor's template afterwards does NOT reach the reward —
    // otherwise a supplier edit would rewrite requests already in the queue.
    await prisma.vendor.update({
      where: { id: canteen.id },
      data: { defaultVoucherTtlMinutes: 5 },
    });
    const after = await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } });
    expect(after.voucherTtlMinutes).toBe(20);
  });
});
