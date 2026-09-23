import { beforeEach, describe, expect, it } from 'vitest';

import { RecognitionsService } from '../../src/recognitions/recognitions.service.js';
import { ModerationService } from '../../src/moderation/moderation.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makePeriod, makeSeason, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Feature 3 — proving the admin settings actually reach the send path.
 *
 * The failure this file exists to catch is the one the SettingsService doc comment
 * warns about and that no type checker can see: an admin changes a limit, the row is
 * written, the form says "saved", and the send endpoint carries on reading a
 * constant. It looks like it worked, which is what makes it expensive.
 *
 * So these tests change a `Setting` row and then drive a REAL send, asserting on the
 * coins that move rather than on what the service was asked to read.
 */

const message = 'Stayed late to unblock the customer, and never mentioned it afterwards.';

async function setSetting(key: string, value: unknown): Promise<void> {
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: value as never },
    update: { value: value as never },
  });
}

describe('settings reach the send path', () => {
  let service: RecognitionsService;
  let sender: { id: string };
  let receiver: { id: string };
  let periodId: string;
  let tagId: string;

  beforeEach(async () => {
    // A fresh SettingsService per test: its 5-second memo would otherwise carry a
    // previous test's values across the truncate.
    const prismaService = { db: prisma } as unknown as PrismaService;
    const settings = new SettingsService(prismaService);
    // The send path consults the moderation config (forbidden words) before it
    // moves any money, so the service under test needs a real one — with no
    // words configured it allows everything, which is the fixture state.
    service = new RecognitionsService(
      prismaService,
      settings,
      new ModerationService(prismaService, settings),
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );

    sender = await makeUser();
    receiver = await makeUser();
    const period = await makePeriod();
    periodId = period.id;
    await makeSeason();

    await prisma.wallet.create({
      data: { userId: sender.id, periodId, givingBalance: 1_000 },
    });
    await prisma.wallet.create({ data: { userId: receiver.id, periodId } });

    const tag = await prisma.tag.create({
      data: {
        slug: `ownership-${Date.now()}`,
        label: { en: 'Ownership', fa: 'مالکیت' },
        icon: 'flag',
        color: '#F2A93B',
      },
    });
    tagId = tag.id;
  });

  const send = async (amount: number, text = message) =>
    service.send(sender.id, {
      receiverIds: [receiver.id],
      amount,
      message: text,
      tagIds: [tagId],
      visibility: 'PUBLIC',
    });

  // ── the forbidden-word list reaches the send path ─────────────────────────

  it('REFUSES KUDOS SENT TO A SUSPENDED ACCOUNT', async () => {
    await prisma.user.update({
      where: { id: receiver.id },
      data: { suspendedAt: new Date(), suspendedReason: 'Under review' },
    });

    /*
     * `isActive` is untouched here, which is the point: the directory still
     * believes this person is fine, and only the suspension column says
     * otherwise. Checking `isActive` alone — as the send path did — would let
     * Kudos flow to somebody an administrator locked out this morning.
     */
    await expect(send(25)).rejects.toThrow(/deactivated account/i);

    await prisma.user.update({
      where: { id: receiver.id },
      data: { suspendedAt: null, suspendedReason: null },
    });
    await expect(send(25)).resolves.toBeDefined();
  });

  it('blocks a send containing a forbidden word, whole-word only', async () => {
    await setSetting('moderation.forbiddenWords', ['rubbish']);

    await expect(
      send(25, 'this was rubbish work honestly and here is padding to pass length'),
    ).rejects.toThrow(/blocked language/);

    /**
     * The whole-word half is the part worth an integration test: the previous
     * implementation matched substrings, so "masterclass" with "ass" forbidden
     * was exactly the send it wrongly refused.
     */
    await setSetting('moderation.forbiddenWords', ['ass']);
    await expect(
      send(25, 'a masterclass in patience from start to finish, truly appreciated'),
    ).resolves.toBeDefined();
  });

  // ── the anti-trading toggle ───────────────────────────────────────────────

  it('enforces the pair cap by default', async () => {
    await setSetting('antiTrading.pairSpendableCapPerSeason', 50);

    const first = await send(50);
    expect(first.totalForfeited).toBe(0);

    // The second send is entirely above the cap. `totalCredited` counts the
    // SPENDABLE part, so it is 0 here — but the recognition still happened and the
    // RECEIVE still posted at face value, which is what keeps the books balanced
    // and the forfeit auditable rather than a silent non-credit.
    const second = await send(50);
    expect(second.totalForfeited).toBe(50);
    expect(second.totalCredited).toBe(0);

    const received = await prisma.ledgerEntry.aggregate({
      where: { userId: receiver.id, type: 'RECEIVE' },
      _sum: { delta: true },
    });
    expect(received._sum.delta).toBe(100);

    const clawback = await prisma.ledgerEntry.aggregate({
      where: { userId: receiver.id, type: 'PAIR_CAP_FORFEIT' },
      _sum: { delta: true },
    });
    expect(clawback._sum.delta).toBe(-50);
  });

  it('STOPS FORFEITING WHEN AN ADMIN TURNS ENFORCEMENT OFF', async () => {
    await setSetting('antiTrading.pairSpendableCapPerSeason', 50);
    await setSetting('antiTrading.enabled', false);

    await send(50);
    const second = await send(50);
    expect(second.totalForfeited).toBe(0);
    expect(second.totalCredited).toBe(50);
  });

  it('keeps the PairCredit bookkeeping while disabled, so re-enabling is not a fresh start', async () => {
    // The tempting implementation branches around the cap entirely when disabled,
    // which loses the running total — and then everyone gets a clean slate the
    // moment enforcement comes back on.
    await setSetting('antiTrading.pairSpendableCapPerSeason', 50);
    await setSetting('antiTrading.enabled', false);

    await send(80);

    const season = await prisma.season.findFirstOrThrow({ where: { isActive: true } });
    const pair = await prisma.pairCredit.findUniqueOrThrow({
      where: {
        receiverId_senderId_seasonId: {
          receiverId: receiver.id,
          senderId: sender.id,
          seasonId: season.id,
        },
      },
    });
    expect(pair.spendableTotal).toBe(80);
  });

  it('a cap of 0 means unlimited, which is not the same as enforcement being off', async () => {
    await setSetting('antiTrading.pairSpendableCapPerSeason', 0);
    await setSetting('antiTrading.enabled', true);

    const result = await send(100);
    expect(result.totalForfeited).toBe(0);
  });

  it('SEND and RECEIVE still reconcile exactly whichever way the toggle is set', async () => {
    // The forfeit is a separate clawback entry precisely so this stays true; a
    // "disabled" path that skipped the RECEIVE would break conservation silently.
    await setSetting('antiTrading.pairSpendableCapPerSeason', 40);
    await send(50);
    await setSetting('antiTrading.enabled', false);
    await send(50);

    const sent = await prisma.ledgerEntry.aggregate({
      where: { type: 'SEND' },
      _sum: { delta: true },
    });
    const received = await prisma.ledgerEntry.aggregate({
      where: { type: 'RECEIVE' },
      _sum: { delta: true },
    });
    expect(Math.abs(sent._sum.delta ?? 0)).toBe(received._sum.delta ?? 0);
  });

  // ── the other admin-editable limits ───────────────────────────────────────

  it('honours an admin-raised maximum amount immediately', async () => {
    // 500 is above the 100 bootstrap maximum. If the send path read the constant,
    // this would be rejected.
    await setSetting('recognition.maxAmount', 500);
    const result = await send(500);
    expect(result.totalCharged).toBe(500);
  });

  it('honours an admin-lowered maximum amount immediately', async () => {
    await setSetting('recognition.maxAmount', 20);
    await expect(send(50)).rejects.toThrow(/not valid/i);
  });

  it('honours an admin-tightened message minimum', async () => {
    await setSetting('recognition.messageMinLength', 200);
    await expect(send(25)).rejects.toThrow(/not valid/i);
  });

  it('honours an admin-lowered daily send limit', async () => {
    await setSetting('recognition.maxPerDay', 1);
    await send(25);
    await expect(send(25)).rejects.toThrow();
  });
});
