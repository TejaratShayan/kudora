import { useTranslation } from 'react-i18next';
import { CURRENT_RELEASE, RELEASE_HIGHLIGHTS } from '@kudora/shared';

import { Button } from '@/components/primitives/Button';
import { Modal } from '@/components/primitives/Modal';
import { useMarkReleaseNotesSeen, useMe } from '@/data/queries';

/**
 * What changed, once.
 *
 * ── Why the server decides whether this opens ────────────────────────────────
 *
 * `showReleaseNotes` is a boolean on the bundle, not a comparison done here. The
 * API knows the release it is serving and the release this person was last
 * shown; the client would have to be told both and then get the comparison
 * right, in two places, forever.
 *
 * ── Why "once" is stored on the user ─────────────────────────────────────────
 *
 * localStorage is per browser. It would re-open this on somebody's phone, again
 * after they cleared site data, and again for the next person at the shared café
 * machine — while somebody who read it on a laptop would never be told on their
 * phone that they already had. Once means once per person.
 *
 * ── What it does not do ──────────────────────────────────────────────────────
 *
 * It does not open for a brand-new account: provisioning stamps the current
 * release, because "what's new" is only meaningful to somebody who saw what came
 * before. It does not open on every version bump either — the release id is
 * hand-written, so a typo fix cannot put a dialog in front of eighty people.
 */
export function ReleaseNotes() {
  const { t } = useTranslation();
  const me = useMe();
  const seen = useMarkReleaseNotesSeen();

  const open = me.data?.showReleaseNotes === true;

  return (
    <Modal
      open={open}
      onClose={() => seen.mutate()}
      title={t('release.title')}
      description={t(`release.${CURRENT_RELEASE}.summary`)}
      showDescription
      size="md"
      footer={
        <Button variant="primary" onClick={() => seen.mutate()}>
          {t('release.gotIt')}
        </Button>
      }
    >
      <ul className="flex flex-col gap-3.5">
        {RELEASE_HIGHLIGHTS.map((key) => (
          <li key={key}>
            <p className="text-md font-semibold text-ink">
              {t(`release.${CURRENT_RELEASE}.${key}.title`)}
            </p>
            <p className="mt-0.5 max-w-[58ch] text-sm text-muted-2">
              {t(`release.${CURRENT_RELEASE}.${key}.body`)}
            </p>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
