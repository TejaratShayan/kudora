import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { CoinColumn } from '@/components/coin-column/CoinColumn';
import { TagChip } from '@/components/primitives/TagChip';
import { Skeleton } from '@/components/primitives/Skeleton';
import { useMe } from '@/data/queries';
import type { FeedQuery, TagDto } from '@/data/types';

interface LeftRailProps {
  scope: FeedQuery['scope'];
  onScopeChange: (scope: FeedQuery['scope']) => void;
  tags: TagDto[];
  selectedTagSlugs: string[];
  onToggleTag: (slug: string) => void;
}

const SCOPES: ReadonlyArray<{ value: FeedQuery['scope']; key: string }> = [
  { value: 'company', key: 'feed.filterCompany' },
  { value: 'team', key: 'feed.filterMyTeam' },
  { value: 'department', key: 'feed.filterDepartment' },
  { value: 'mentions', key: 'feed.filterMentions' },
];

/**
 * The Wall's left rail: the ambient Coin Column, then the filters.
 *
 * The column is FIRST and it is sticky. That ordering is the product's thesis
 * rendered as an information hierarchy — you are meant to see how many coins
 * you are still holding every time you look at the page, because they expire.
 *
 * It is `role="radiogroup"` for the scope, not a select, because there are four
 * options and they are all worth seeing at once.
 */
export function LeftRail({
  scope,
  onScopeChange,
  tags,
  selectedTagSlugs,
  onToggleTag,
}: LeftRailProps) {
  const { t } = useTranslation();
  const { data: me, isPending } = useMe();

  return (
    <aside className="hidden lg:block">
      <div className="sticky top-24 flex flex-col gap-6">
        <div className="flex justify-center">
          {isPending || !me ? (
            <Skeleton className="h-40 w-10 rounded-coin" />
          ) : (
            <CoinColumn
              scale="ambient"
              total={me.period.defaultAmount}
              remaining={me.wallet.givingBalance}
              denomination={me.settings.coinDenomination}
              closesAt={me.period.closesAt}
            />
          )}
        </div>

        <nav aria-label={t('feed.filters')}>
          <h2 className="mb-2 text-xs font-medium tracking-wide text-text-faint uppercase">
            {t('feed.filters')}
          </h2>

          <ul role="radiogroup" aria-label={t('feed.filters')} className="flex flex-col gap-0.5">
            {SCOPES.map((item) => (
              <li key={item.value}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={scope === item.value}
                  onClick={() => onScopeChange(item.value)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-chip px-2.5 py-1.5 text-sm transition-colors',
                    scope === item.value
                      ? 'bg-sunken font-medium text-text'
                      : 'text-text-muted hover:bg-sunken hover:text-text',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-1.5 w-1.5 rounded-coin',
                      scope === item.value ? 'bg-marigold' : 'bg-border-strong',
                    )}
                  />
                  {t(item.key)}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div>
          <h2 className="mb-2 text-xs font-medium tracking-wide text-text-faint uppercase">
            {t('feed.tags')}
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <TagChip
                key={tag.id}
                tag={tag}
                selected={selectedTagSlugs.includes(tag.slug)}
                onToggle={() => onToggleTag(tag.slug)}
              />
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
