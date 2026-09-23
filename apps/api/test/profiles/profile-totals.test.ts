import { describe, expect, it } from 'vitest';

import { ProfilesService } from '../../src/profiles/profiles.service.js';
import { createRecognition, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * What a profile means by "earned".
 *
 * It is the figure a reader will compare against the balances card, so it has to be
 * the money that arrived — the face value, plus the multiplier's top-up, MINUS what
 * the pair cap forfeited. The forfeit is not a rounding detail: `PAIR_CAP_FORFEIT`
 * takes it straight back out of the earned wallet, so a profile that counts it is
 * showing coins the person does not have.
 *
 * The counts are a different measure and stay whole: the recognition happened, the
 * cap only decided what it could buy.
 */

const config = { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService;
const service = (): ProfilesService =>
  new ProfilesService({ db: prisma } as unknown as PrismaService, config);

describe('the earned figure on a profile', () => {
  it('EXCLUDES WHAT THE PAIR CAP TOOK BACK', async () => {
    const subject = await makeUser();
    const sender = await makeUser();

    await createRecognition({
      data: {
        senderId: sender.id,
        receiverId: subject.id,
        amount: 100,
        bonusAmount: 25,
        forfeitedAmount: 40,
        spendableAmount: 85,
        message: 'Took the on-call handover apart and wrote down what nobody had written down.',
      },
    });

    const profile = await service().profileOf(subject.id, {
      userId: sender.id,
      isAdmin: false,
    });

    expect(profile.earned).toBe(85);
    // Still one recognition. The cap decided what it bought, not whether it happened.
    expect(profile.milestones.recognitionsReceived).toBe(1);
  });

  it('counts the multiplier when nothing was forfeited', async () => {
    const subject = await makeUser();
    const sender = await makeUser();

    await createRecognition({
      data: {
        senderId: sender.id,
        receiverId: subject.id,
        amount: 100,
        bonusAmount: 25,
        spendableAmount: 125,
        message: 'Took the on-call handover apart and wrote down what nobody had written down.',
      },
    });

    expect(
      (await service().profileOf(subject.id, { userId: sender.id, isAdmin: false })).earned,
    ).toBe(125);
  });
});
