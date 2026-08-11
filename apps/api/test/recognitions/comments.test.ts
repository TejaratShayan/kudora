import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { CommentsController } from '../../src/recognitions/comments.controller.js';
import { ModerationService } from '../../src/moderation/moderation.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { Principal } from '../../src/auth/principal.service.js';

/**
 * Replies on a recognition.
 *
 * The interesting cases are all about who may see what. A reply box on a private
 * recognition is a way to discover that the recognition exists, so the tests
 * that matter are the ones that try to reach one.
 */

const request = {
  ip: '10.0.0.9',
  socket: { remoteAddress: '10.0.0.9' },
  get: (header: string) => (header.toLowerCase() === 'user-agent' ? 'vitest' : undefined),
} as never;

function controller(): CommentsController {
  const prismaService = { db: prisma } as unknown as PrismaService;
  const settings = new SettingsService(prismaService);
  return new CommentsController(
    prismaService,
    new ModerationService(prismaService, settings),
    new AuditService(prismaService),
  );
}

const asPrincipal = (id: string, roles: string[] = ['EMPLOYEE']): Principal =>
  ({ user: { id, roles } }) as unknown as Principal;

async function makeRecognition(
  senderId: string,
  receiverId: string,
  visibility: 'PUBLIC' | 'PRIVATE' = 'PUBLIC',
): Promise<{ id: string }> {
  return prisma.recognition.create({
    data: {
      senderId,
      receiverId,
      amount: 20,
      message: 'Took the on-call handover at short notice and made it look easy.',
      visibility,
    },
    select: { id: true },
  });
}

describe('replies', () => {
  it('POSTING ONE MOVES THE COUNT IN THE SAME BREATH', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const other = await makeUser();
    const recognition = await makeRecognition(sender.id, receiver.id);

    await controller().create(recognition.id, { body: 'Seconded!' }, asPrincipal(other.id), request);

    const row = await prisma.recognition.findUniqueOrThrow({ where: { id: recognition.id } });
    // commentCount is a cache of a COUNT; maintained in a second statement it
    // drifts the first time something fails in between.
    expect(row.commentCount).toBe(1);
    expect((await controller().list(recognition.id, asPrincipal(other.id))).length).toBe(1);
  });

  it('ACCEPTS A REPLY TOO SHORT TO BE A RECOGNITION', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const recognition = await makeRecognition(sender.id, receiver.id);

    // Recognitions need ten characters because a recognition has to say
    // something. "Thank you!" is a complete reply.
    const created = await controller().create(
      recognition.id,
      { body: 'مرسی!' },
      asPrincipal(receiver.id),
      request,
    );
    expect(created.body).toBe('مرسی!');
  });

  it('CANNOT BE REACHED ON SOMEBODY ELSE’S PRIVATE RECOGNITION', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const stranger = await makeUser();
    const recognition = await makeRecognition(sender.id, receiver.id, 'PRIVATE');

    // Reading and writing fail identically: a reply box is otherwise a way to
    // confirm that a private recognition exists.
    await expect(controller().list(recognition.id, asPrincipal(stranger.id))).rejects.toThrow(
      /No such recognition/i,
    );
    await expect(
      controller().create(recognition.id, { body: 'Nosy' }, asPrincipal(stranger.id), request),
    ).rejects.toThrow(/No such recognition/i);
  });

  it('IS OPEN TO BOTH PEOPLE IN A PRIVATE RECOGNITION', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const recognition = await makeRecognition(sender.id, receiver.id, 'PRIVATE');

    await controller().create(recognition.id, { body: 'Any time.' }, asPrincipal(sender.id), request);
    expect((await controller().list(recognition.id, asPrincipal(receiver.id))).length).toBe(1);
  });

  describe('with a word list', () => {
    beforeEach(async () => {
      await prisma.setting.upsert({
        where: { key: 'moderation.forbiddenWords' },
        create: { key: 'moderation.forbiddenWords', value: ['bruh'] },
        update: { value: ['bruh'] },
      });
    });

    it('REFUSES A FORBIDDEN WORD, AND DOES NOT NAME IT', async () => {
      const sender = await makeUser();
      const receiver = await makeUser();
      const recognition = await makeRecognition(sender.id, receiver.id);

      // A blocklist that stops at the compose box and lets the reply field
      // through is not a blocklist.
      await expect(
        controller().create(recognition.id, { body: 'bruh what' }, asPrincipal(sender.id), request),
      ).rejects.toThrow(/does not allow/i);

      const error = await controller()
        .create(recognition.id, { body: 'bruh what' }, asPrincipal(sender.id), request)
        .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      // Naming the word turns a refusal into a way to enumerate the list.
      expect(error).not.toContain('bruh');
    });

    it('DOES NOT MATCH A FORBIDDEN WORD INSIDE A LONGER ONE', async () => {
      const sender = await makeUser();
      const receiver = await makeUser();
      const recognition = await makeRecognition(sender.id, receiver.id);

      const created = await controller().create(
        recognition.id,
        { body: 'That was a bruhaha of a release week' },
        asPrincipal(sender.id),
        request,
      );
      expect(created.id).toBeTruthy();
    });
  });

  describe('deleting', () => {
    it('THE AUTHOR CAN REMOVE THEIR OWN, AND THE COUNT FOLLOWS', async () => {
      const sender = await makeUser();
      const receiver = await makeUser();
      const recognition = await makeRecognition(sender.id, receiver.id);
      const comment = await controller().create(
        recognition.id,
        { body: 'Oops, wrong thread.' },
        asPrincipal(sender.id),
        request,
      );

      await controller().remove(recognition.id, comment.id, asPrincipal(sender.id), request);

      const row = await prisma.recognition.findUniqueOrThrow({ where: { id: recognition.id } });
      expect(row.commentCount).toBe(0);
      expect((await controller().list(recognition.id, asPrincipal(sender.id))).length).toBe(0);
      // Soft delete: the row is still there for anyone auditing the thread.
      expect(await prisma.comment.count({ where: { id: comment.id } })).toBe(1);
    });

    it('SOMEBODY ELSE CANNOT, AND IS NOT TOLD IT EXISTS', async () => {
      const sender = await makeUser();
      const receiver = await makeUser();
      const stranger = await makeUser();
      const recognition = await makeRecognition(sender.id, receiver.id);
      const comment = await controller().create(
        recognition.id,
        { body: 'Well deserved.' },
        asPrincipal(sender.id),
        request,
      );

      await expect(
        controller().remove(recognition.id, comment.id, asPrincipal(stranger.id), request),
      ).rejects.toThrow(/No such reply/i);
    });

    it('AN ADMIN CAN REMOVE ANYBODY’S', async () => {
      const sender = await makeUser();
      const receiver = await makeUser();
      const admin = await makeUser({ roles: ['HR_ADMIN'] });
      const recognition = await makeRecognition(sender.id, receiver.id);
      const comment = await controller().create(
        recognition.id,
        { body: 'Something that had to go.' },
        asPrincipal(sender.id),
        request,
      );

      await controller().remove(
        recognition.id,
        comment.id,
        asPrincipal(admin.id, ['HR_ADMIN']),
        request,
      );

      expect((await controller().list(recognition.id, asPrincipal(sender.id))).length).toBe(0);
    });
  });
});
