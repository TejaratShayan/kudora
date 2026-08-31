import { describe, expect, it } from 'vitest';

import { RecognitionsController } from '../../src/recognitions/recognitions.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { Principal } from '../../src/auth/principal.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { RecognitionsService } from '../../src/recognitions/recognitions.service.js';

/**
 * The wall crashed on the first recognition that carried a label.
 *
 *   TypeError: Cannot read properties of undefined (reading 'fa')  — TagChip
 *
 * `RecognitionTag` is a join table, so `tags: { select: { tag: … } }` returns
 * `[{ tag: {…} }]`. The controller spread that straight into the response, so
 * every client got a list of WRAPPERS: `tag.label` was undefined and
 * `tag.label[locale]` threw.
 *
 * It had always been wrong and could not surface until now. The crash needs a
 * recognition that actually has a tag, and until somebody sent the first one in
 * production the array was empty and `.map` never ran.
 */

const asPrincipal = (id: string): Principal =>
  ({ user: { id, roles: ['EMPLOYEE'] } }) as unknown as Principal;

function controller(): RecognitionsController {
  // Argument order matters: the service comes first.
  return new RecognitionsController(
    {} as unknown as RecognitionsService,
    { db: prisma } as unknown as PrismaService,
  );
}

async function makeTaggedRecognition(): Promise<{ sender: string; receiver: string; id: string }> {
  const sender = await makeUser();
  const receiver = await makeUser();
  const tag = await prisma.tag.create({
    data: {
      slug: `feed-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
      label: { en: 'Ownership', fa: 'مالکیت' },
      icon: 'flag',
      color: '#F2A93B',
    },
  });

  const row = await prisma.recognition.create({
    data: {
      senderId: sender.id,
      receiverId: receiver.id,
      amount: 25,
      spendableAmount: 25,
      message: 'Something specific and true about what they actually did here.',
      visibility: 'PUBLIC',
      tags: { create: [{ tagId: tag.id }] },
    },
  });

  return { sender: sender.id, receiver: receiver.id, id: row.id };
}

describe('the feed sends tags, not join rows', () => {
  it('gives each tag its label directly, which is what the chip reads', async () => {
    const made = await makeTaggedRecognition();

    const page = await controller().feed(asPrincipal(made.sender));
    const item = page.items.find((i) => i.id === made.id);

    expect(item?.tags).toHaveLength(1);
    // The exact access TagChip performs. Before the fix `tags[0]` was
    // `{ tag: {…} }` and this was `undefined.fa`.
    expect(item?.tags[0]?.label).toMatchObject({ en: 'Ownership', fa: 'مالکیت' });
  });

  it('does not wrap them in a `tag` property', async () => {
    const made = await makeTaggedRecognition();

    const page = await controller().feed(asPrincipal(made.sender));
    const item = page.items.find((i) => i.id === made.id);

    expect(item?.tags[0]).not.toHaveProperty('tag');
    expect(item?.tags[0]).toHaveProperty('slug');
  });

  it('the single-recognition route agrees with the feed', async () => {
    const made = await makeTaggedRecognition();

    const one = await controller().one(made.id, asPrincipal(made.sender));

    // Two routes serving the same object in two shapes is the same bug waiting
    // for whichever screen reads the other one.
    expect(one.tags[0]?.label).toMatchObject({ fa: 'مالکیت' });
  });
});
