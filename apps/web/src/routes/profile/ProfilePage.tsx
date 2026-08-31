import { useState } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Bidi, BidiBlock } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatDate, formatKudos, formatNumber, formatRelativeTime, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { AvatarUpload } from './AvatarUpload';
import { Button } from '@/components/primitives/Button';
import { toast } from '@/components/primitives/Toast';
import { SectionHeading } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import {
  useMe,
  useModeration,
  usePersonDates,
  useProfile,
  useSendEmoji,
  useTags,
  useUpdatePersonDates,
} from '@/data/queries';
import { DateField } from '@/components/primitives/DateField';
import { Toggle } from '@/components/primitives/form';
import { useSessionStore } from '@/stores/session';
import { THROW_PALETTE } from '@kudora/shared';
import type { ProfileBundle, RecognitionDto } from '@/data/types';

/**
 * A profile: what someone is recognised FOR, rather than how much they have.
 *
 * The stats row leads with counts and the tag mix leads with proportions,
 * because "mentoring, 34%" is a description of a colleague and "1,240ᵏ" is a
 * description of a balance. The balance is on this page, but it is not the
 * headline and it never has been.
 */
export default function ProfilePage() {
  const { userId } = useParams();
  const session = useSessionStore((s) => s.session);

  const targetId = userId ?? session?.user.id ?? '';
  const profile = useProfile(targetId);

  /**
   * Whether this is YOUR profile, which decides two things: the picture becomes
   * editable, and the Servatjoo emoji button is hidden — throwing confetti at
   * yourself is not a feature.
   */
  const isMe = session !== null && targetId === session.user.id;

  if (profile.isPending || !profile.data) {
    return (
      <div className="page-shell max-w-[760px]">
        <FeedSkeleton count={3} />
      </div>
    );
  }

  const data = profile.data;

  return (
    <div className="page-shell screen-enter max-w-[760px]">
      <HeaderCard profile={data} isMe={isMe} />
      {!isMe && <EmojiThrower userId={data.user.id} name={data.user.displayName} />}
      <Details profile={data} className="mt-6" />
      <DatesEditor userId={targetId} isMe={isMe} className="mt-6" />
      <TagMix mix={data.tagMix} className="mt-8" />
      {data.badges.length > 0 && <Badges profile={data} className="mt-8" />}
      <CapNotice profile={data} className="mt-8" />
      <History profile={data} className="mt-8" />
    </div>
  );
}

function HeaderCard({ profile, isMe }: { profile: ProfileBundle; isMe: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const stats = [
    { key: 'received', value: formatKudos(profile.earned, locale) },
    { key: 'given', value: formatKudos(profile.given, locale) },
    { key: 'colleagues', value: formatNumber(profile.milestones.distinctColleagues, locale) },
    { key: 'years', value: formatNumber(profile.milestones.yearsOfService, locale) },
  ];

  return (
    <section className="overflow-hidden rounded-sheet border border-line bg-surface shadow-card">
      {/* A cover strip rather than a photograph: there is no cover image in this
          product and a grey rectangle would read as one that failed to load. */}
      <div
        className="h-19"
        style={{
          background:
            'linear-gradient(120deg, var(--color-accent-soft), var(--color-surface-alt))',
        }}
        aria-hidden="true"
      />

      <div className="-mt-8 px-6 pb-6">
        {/*
          Your own picture is editable in place; somebody else's is just a
          picture. The upload control was written months ago and mounted
          nowhere, so until now the product had an avatar feature that no user
          could reach.
        */}
        {isMe ? (
          <AvatarUpload user={{ ...profile.user, samAccountName: profile.user.samAccountName }} />
        ) : (
          <Avatar
            user={{ ...profile.user, samAccountName: profile.user.samAccountName }}
            size={72}
            ring
          />
        )}
        {/*
          `dir="auto"` on the BLOCK, not just `<bdi>` inside it. The isolation
          fixes ordering; alignment is a block property and was still inherited
          from the Persian page, so a Latin name was pushed against the right
          edge. Now the heading aligns from whichever side its own text starts.
        */}
        <BidiBlock as="h1" className="mt-3 text-4xl font-bold tracking-[-0.03em] text-ink">
          {profile.user.displayName}
        </BidiBlock>
        <BidiBlock className="mt-0.5 text-md text-muted">
          {profile.user.title ?? '—'}
        </BidiBlock>

        <dl className="mt-5 grid gap-3.5 border-t border-line-soft pt-4 [grid-template-columns:repeat(auto-fit,minmax(130px,1fr))]">
          {stats.map((stat) => (
            <div key={stat.key}>
              <dd className={cn('text-3xl font-semibold text-ink', mono)}>
                <bdi>{stat.value}</bdi>
              </dd>
              <dt className="mt-0.5 text-xs text-muted-2">{t(`profile.stat.${stat.key}`)}</dt>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/**
 * Servatjoo mode, from the throwing end.
 *
 * Only on somebody ELSE's profile, and only while an administrator has the mode
 * on. The palette is deliberately short and deliberately warm — this is a
 * nudge between colleagues, and a picker with a thousand emoji in it is a picker
 * where somebody eventually finds one that starts an argument. Anything the
 * admin has forbidden is removed from the list rather than shown and refused.
 */
function EmojiThrower({ userId, name }: { userId: string; name: string }) {
  const { t } = useTranslation();
  const moderation = useModeration();
  const send = useSendEmoji();
  const [thrown, setThrown] = useState<string | null>(null);

  // THROW_PALETTE, not a local array. The moderation screen forbids emoji FROM
  // this set, and while the two lists lived apart an administrator could forbid
  // one that was never on offer and see nothing happen.
  const PALETTE = THROW_PALETTE;

  if (moderation.data?.servatjooEnabled !== true) return null;

  const allowed = PALETTE.filter((e) => !(moderation.data?.forbiddenEmojis ?? []).includes(e));
  if (allowed.length === 0) return null;

  return (
    <section className="mt-4 rounded-card border border-accent-line bg-accent-soft px-4.5 py-3.5">
      <p className="text-md font-semibold text-ink">{t('servatjoo.title', { name })}</p>
      <p className="mt-0.5 max-w-[54ch] text-sm text-muted-2">{t('servatjoo.hint')}</p>

      <div className="mt-3 flex flex-wrap gap-2">
        {allowed.map((emoji) => (
          <Button
            key={emoji}
            size="sm"
            aria-label={t('servatjoo.throw', { emoji, name })}
            disabled={send.isPending}
            onClick={() => {
              send.mutate(
                { userId, emoji },
                {
                  onSuccess: () => {
                    setThrown(emoji);
                    toast(t('servatjoo.sent', { name }), { tone: 'accent' });
                  },
                },
              );
            }}
            className={cn('text-lg', thrown === emoji && 'border-accent')}
          >
            {emoji}
          </Button>
        ))}
      </div>
    </section>
  );
}

/**
 * Correcting the two dates the directory gets wrong.
 *
 * Lives on the profile rather than in an admin screen, because that is where
 * somebody notices the mistake — an HR admin looking at a colleague's page and
 * seeing the wrong joining date can fix it there, rather than remembering a
 * separate tool exists.
 *
 * Who sees what is decided by the hook, not by hiding controls: on your own
 * profile it calls the self endpoint, which has no joining-date field at all.
 * A joining date pays Kudos through anniversary awards and the prorated first
 * allowance, so it is HR's to set.
 */
function DatesEditor({
  userId,
  isMe,
  className,
}: {
  userId: string;
  isMe: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const session = useSessionStore((s) => s.session);
  const roles = session?.user.roles ?? [];
  const canCorrectOthers = roles.includes('HR_ADMIN') || roles.includes('SUPER_ADMIN');
  const mine = isMe && !canCorrectOthers;
  const mayEdit = isMe || canCorrectOthers;

  const dates = usePersonDates(userId, mine);
  const save = useUpdatePersonDates(userId, mine);
  const [open, setOpen] = useState(false);

  if (!mayEdit || dates.data === undefined) return null;
  const value = dates.data;

  const effectiveBirthday = value.birthdayOverride ?? value.birthday;
  const effectiveJoined = value.joinedAtOverride ?? value.joinedAt;

  return (
    <section className={className}>
      <SectionHeading rank="label" className="mb-3">
        {t('dates.title')}
      </SectionHeading>
      <div className="card px-5 py-4">
        {!open ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-md text-muted">{t('dates.summary')}</p>
            <Button size="sm" onClick={() => setOpen(true)}>
              {t('dates.edit')}
            </Button>
          </div>
        ) : (
          <div className="grid gap-5">
            <div>
              <label className="block text-sm font-semibold text-ink" htmlFor="birthday-field">
                {t('dates.birthday')}
              </label>
              <DateField
                id="birthday-field"
                value={effectiveBirthday ?? ''}
                onChange={(birthday) => save.mutate({ birthday })}
                maxYear={new Date().getUTCFullYear()}
              />
              {value.birthdaySource === 'ADMIN' && (
                <button
                  type="button"
                  className="mt-1 text-sm text-accent-strong underline"
                  onClick={() => save.mutate({ birthday: null })}
                >
                  {t('dates.restore')}
                </button>
              )}
            </div>

            {isMe && (
              <Toggle
                checked={value.showBirthday}
                onChange={(showBirthday) => save.mutate({ showBirthday })}
                label={t('dates.showBirthday')}
                hint={t('dates.showBirthdayHint')}
              />
            )}

            {canCorrectOthers && (
              <div>
                <label className="block text-sm font-semibold text-ink" htmlFor="joined-field">
                  {t('dates.joined')}
                </label>
                <DateField
                  id="joined-field"
                  value={effectiveJoined}
                  onChange={(joinedAt) => save.mutate({ joinedAt })}
                />
                <p className="mt-1 text-sm text-muted">{t('dates.joinedHint')}</p>
                {value.joinedAtSource === 'ADMIN' && (
                  <button
                    type="button"
                    className="mt-1 text-sm text-accent-strong underline"
                    onClick={() => save.mutate({ joinedAt: null })}
                  >
                    {t('dates.restore')}
                  </button>
                )}
              </div>
            )}

            <div>
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                {t('dates.done')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Details({ profile, className }: { profile: ProfileBundle; className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();

  const rows = [
    { key: 'team', value: profile.user.department?.name[locale] ?? t('common.none') },
    {
      key: 'role',
      value:
        profile.user.title === null ? t('common.none') : <Bidi>{profile.user.title}</Bidi>,
    },
    { key: 'joined', value: formatDate(profile.user.joinedAt, locale) },
    { key: 'manager', value: profile.user.manager?.displayName ?? t('common.none') },
  ];

  return (
    <section className={className}>
      <SectionHeading rank="label" className="mb-3">{t('profile.details')}</SectionHeading>
      <dl className="card divide-y divide-line-soft">
        {rows.map((row) => (
          <div key={row.key} className="flex gap-4 px-5 py-3">
            <dt className="w-[110px] shrink-0 text-base text-muted-2">{t(`profile.field.${row.key}`)}</dt>
            <dd className="min-w-0 flex-1 text-md font-medium text-ink">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * The tag mix, as bars.
 *
 * Percentages of the person's own recognitions, so the bars always describe
 * shape rather than volume — somebody with 12 thank-yous and somebody with 200
 * are comparable here, which is the entire reason this section exists rather
 * than a second count.
 */
function TagMix({ mix, className }: { mix: Record<string, number>; className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();
  /*
   * `mix` is keyed by SLUG, because a slug is the stable identifier and the
   * server has no business deciding which language to answer in. The screen
   * rendered that key straight out, so the profile read "go-beyond-expectations"
   * where every other surface says "تلاش فراتر از انتظار" — a label the admin
   * wrote in two languages, shown in neither.
   *
   * The tags list is already fetched and cached app-wide, so this is a lookup
   * rather than a request.
   */
  const tags = useTags();
  const labelFor = (slug: string): string => {
    const tag = (tags.data ?? []).find((candidate) => candidate.slug === slug);
    if (tag === undefined) return slug;
    return tag.label[locale] || tag.label.en || slug;
  };

  const rows = Object.entries(mix)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6);

  if (rows.length === 0) return null;

  return (
    <section className={className}>
      <SectionHeading rank="label" className="mb-3">{t('profile.recognisedFor')}</SectionHeading>
      <div className="card flex flex-col gap-3 px-5 py-4">
        {rows.map(([slug, share]) => (
          <div key={slug} className="flex items-center gap-3">
            <BidiBlock as="span" className="w-[130px] shrink-0 truncate text-base text-ink">
              {labelFor(slug)}
            </BidiBlock>
            <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-bar bg-line">
              <span
                className="block h-full rounded-bar bg-accent transition-[width] duration-progress"
                style={{ inlineSize: `${Math.round(share * 100)}%` }}
              />
            </span>
            <span className={cn('w-10 shrink-0 text-end text-sm text-muted-2', numericFontClass(locale))}>
              {formatNumber(Math.round(share * 100), locale)}%
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Badges({ profile, className }: { profile: ProfileBundle; className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();

  return (
    <section className={className}>
      <SectionHeading rank="label" className="mb-3">{t('profile.badges')}</SectionHeading>
      <ul className="flex flex-wrap gap-3">
        {profile.badges.map((badge) => (
          <li key={badge.id} className="card min-w-[150px] px-4 py-3">
            <p className="text-base font-semibold text-ink">
              <span aria-hidden="true">{badge.icon} </span>
              {badge.title[locale] || badge.title.en}
            </p>
            <p className="mt-0.5 text-xs text-muted-2">
              {t(`profile.badgeTier.${badge.tier.toLowerCase()}`)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The spending cap, explained on the profile of the person it affects.
 *
 * It is shown only when a real colleague has crossed the cap, and it is written
 * to reassure rather than to warn: their recognition still posts, still appears
 * on the wall, still counts. What stops is the buying. People discover this rule
 * at the till otherwise, which is the worst possible place to learn it.
 */
function CapNotice({ profile, className }: { profile: ProfileBundle; className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const me = useMe();

  const cap = me.data?.settings.pairSpendableCapPerSeason ?? 0;
  if (cap <= 0) return null;

  // Received-from totals, per colleague, from what this page already has. The
  // forfeited amount is the server's own number — a recognition that hit the cap
  // carries it — so this is a sum of facts rather than a re-derivation.
  const byColleague = new Map<string, { name: string; total: number; forfeited: number }>();
  for (const item of profile.recognitions) {
    if (item.receiver.id !== profile.user.id) continue;
    const current = byColleague.get(item.sender.id) ?? {
      name: item.sender.displayName,
      total: 0,
      forfeited: 0,
    };
    current.total += item.amount;
    current.forfeited += item.forfeitedAmount;
    byColleague.set(item.sender.id, current);
  }

  const capped = [...byColleague.values()]
    .filter((entry) => entry.forfeited > 0)
    .sort((a, b) => b.total - a.total)[0];

  if (!capped) return null;

  return (
    <section className={className}>
      <div className="rounded-card border border-warn-line bg-warn-soft px-4 py-3.5">
        <h2 className="text-base font-[650] text-warn">{t('profile.capTitle')}</h2>
        <p className="mt-1 max-w-[62ch] text-base leading-[1.5] text-warn">
          {t('profile.capBody', {
            name: capped.name,
            amount: formatKudos(capped.total, locale),
            cap: formatKudos(cap, locale),
          })}
        </p>
      </div>
    </section>
  );
}

function History({ profile, className }: { profile: ProfileBundle; className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const [tab, setTab] = useState<'received' | 'given'>('received');

  const rows: RecognitionDto[] = profile.recognitions.filter((item) =>
    tab === 'received' ? item.receiver.id === profile.user.id : item.sender.id === profile.user.id,
  );

  return (
    <section className={className}>
      <SectionHeading
        className="mb-3"
        action={
          <div className="seg-track" role="group">
            {(['received', 'given'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={tab === value}
                onClick={() => setTab(value)}
                className="seg-item"
              >
                {t(`profile.tab.${value}`)}
              </button>
            ))}
          </div>
        }
      >
        {t('profile.history')}
      </SectionHeading>

      {rows.length === 0 ? (
        <p className="card px-5 py-8 text-center text-base text-muted-3">{t('profile.nothingYet')}</p>
      ) : (
        <ul className="card divide-y divide-line-soft">
          {rows.map((item) => {
            const other = tab === 'received' ? item.sender : item.receiver;
            return (
              <li key={item.id} className="flex items-start gap-4 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-muted-2">
                    <Bidi>{other.displayName}</Bidi>
                    <span aria-hidden="true"> · </span>
                    <time dateTime={item.createdAt}>
                      {formatRelativeTime(item.createdAt, locale)}
                    </time>
                  </p>
                  <p dir="auto" className="mt-0.5 text-md text-ink">{item.message}</p>
                </div>
                <span className={cn('shrink-0 text-md font-semibold text-accent-strong', mono)}>
                  <bdi>{formatKudos(item.amount, locale)}</bdi>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
