import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { ModerationService } from '../../src/moderation/moderation.service.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { RecognitionsService } from '../../src/recognitions/recognitions.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { TEST_DATABASE_URL, makePeriod, makeSeason, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * An idempotency key has to commit WITH the coins it describes.
 *
 * It used to be written afterwards, in a transaction of its own, with a comment
 * arguing that a crash in the window between the two cost a replay rather than a
 * double charge. It is the other way round: the coins had already committed, so a
 * retry arriving before the key was written found nothing and sent them again. The
 * ledger was named as the backstop, but `@@unique([userId, type, refType, refId])`
 * keys on the id of the Recognition the retry is about to CREATE — a new one every
 * time, which can never collide.
 *
 * The window is small in wall-clock terms and wide open in practice: a double-tap on
 * a slow connection, a client that retries a timed-out POST, a pod killed mid-request.
 * The concurrent test below is that case exactly.
 */

const MESSAGE = 'Rewrote the import so the nightly run stopped waking people at 03:00.';

/**
 * A SECOND client, on its own connection.
 *
 * One PrismaClient serialises its interactive transactions, so two `send` calls
 * made through it queue up and the second one simply replays the first — which is
 * the right answer, and not the one under test. The retry this is about arrives on
 * a different connection, from a different request, while the first is still open.
 */
const otherClient = new PrismaClient({
  adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }),
});

afterAll(async () => {
  await otherClient.$disconnect();
});

function serviceOver(client: PrismaClient): RecognitionsService {
  const db = { db: client } as unknown as PrismaService;
  const settings = new SettingsService(db);
  return new RecognitionsService(db, settings, new ModerationService(db, settings), { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService);
}

describe('sending the same recognition twice', () => {
  let service: RecognitionsService;
  let sender: { id: string };
  let receiver: { id: string };
  let periodId: string;
  let tagId: string;

  beforeEach(async () => {
    service = serviceOver(prisma);

    sender = await makeUser();
    receiver = await makeUser();
    await makeSeason();
    periodId = (await makePeriod({ status: 'OPEN' })).id;

    await prisma.wallet.create({ data: { userId: sender.id, periodId, givingBalance: 1_000 } });

    const tag = await prisma.tag.create({
      data: {
        slug: `idem-${process.pid}-${Date.now()}`,
        label: { en: 'Craft', fa: 'مهارت' },
        icon: 'flag',
        color: '#F2A93B',
      },
      select: { id: true },
    });
    tagId = tag.id;
  });

  const body = () => ({
    receiverIds: [receiver.id],
    amount: 50,
    message: MESSAGE,
    tagIds: [tagId],
  });

  const givingBalance = async (): Promise<number> =>
    (
      await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: sender.id, periodId } },
      })
    ).givingBalance;

  it('CHARGES ONCE when two requests carrying the same key arrive together', async () => {
    // The real shape of the bug: a retry in flight before the first answer came
    // back. Both pass the replay check — neither has committed — and the second
    // queues on the sender's wallet lock until the first commits. It then collides
    // on `@@unique([userId, key])` and rolls back, which is the right failure: it is
    // refusing to spend the same allowance twice. Written afterwards, as it used to
    // be, there was nothing to collide with and both sends stood.
    const settled = await Promise.allSettled([
      service.send(sender.id, body(), 'retry-me'),
      serviceOver(otherClient).send(sender.id, body(), 'retry-me'),
    ]);

    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.recognition.count()).toBe(1);
    expect(await givingBalance()).toBe(950);
  });

  it('replays the first answer rather than sending again', async () => {
    const first = await service.send(sender.id, body(), 'same-key');
    const second = await service.send(sender.id, body(), 'same-key');

    expect(second.recognitionIds).toEqual(first.recognitionIds);
    expect(await prisma.recognition.count()).toBe(1);
    expect(await givingBalance()).toBe(950);
  });

  it('leaves NO key behind when the send was refused, so a corrected retry works', async () => {
    await expect(
      service.send(sender.id, { ...body(), amount: 5_000 }, 'too-much'),
    ).rejects.toThrow();

    expect(
      await prisma.idempotencyKey.count({ where: { userId: sender.id, key: 'too-much' } }),
    ).toBe(0);

    // The same key is now free, which is the point: nothing was spent under it.
    const retry = await service.send(sender.id, body(), 'too-much');
    expect(retry.totalCharged).toBe(50);
  });
});
