import { Prisma } from '../generated/prisma/client.js';

/**
 * The ONE definition of who may see a recognition.
 *
 * Feature 4 requires that a PRIVATE recognition never leaks into the public feed,
 * search, leaderboards, or a third party's profile timeline — while still posting to
 * the ledger, still notifying the receiver, still counting toward the receiver's
 * balance, and still counting toward achievement criteria.
 *
 * That split is easy to get wrong in a dozen places, so every read path that returns
 * recognition ROWS composes this filter instead of writing its own `where`. Aggregate
 * paths that count coins (balances, reconciliation, badge progress) deliberately do
 * NOT use it: a private recognition is real money and must be counted.
 *
 * Enforced by tests in test/recognitions/privacy.test.ts, not by convention.
 */

export interface Viewer {
  userId: string;
  isAdmin: boolean;
}

/**
 * Rows a viewer is allowed to SEE.
 *
 * PUBLIC and not deleted, or private-but-mine (sender or receiver), or the viewer is
 * an admin — admins need private recognitions for moderation, which is the one
 * exception the brief grants.
 */
export function visibleToViewer(viewer: Viewer): Prisma.RecognitionWhereInput {
  if (viewer.isAdmin) return { deletedAt: null };

  return {
    deletedAt: null,
    OR: [
      { visibility: 'PUBLIC' },
      { senderId: viewer.userId },
      { receiverId: viewer.userId },
    ],
  };
}

/**
 * Rows that belong in a PUBLIC aggregate — the company wall, the explorer, search,
 * anything shown about other people.
 *
 * Deliberately stricter than `visibleToViewer`: your own private recognition is
 * visible to you on your own profile, but it must never appear in a company-wide
 * feed even for you, or its presence leaks the fact of it to anyone looking over
 * your shoulder at a shared screen — and, more practically, the same query is reused
 * to build TV mode.
 */
export function publicOnly(): Prisma.RecognitionWhereInput {
  return { deletedAt: null, visibility: 'PUBLIC' };
}

/**
 * Rows for a profile timeline that `viewer` is looking at.
 *
 * Viewing your own profile shows your private recognitions; viewing someone else's
 * shows only what you were already entitled to see — public ones, plus any private
 * one you are personally party to.
 */
export function timelineFor(subjectId: string, viewer: Viewer): Prisma.RecognitionWhereInput {
  const involvesSubject: Prisma.RecognitionWhereInput = {
    OR: [{ senderId: subjectId }, { receiverId: subjectId }],
  };

  if (viewer.isAdmin || viewer.userId === subjectId) {
    return { AND: [{ deletedAt: null }, involvesSubject] };
  }

  return {
    AND: [involvesSubject, visibleToViewer(viewer)],
  };
}
