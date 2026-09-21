import { useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { autoDir, formatKudos, formatNumber, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/primitives/Button';
import { NavIcon } from '@/components/shell/NavIcon';
import { PageHeader } from '@/components/primitives/PageHeader';
import { TagChip } from '@/components/primitives/TagChip';
import { toast } from '@/components/primitives/Toast';
import {
  useCreateRecognition,
  useMe,
  useModeration,
  useRecentRecipients,
  useTags,
  useUserSearch,
} from '@/data/queries';
import { RECOGNITION_RULES, findForbidden } from '@kudora/shared';
import type { TagDto, UserSummary } from '@/data/types';

/** The amounts offered, before the admin's per-recognition maximum filters them. */
const AMOUNTS = [10, 25, 50, 100];

/**
 * Give kudos — four steps, top to bottom, on one screen.
 *
 * A screen rather than a modal, and that is the redesign's biggest structural
 * change to this flow. Writing the sentence is the actual work here: it is the
 * step people spend real time on, it is the part the product is FOR, and a modal
 * frames it as an interruption to whatever was underneath. Making it a route also
 * makes it linkable, which is what lets the celebrations screen say "say
 * something" and land somebody here with the person already chosen.
 *
 * All four steps are visible at once rather than revealed in sequence. A wizard
 * would hide the message field — the only field that takes thought — behind two
 * clicks of chips.
 */
export default function GivePage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const me = useMe();
  const tags = useTags();
  const recent = useRecentRecipients();
  const create = useCreateRecognition();
  const moderation = useModeration();

  const [query, setQuery] = useState('');
  /**
   * MANY recipients, not one.
   *
   * `CreateRecognitionInput.receiverIds` has always been an array and the API has
   * always charged per person — the screen was the only thing insisting on a
   * single name. Thanking three people who did one thing together as three
   * separate messages is how a team effort gets written up as three individual
   * ones.
   */
  const [to, setTo] = useState<UserSummary[]>([]);
  const [amount, setAmount] = useState<number | null>(null);
  const [picked, setPicked] = useState<TagDto[]>([]);
  const [message, setMessage] = useState('');
  /**
   * PUBLIC by default, and the default matters more than the control: the wall
   * is the product, and a recognition that hides by default builds a quiet
   * archive instead of a culture. Private exists for the real case — a
   * thank-you about something sensitive — and the copy says exactly who will
   * see it, because "private" without a definition means six different things
   * to six people.
   */
  const [isPrivate, setIsPrivate] = useState(false);

  const search = useUserSearch(query, query.trim().length >= 2);

  const maxAmount = me.data?.settings.maxAmount ?? 100;
  /*
   * The admin's setting, with the shared constant as the fallback for a bundle
   * that has not arrived yet. The SERVER enforces it either way — `tagIds` is
   * `.max(limits.maxTags)` in the send schema — so this is the form agreeing
   * with the rule rather than being the rule.
   */
  const maxTags = me.data?.settings.maxTags ?? RECOGNITION_RULES.maxTags;
  const offered = AMOUNTS.filter((value) => value <= maxAmount);

  /**
   * The roster: search results once someone is typing, recent recipients
   * otherwise. Preselection from `?to=` is resolved against the same list rather
   * than trusted from the URL, so a hand-edited query string cannot inject a
   * recipient the picker would never have offered.
   */
  const searching = query.trim().length >= 2;
  const roster = useMemo(
    () => (searching ? (search.data ?? []) : (recent.data ?? [])),
    [searching, search.data, recent.data],
  );
  /**
   * `?to=` is resolved against the SAME roster the picker offers rather than
   * trusted from the URL, so a hand-edited query string cannot inject somebody
   * the search would never have returned.
   */
  const preselect = params.get('to');
  const resolved = useMemo(
    () => (preselect ? roster.find((person) => person.id === preselect) : undefined),
    [preselect, roster],
  );
  const recipients = to.length > 0 ? to : resolved ? [resolved] : [];

  const searchRef = useRef<HTMLInputElement>(null);

  /**
   * Seeded from `recipients` rather than from `to`, for the same reason adding
   * is: somebody who arrived via `?to=` is a recipient without being in `to`
   * yet, and filtering the empty array would leave them selected.
   */
  function remove(id: string): void {
    setTo(recipients.filter((person) => person.id !== id));
  }

  const activeTags = (tags.data ?? []).filter((tag) => tag.isActive);
  const trimmed = message.trim();

  /**
   * The hint is a single sentence naming the ONE thing still missing, in the
   * order the steps appear. A list of everything wrong is a validation summary;
   * this is a conversation.
   */
  const perPerson = amount ?? offered[0] ?? 25;
  const total = perPerson * recipients.length;

  /**
   * Affordability is checked against the TOTAL, not the per-person amount. Five
   * people at 100ᵏ is 500ᵏ, and the server charges it that way; letting the
   * button look enabled and fail on send would be the screen lying about a
   * balance it can see.
   */
  const allowance = me.data?.wallet?.givingBalance ?? 0;
  const affordable = total <= allowance;

  /**
   * Checked as you type, not on submit.
   *
   * The message is the part somebody spent real thought on; telling them it is
   * unsendable AFTER they press send means re-reading their own paragraph
   * hunting for the problem. Naming the words as they appear costs nothing and
   * is the difference between a guard and an obstacle.
   */
  const hits = findForbidden(trimmed, moderation.data?.forbiddenWords ?? []);

  const hint = recipients.length === 0
    ? t('give.hintNoOne')
    : activeTags.length === 0
      // "Pick a label" is an impossible instruction when none exist. The hint
      // names the ONE thing still missing, and with no labels in the database
      // that thing is not something this person can do.
      ? t('give.hintNoTagsExist')
      : picked.length === 0
        ? t('give.hintNoTag')
        : trimmed.length === 0
          ? t('give.hintNoMessage')
          : !affordable
            ? t('give.hintNotEnough', { total: formatKudos(total, locale) })
            : hits.length > 0
              ? t('give.hintForbidden', { words: hits.join('، ') })
              : t('give.hintReady');

  const ready =
    recipients.length > 0 &&
    picked.length > 0 &&
    trimmed.length > 0 &&
    affordable &&
    hits.length === 0;

  async function send(): Promise<void> {
    if (recipients.length === 0 || !ready) return;
    await create.mutateAsync({
      receiverIds: recipients.map((person) => person.id),
      amount: perPerson,
      message: trimmed,
      tagIds: picked.map((tag) => tag.id),
      visibility: isPrivate ? 'PRIVATE' : 'PUBLIC',
    });
    setTo([]);
    setAmount(null);
    setPicked([]);
    setMessage('');
    setIsPrivate(false);
    toast(t('give.sent'), { tone: 'accent' });
    await navigate('/app');
  }

  return (
    <div className="page-shell screen-enter max-w-[660px]">
      <PageHeader title={t('give.title')} subtitle={t('give.subtitle')} />

      {/*
        WHAT IS LEFT, at the top, before anything is chosen.
        
        The number was already computed here — `allowance` decides whether the
        send is affordable — and was only ever surfaced as a refusal at the
        bottom of the form. Somebody deciding how much to give needs it BEFORE
        they choose, not as an error after; the sidebar card is not visible on
        mobile at all, and on desktop it is a glance away rather than in the
        place the decision is made.

        The "after this" figure appears only once there is something to subtract,
        and goes warn-coloured when the total does not fit — the same fact the
        hint states in words, in the currency people are counting in.
      */}
      {me.data?.wallet != null && (
        <div className="mt-5 flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-panel border border-line bg-surface px-4 py-3">
          <span className="text-sm text-muted-2">{t('give.remaining')}</span>
          <bdi className={cn('text-lg font-semibold text-ink', numericFontClass(locale))}>
            {formatKudos(allowance, locale)}
          </bdi>

          {total > 0 && recipients.length > 0 && (
            <>
              <span className="text-sm text-muted-2">{t('give.afterThis')}</span>
              <bdi
                className={cn(
                  'text-lg font-semibold',
                  numericFontClass(locale),
                  affordable ? 'text-accent-strong' : 'text-warn',
                )}
              >
                {formatKudos(Math.max(0, allowance - total), locale)}
              </bdi>
            </>
          )}
        </div>
      )}

      <div className="mt-7 flex flex-col gap-6.5">
        <Step index={1} label={t('give.step1')}>
          {/*
            THE CHOSEN PEOPLE LIVE IN THE BOX, not only in the list below it.
            
            The input used to hold the search text and nothing else, so after
            picking somebody the field still read "ka" and the only evidence of
            the choice was a tinted chip further down. The box is where the
            answer to "who" belongs.
            
            Chips rather than the name as text, because this form takes SEVERAL
            recipients — writing one name into the value would make the second
            one impossible to express. Backspace on an empty box removes the last
            one, which is what every other token field does and what fingers
            already expect.
          */}
          <div
            className="field mb-3 flex w-full flex-wrap items-center gap-1.5 px-2 py-1.5"
            onClick={() => searchRef.current?.focus()}
          >
            {recipients.map((person) => (
              <span
                key={person.id}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-pill border border-accent-line',
                  'bg-accent-soft py-0.5 pe-1 ps-1 text-base font-medium text-accent-strong',
                )}
              >
                <Avatar user={person} size={22} decorative />
                <Bidi>{person.displayName}</Bidi>
                <button
                  type="button"
                  aria-label={t('give.removeRecipient', { name: person.displayName })}
                  onClick={(event) => {
                    event.stopPropagation();
                    remove(person.id);
                  }}
                  className="pressable grid size-5 place-items-center rounded-full text-accent-strong hover:bg-accent/20"
                >
                  {/* The drawn glyph, not `×` — it matches the stroke beside it,
                      and icons.test.ts fails the build for the typed one. */}
                  <NavIcon name="close" size={13} />
                </button>
              </span>
            ))}

            <input
              ref={searchRef}
              value={query}
              dir={autoDir(query)}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Backspace' || query !== '') return;
                const last = recipients.at(-1);
                if (last !== undefined) remove(last.id);
              }}
              placeholder={recipients.length === 0 ? t('give.searchPlaceholder') : ''}
              aria-label={t('give.step1')}
              className="min-w-[8rem] flex-1 border-0 bg-transparent px-1.5 py-1 text-lg outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {roster.map((person) => {
              const selected = recipients.some((r) => r.id === person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setTo((current) => {
                      const already = current.some((r) => r.id === person.id);
                      if (already) return current.filter((r) => r.id !== person.id);
                      // Seed from `recipients` rather than `current`, so the first
                      // click after arriving from `?to=` keeps the preselected
                      // person instead of silently dropping them.
                      return [...recipients, person];
                    });
                    // The search text has done its job. Leaving "ka" in the box
                    // beside a chip that says "Mohammadreza Karami" is the field
                    // showing the question and the answer at the same time.
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                  className={cn(
                    'pressable inline-flex items-center gap-2 rounded-pill border py-1 pe-3.5 ps-1',
                    'text-base font-medium',
                    selected
                      ? 'border-accent-line bg-accent-soft text-accent-strong'
                      : 'border-line-input bg-surface text-ink hover:border-accent',
                  )}
                >
                  <Avatar user={person} size={22} decorative />
                  <span className="truncate"><Bidi>{person.displayName}</Bidi></span>
                </button>
              );
            })}
            {roster.length === 0 && (
              <p className="text-md text-muted-3">{t('give.noPeople')}</p>
            )}
          </div>
        </Step>

        <Step index={2} label={t('give.step2')}>
          <div className="flex flex-wrap items-center gap-2">
            {offered.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={amount === value}
                onClick={() => setAmount(value)}
                className={cn(
                  'pressable rounded-bar border px-4 py-2 text-md font-semibold',
                  numericFontClass(locale),
                  amount === value
                    ? 'border-accent-line bg-accent-soft text-accent-strong'
                    : 'border-line-input bg-surface text-ink hover:border-accent',
                )}
              >
                <bdi>{formatKudos(value, locale)}</bdi>
              </button>
            ))}
            {/*
              The caption reflects the admin setting live. Changing "max per
              recognition" in the settings screen removes chips from this row on
              the next load — the dependency is real, not decorative.
            */}
            <span className="text-sm text-muted-2">
              {t('give.maxPer', { amount: formatKudos(maxAmount, locale) })}
            </span>
            {/*
              The total appears only once it differs from the per-person figure —
              i.e. once more than one person is selected. Showing "1 × 25ᵏ = 25ᵏ"
              would be arithmetic nobody asked for.
            */}
            {recipients.length > 1 && (
              <span className={cn('text-sm font-semibold text-ink', numericFontClass(locale))}>
                {t('give.total', {
                  people: formatNumber(recipients.length, locale),
                  total: formatKudos(total, locale),
                })}
              </span>
            )}
          </div>
        </Step>

        <Step index={3} label={t('give.step3')}>
          {/*
            AN EMPTY LABEL LIST IS A DEAD END, NOT A BLANK SECTION.

            `tagIds` requires at least one — "Pick at least one label" in the
            send schema — so with no active labels in the database nobody can
            send a recognition at all. This step rendered a heading with nothing
            under it, and the send hint said to write a message, so the screen
            asked for something it had not offered and blamed the wrong step.

            Labels are created on the admin Labels screen and are not seeded in
            production, so on a fresh deployment this is the state EVERY user
            lands in. It has to say so.
          */}
          {activeTags.length === 0 && (
            <p className="max-w-[58ch] text-sm text-warn">{t('give.noTags')}</p>
          )}

          {/*
            Said only at the cap. A limit announced before it is reached is a
            rule to remember; announced when it bites, it explains why the row
            just stopped responding.
          */}
          {picked.length >= maxTags && (
            <p className="mb-2 text-sm text-muted-2">
              {t('give.tagCap', { count: maxTags })}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {activeTags.map((tag) => (
              <TagChip
                key={tag.id}
                tag={tag}
                showMultiplier
                selected={picked.some((p) => p.id === tag.id)}
                /*
                 * At the cap, the unchosen chips go out of reach rather than
                 * failing on send. `maxTags` is an admin setting, so the limit
                 * is whatever the Settings screen says today — reading it from
                 * the bundle is what keeps this honest when somebody changes it
                 * from three to four.
                 *
                 * Disabled, not hidden: the row keeps its shape, nothing
                 * reflows under the pointer, and somebody at the cap can see
                 * what they would have to give up to take a different label.
                 */
                disabled={
                  picked.length >= maxTags && !picked.some((p) => p.id === tag.id)
                }
                onToggle={(chosen) =>
                  setPicked((current) =>
                    current.some((p) => p.id === chosen.id)
                      ? current.filter((p) => p.id !== chosen.id)
                      : [...current, chosen],
                  )
                }
              />
            ))}
          </div>
        </Step>

        <Step
          index={4}
          label={t('give.step4')}
          flag={
            /*
              Plain text, not a flag. The AFFECTS MONEY pill in the settings
              screen is a warning about a consequence; "Required" is a field
              rule, and giving the two the same treatment teaches people to read
              past the one that matters.
            */
            <span className="text-xs font-semibold text-warn">{t('give.required')}</span>
          }
        >
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            // Follows what is being typed, and the PAGE while empty. Plain
            // `dir="auto"` reads the value and a placeholder is not a value, so
            // an empty box fell back to LTR and rendered the Persian prompt
            // left-aligned inside a Persian form.
            dir={autoDir(message)}
            placeholder={t('give.messagePlaceholder')}
            aria-label={t('give.step4')}
            // 16px, and not for looks: anything smaller makes iOS zoom the
            // viewport on focus, and this is the field people type most into.
            className={cn(
              'field w-full resize-y px-4 py-3.5 text-lg leading-[1.55]',
              hits.length > 0 && 'border-danger',
            )}
          />
          {hits.length > 0 && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {t('give.forbiddenWarning', { words: hits.join('، ') })}
            </p>
          )}
        </Step>
      </div>

      <div className="mt-5 flex items-start gap-2.5">
        <input
          id="give-private"
          type="checkbox"
          checked={isPrivate}
          onChange={(e) => setIsPrivate(e.target.checked)}
          className="mt-1 size-4 accent-[var(--color-accent-strong)]"
        />
        <label htmlFor="give-private" className="min-w-0">
          <span className="block text-md font-semibold text-ink">{t('give.private')}</span>
          <span className="block max-w-[52ch] text-sm text-muted-2">{t('give.privateHint')}</span>
        </label>
      </div>

      <footer className="mt-7 flex flex-wrap items-center gap-4 border-t border-line-2 pt-5">
        <Button
          variant="primary"
          size="lg"
          disabled={!ready}
          busy={create.isPending}
          onClick={() => void send()}
        >
          {t('give.send')}
        </Button>
        <p aria-live="polite" className="text-base text-muted-2">
          {hint}
        </p>
      </footer>
    </div>
  );
}

function Step({
  index,
  label,
  flag,
  children,
}: {
  index: number;
  label: string;
  flag?: React.ReactNode;
  children: React.ReactNode;
}) {
  const locale = useLocale();

  return (
    <section>
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h2 className="label-section">
          <span className={numericFontClass(locale)}>{index}</span>
          <span aria-hidden="true"> · </span>
          {label}
        </h2>
        {flag}
      </div>
      {children}
    </section>
  );
}
