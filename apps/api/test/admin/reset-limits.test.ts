import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { ModerationService } from '../../src/moderation/moderation.service.js';
import { RecognitionsService } from '../../src/recognitions/recognitions.service.js';
import { SETTING_KEYS, SettingsService } from '../../src/settings/settings.service.js';
import { SettingsAdminService } from '../../src/admin/settings-admin.service.js';
import { makeSeason, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * The admin release valve for the send limits.
 *
 * There is no counter to zero. Both limits are "how many has this person sent
 * since a point in time", so the only honest reset is to move that point — which
 * is what the button writes. Every test here therefore drives a REAL send either
 * side of it: what matters is whether somebody who was refused can now send, not
 * what is in the settings table.
 *
 * The recognitions themselves are never touched. They are the record of something
 * that happened, and an admin unblocking a colleague is not a reason to edit it.
 */

const TZ = 'Asia/Tehran';
const MESSAGE = 'Sat with the new starter for an afternoon and got them shipping by Thursday.';
const fingerprint = { ip: '10.0.0.9', userAgent: 'vitest' };

describe('clearing the send limits', () => {
  let admin: SettingsAdminService;
  let recognitions: RecognitionsService;
  let actor: { id: string };
  let sender: { id: string };
  let receiver: { id: string };
  let periodId: string;
  let tagId: string;

  beforeEach(async () => {
    const db = { db: prisma } as unknown as PrismaService;
    const settings = new SettingsService(db);
    const audit = new AuditService(db);
    const config = { company: { timezone: TZ } } as unknown as AppConfigService;

    admin = new SettingsAdminService(db, settings, audit);
    /*
     * ONE SettingsService across both, which is what Nest provides: a singleton
     * per process. That matters here — the settings cache is process-local with a
     * five-second TTL, and `set` invalidates the instance it was called on. Within
     * a process the reset is visible to the very next send, which is what these
     * assert. A second replica picks it up within the TTL, which is the trade the
     * cache already documents and not something this button changes.
     */
    recognitions = new RecognitionsService(
      db,
      settings,
      new ModerationService(db, settings),
      config,
    );

    actor = await makeUser({ roles: ['SUPER_ADMIN'] });
    sender = await makeUser();
    receiver = await makeUser();
    await makeSeason();

    const period = await prisma.allowancePeriod.create({
      data: {
        year: 1405,
        month: 7,
        defaultAmount: 500,
        opensAt: new Date(Date.now() - 5 * 24 * 3600_000),
        closesAt: new Date(Date.now() + 26 * 24 * 3600_000),
        status: 'OPEN',
      },
      select: { id: true },
    });
    periodId = period.id;

    await prisma.wallet.create({
      data: { userId: sender.id, periodId, givingBalance: 1_000 },
    });

    const tag = await prisma.tag.create({
      data: {
        slug: `reset-${process.pid}-${Date.now()}`,
        label: { en: 'Craft', fa: 'مهارت' },
        icon: 'flag',
        color: '#F2A93B',
      },
      select: { id: true },
    });
    tagId = tag.id;

    await prisma.setting.create({
      data: { key: 'recognition.maxPerRecipientPerMonth', value: 1 as never },
    });
  });

  const send = () =>
    recognitions.send(sender.id, {
      receiverIds: [receiver.id],
      amount: 10,
      message: MESSAGE,
      tagIds: [tagId],
    });

  it('LETS A REFUSED SEND THROUGH, without changing the limit itself', async () => {
    await send();
    await expect(send()).rejects.toThrow(/already thanked that person/i);

    await admin.resetRecognitionLimits(actor.id, fingerprint);

    const after = await send();
    expect(after.totalCharged).toBe(10);

    // The rule is untouched: the next one is refused again.
    await expect(send()).rejects.toThrow(/already thanked that person/i);
  });

  it('alters no recognition — the record of what happened stands', async () => {
    const first = await send();
    await admin.resetRecognitionLimits(actor.id, fingerprint);

    const kept = await prisma.recognition.findUniqueOrThrow({
      where: { id: first.recognitionIds[0]! },
    });
    expect(kept.deletedAt).toBeNull();
    expect(kept.amount).toBe(10);
    expect(await prisma.recognition.count()).toBe(1);
  });

  it('clears the daily limit as well', async () => {
    await prisma.setting.create({ data: { key: 'recognition.maxPerDay', value: 1 as never } });
    await send();

    const other = await makeUser();
    await expect(
      recognitions.send(sender.id, {
        receiverIds: [other.id],
        amount: 10,
        message: MESSAGE,
        tagIds: [tagId],
      }),
    ).rejects.toThrow(/at most 1 recognitions a day/i);

    await admin.resetRecognitionLimits(actor.id, fingerprint);

    const after = await recognitions.send(sender.id, {
      receiverIds: [other.id],
      amount: 10,
      message: MESSAGE,
      tagIds: [tagId],
    });
    expect(after.totalCharged).toBe(10);
  });

  it('NEVER WINDS THE WINDOW BACK — a stale reset does not re-admit last month', async () => {
    // A reset from before this period opened. Taking it at face value would count
    // from a month that has closed, which is the opposite of clearing anything.
    const stale = new Date(Date.now() - 40 * 24 * 3600_000).toISOString();
    await prisma.setting.create({
      data: { key: SETTING_KEYS.recognitionLimitsResetAt, value: stale as never },
    });

    await send();
    await expect(send()).rejects.toThrow(/already thanked that person/i);
  });

  it('records who did it and when', async () => {
    const { resetAt } = await admin.resetRecognitionLimits(actor.id, fingerprint);

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'admin.recognition.limits_reset' },
    });
    expect(entry.actorId).toBe(actor.id);
    expect((entry.after as { resetAt: string }).resetAt).toBe(resetAt.toISOString());
    // Nothing before it, because it had never been cleared by hand.
    expect((entry.before as { resetAt: string | null }).resetAt).toBeNull();
  });

  it('is served back to the settings screen, so it can say when', async () => {
    expect((await admin.listSettings()).limitsResetAt).toBeNull();

    const { resetAt } = await admin.resetRecognitionLimits(actor.id, fingerprint);
    expect((await admin.listSettings()).limitsResetAt?.toISOString()).toBe(resetAt.toISOString());
  });
});
