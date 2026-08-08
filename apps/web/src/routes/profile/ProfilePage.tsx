import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Card } from '@/components/primitives/Card';
import { Amount } from '@/components/primitives/Amount';
import { Avatar } from '@/components/Avatar';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton, Skeleton } from '@/components/primitives/Skeleton';
import { FeedCard } from '@/components/feed/FeedCard';
import { CoinColumn } from '@/components/coin-column/CoinColumn';
import { LoadFailed } from '@/app/ErrorBoundary';
import { useMe, useProfile, useTags } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatDate, formatNumber } from '@/lib/format';

import { AvatarUpload } from './AvatarUpload';

/**
 * Profile.
 *
 * The wallet header is where the palette's central semantic rule is at its most
 * literal, and where it has to survive greyscale: the GIVING allowance is drawn
 * as the profile-scale Coin Column (marigold, discrete, countable, wrapped in
 * the period ring that says how long it lasts), and the EARNED balance is drawn
 * as a single continuous jade BAR. Different hue, different shape, different
 * figure — you could photocopy this page and still tell them apart.
 *
 * Only the signed-in user sees their own giving column: someone else's unspent
 * allowance is not information you are entitled to, and showing it would invite
 * exactly the nudging the anti-trading rule exists to make pointless.
 */
export default function ProfilePage() {
  const { userId = '' } = useParams();
  const { t } = useTranslation();
  const locale = useLocale();

  const { data: me } = useMe();
  const { data: tags } = useTags();
  const profile = useProfile(userId);

  const isSelf = me?.user.id === userId;

  if (profile.isPending) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <Skeleton className="h-40 w-full rounded-card" />
        <div className="mt-6">
          <FeedSkeleton count={2} />
        </div>
      </div>
    );
  }

  if (profile.isError || !profile.data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <LoadFailed onRetry={() => void profile.refetch()} />
      </div>
    );
  }

  const { user, earned, given, badges, recognitions, tagMix, milestones, streak } = profile.data;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Card className="p-6">
        <div className="flex flex-wrap items-start gap-6">
          {isSelf ? <AvatarUpload user={user} /> : <Avatar user={user} size={80} />}

          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold text-text">{user.displayName}</h1>
            {user.title && <p className="text-sm text-text-muted">{user.title}</p>}
            {user.department && (
              <p className="text-sm text-text-faint">
                {user.department.name[locale] || user.department.name.en}
              </p>
            )}
            <p className="mt-1 text-xs text-text-faint">
              {t('profile.joined', { date: formatDate(user.joinedAt, locale) })}
              {milestones.yearsOfService > 0 &&
                ` · ${t('profile.yearsOfService', { count: milestones.yearsOfService })}`}
            </p>

            {/* Distinct colleagues, not just a total. One enthusiastic friend does
                not make somebody well-regarded — which is the same reason the
                per-pair cap exists. */}
            <p className="mt-2 text-sm text-text-muted">
              {t('profile.recognisedBy', {
                count: milestones.distinctColleagues,
                total: formatNumber(milestones.recognitionsReceived, locale),
              })}
            </p>

            {streak !== null && streak.current > 0 && (
              <p className="mt-1 text-sm text-blush-ink">
                {t('profile.streak', { count: streak.current })}
              </p>
            )}
          </div>

          <div className="flex items-start gap-8">
            {/* EARNED — a bar. Continuous, permanent, spendable. */}
            <div className="flex flex-col items-center gap-2">
              <span className="text-xs text-text-muted">{t('wallet.earned')}</span>
              <div className="flex items-end gap-2">
                <span
                  aria-hidden="true"
                  className="w-2 rounded-chip bg-jade"
                  style={{ height: 72 }}
                />
                <Amount value={earned} tone="earned" animate className="text-3xl font-semibold" />
              </div>
              <span className="text-xs text-text-faint">{t('wallet.earnedNote')}</span>
            </div>

            {/* GIVING — coins. Discrete, countable, perishable. Self only. */}
            {isSelf && me && (
              <div className="flex flex-col items-center gap-2">
                <span className="text-xs text-text-muted">{t('wallet.giving')}</span>
                <CoinColumn
                  scale="profile"
                  total={me.period.defaultAmount}
                  remaining={me.wallet.givingBalance}
                  denomination={me.settings.coinDenomination}
                  closesAt={me.period.closesAt}
                />
              </div>
            )}
          </div>
        </div>

        {!isSelf && (
          <p className="mt-4 text-sm text-text-faint">
            <Amount value={given} tone="quiet" /> {t('leaderboard.mostGenerous')}
          </p>
        )}
      </Card>

      {/* Tag mix — what this person is actually recognised FOR, which is more
          interesting than how much. */}
      {Object.keys(tagMix).length > 0 && (
        <Card className="mt-6 p-6">
          <h2 className="text-sm font-semibold text-text">{t('profile.tagsHeading')}</h2>
          <ul className="mt-3 flex flex-col gap-2">
            {Object.entries(tagMix)
              .sort(([, a], [, b]) => b - a)
              .map(([slug, share]) => {
                const tag = (tags ?? []).find((x) => x.slug === slug);
                return (
                  <li key={slug} className="flex items-center gap-3">
                    <span className="w-36 shrink-0 truncate text-sm text-text-muted">
                      {tag ? tag.label[locale] || tag.label.en : slug}
                    </span>
                    {/* Progress fills follow reading order — a logical-property
                        bar, not a mirrored one. */}
                    <span className="h-2 flex-1 overflow-hidden rounded-chip bg-sunken">
                      <span
                        className="block h-full rounded-chip bg-marigold"
                        style={{ inlineSize: `${Math.round(share * 100)}%` }}
                      />
                    </span>
                    <span className="w-10 shrink-0 text-end text-xs text-text-faint tabular">
                      {Math.round(share * 100)}%
                    </span>
                  </li>
                );
              })}
          </ul>
        </Card>
      )}

      <Card className="mt-6 p-6">
        <h2 className="text-sm font-semibold text-text">{t('profile.badgesHeading')}</h2>
        {badges.length === 0 ? (
          <p className="mt-3 text-sm text-text-faint">{t('profile.noBadges')}</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-3">
            {badges.map((badge) => (
              <li
                key={badge.id}
                className="flex items-center gap-2 rounded-chip border border-border px-3 py-2"
              >
                <span aria-hidden="true" className="text-lg">
                  {badge.icon}
                </span>
                <span className="text-sm">{badge.title[locale] || badge.title.en}</span>
                {badge.progress && (
                  <span className="text-xs text-text-faint tabular">
                    {badge.progress.current}/{badge.progress.target}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <h2 className="mt-8 mb-3 text-sm font-semibold text-text">{t('profile.historyHeading')}</h2>

      {recognitions.length === 0 ? (
        <EmptyState title={t('feed.emptyTitle')} body={t('feed.emptyFilteredBody')} />
      ) : (
        <div className="flex flex-col gap-4">
          {recognitions.map((recognition, index) => (
            <FeedCard key={recognition.id} recognition={recognition} index={index} />
          ))}
        </div>
      )}
    </div>
  );
}
