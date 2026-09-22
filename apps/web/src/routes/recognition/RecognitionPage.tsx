import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';

import { LoadFailed } from '@/app/ErrorBoundary';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { NotesDirection } from '@/components/feed/directions';
import { PageHeader } from '@/components/primitives/PageHeader';
import { useRecognition, useToggleReaction } from '@/data/queries';

/**
 * One recognition, on its own page.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 *
 * A notification saying "Sara thanked you" linked to `/app` — the whole wall —
 * and left somebody to find the card that had just been described to them.
 * Among fifty others, some of them from the same person. The notification
 * payload has carried `recognitionId` since the day it was written and nothing
 * used it.
 *
 * ── Why it reuses the feed card rather than drawing its own ──────────────────
 *
 * The card somebody was told about should be the card they arrive at, down to
 * the tags, the amount and the cheer button. A second rendering of the same
 * object is a second place for the two to disagree — which is how the wall came
 * to show a slug where the profile showed a label.
 *
 * It renders through NotesDirection with a single item, so a private one is
 * still grey and uncheerable here, and a batch member still names only the
 * people this viewer is allowed to see.
 */
export default function RecognitionPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams<{ id: string }>();
  const recognition = useRecognition(id);
  const cheer = useToggleReaction();

  if (recognition.isPending) {
    return (
      <div className="page-shell max-w-2xl">
        <FeedSkeleton count={1} />
      </div>
    );
  }

  /*
   * A 404 here is the ordinary case, not an error: a recognition can be deleted,
   * and a private one belongs to two people who are not whoever followed this
   * link. `LoadFailed` says so without claiming something broke.
   */
  if (recognition.isError || recognition.data === undefined) {
    return (
      <div className="page-shell max-w-2xl">
        <LoadFailed onRetry={() => void recognition.refetch()} />
      </div>
    );
  }

  return (
    <div className="page-shell screen-enter max-w-2xl">
      <PageHeader title={t('recognition.title')} subtitle={t('recognition.subtitle')} />

      <div className="mt-5">
        <NotesDirection
          items={[recognition.data]}
          profileBase="/app"
          onCheer={(item) => cheer.mutate({ recognitionId: item.id, emoji: '👏' })}
        />
      </div>
    </div>
  );
}
