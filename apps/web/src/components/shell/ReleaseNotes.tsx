import { useTranslation } from 'react-i18next';
import { CURRENT_RELEASE, RELEASE_HIGHLIGHTS } from '@kudora/shared';

import { Button } from '@/components/primitives/Button';
import { Modal } from '@/components/primitives/Modal';
import { NavIcon } from '@/components/shell/NavIcon';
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
 * ── The shape of it ──────────────────────────────────────────────────────────
 *
 * Each item is an icon tile beside a heading and a sentence. The tile is not
 * decoration: three paragraphs of the same weight is a wall of text somebody
 * dismisses without reading, and a mark they recognise from the navigation says
 * WHERE the change is before they have read a word of WHAT it is.
 *
 * Padded, because the first version had none — the text sat flush against the
 * panel edge and the whole dialog read as an unstyled list.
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
      <ul className="flex flex-col">
        {RELEASE_HIGHLIGHTS.map((highlight, index) => (
          <li
            key={highlight.key}
            className={index === 0 ? 'px-5 py-4' : 'border-t border-line-soft px-5 py-4'}
          >
            <div className="flex items-start gap-3.5">
              {/*
                A tinted tile rather than a bare glyph. At 16px on paper-white an
                icon reads as a smudge; on its own ground it reads as a mark, and
                the eye finds the three of them before it starts reading.
              */}
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-control bg-accent-soft text-accent-strong"
              >
                <NavIcon name={highlight.icon} size={17} />
              </span>

              <div className="min-w-0">
                <p className="text-md font-semibold text-ink">
                  {t(`release.${CURRENT_RELEASE}.${highlight.key}.title`)}
                </p>
                <p className="mt-1 max-w-[52ch] text-sm leading-[1.6] text-muted-2">
                  {t(`release.${CURRENT_RELEASE}.${highlight.key}.body`)}
                </p>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
