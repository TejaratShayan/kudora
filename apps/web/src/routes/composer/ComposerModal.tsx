import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Modal } from '@/components/primitives/Modal';
import { Button } from '@/components/primitives/Button';
import { TagChip } from '@/components/primitives/TagChip';
import { Amount } from '@/components/primitives/Amount';
import { Avatar } from '@/components/Avatar';
import { FeedCard } from '@/components/feed/FeedCard';
import { CoinColumn } from '@/components/coin-column/CoinColumn';
import { CoinFlight, centreOf, type FlightSpec } from '@/components/coin-column/CoinFlight';
import { toast } from '@/components/primitives/Toast';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { useLocale, useUiStore } from '@/stores/ui';
import { formatKudos } from '@/lib/format';
import { useCreateRecognition, useMe, useRecentRecipients, useTags, useUserSearch } from '@/data/queries';
import type { RecognitionDto, TagDto, UserSummary } from '@/data/types';

const QUICK_AMOUNTS = [10, 25, 50] as const;

/**
 * The composer (DESIGN.md §4).
 *
 * Two panes: compose on the leading side, live preview on the trailing side.
 * The preview is the ACTUAL FeedCard component, not a mock of it — which is
 * both cheaper and the only way the promise "this is exactly how it will look"
 * stays true a year from now.
 *
 * The interactive Coin Column is the centre of this screen. Moving the slider
 * lifts coins out of the stack into your hand; overshooting your balance makes
 * the stack refuse rather than showing an error. Sending arcs the held coins to
 * the recipient's avatar and fires confetti once.
 *
 * Everything here is bounded by the SERVER's settings (`me.settings`), never by
 * the constants in @kudora/shared — those are bootstrap defaults, and the admin
 * panel is authoritative once the app is running.
 */
export function ComposerModal() {
  const { t } = useTranslation();
  const locale = useLocale();
  const reduced = usePrefersReducedMotion();

  const open = useUiStore((s) => s.composerOpen);
  const close = useUiStore((s) => s.closeComposer);
  const prefill = useUiStore((s) => s.composerPrefill);

  const { data: me } = useMe();
  const { data: tags } = useTags();
  const { data: recent } = useRecentRecipients();
  const createRecognition = useCreateRecognition();

  const [recipients, setRecipients] = useState<UserSummary[]>([]);
  const [amount, setAmount] = useState(25);
  const [selectedTags, setSelectedTags] = useState<TagDto[]>([]);
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [overdraft, setOverdraft] = useState(false);
  const [flight, setFlight] = useState<FlightSpec | null>(null);

  const columnRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);

  const { data: results } = useUserSearch(search, search.trim().length > 0);

  const settings = me?.settings;
  const givingBalance = me?.wallet.givingBalance ?? 0;
  const denomination = settings?.coinDenomination ?? 25;
  const totalCost = amount * Math.max(1, recipients.length);
  const wouldOverdraw = totalCost > givingBalance;

  /* Reset when the sheet closes, so the next "G" starts clean. */
  useEffect(() => {
    if (open) return;
    setRecipients([]);
    setAmount(25);
    setSelectedTags([]);
    setMessage('');
    setSearch('');
    setOverdraft(false);
  }, [open]);

  /**
   * Opened with somebody already in mind — from the celebrations rail, which is
   * the whole reason that rail is clickable.
   *
   * Resolved through the recent-recipients list, and only when it is already to
   * hand: the prefill is a convenience, and a composer that waits on a network
   * round trip before it will accept typing is worse than one that opens empty.
   * If the person is not in the list, the picker is right there and focused.
   */
  const prefillSearch = useUserSearch(prefill?.displayName ?? '', open && prefill !== null);

  useEffect(() => {
    if (!open || prefill === null) return;
    // Recent first — it is already in cache, so the name appears instantly for the
    // common case. The search is the fallback for a colleague you have not thanked
    // before, which on a celebrations rail is most of them.
    const person =
      recent?.find((u) => u.id === prefill.id) ??
      prefillSearch.data?.find((u) => u.id === prefill.id);
    if (person === undefined) return;
    // Never overwrite a choice already made: the effect re-runs when the search
    // resolves, and by then the user may have picked somebody else.
    setRecipients((current) => (current.length === 0 ? [person] : current));
  }, [open, prefill, recent, prefillSearch.data]);

  /* The stack refuses: a one-shot shake plus a blush-ink caption, no dialog. */
  useEffect(() => {
    if (!wouldOverdraw) {
      setOverdraft(false);
      return;
    }
    setOverdraft(true);
    const timer = setTimeout(() => setOverdraft(false), 700);
    return () => clearTimeout(timer);
  }, [wouldOverdraw, amount, recipients.length]);

  const errors = useMemo(() => {
    if (!settings) return [] as string[];
    const list: string[] = [];
    if (recipients.length === 0) list.push(t('composer.errNoRecipient'));
    if (message.trim().length === 0) list.push(t('composer.errNoMessage'));
    else if (message.trim().length < settings.messageMinLength)
      list.push(t('composer.errShortMessage', { count: settings.messageMinLength }));
    if (selectedTags.length < settings.minTags) list.push(t('composer.errNoTag'));
    if (amount < settings.minAmount || amount > settings.maxAmount)
      list.push(t('composer.errAmount', { min: settings.minAmount, max: settings.maxAmount }));
    if (wouldOverdraw)
      list.push(t('composer.errNotEnough', { amount: formatKudos(givingBalance, locale) }));
    return list;
  }, [settings, recipients.length, message, selectedTags.length, amount, wouldOverdraw, givingBalance, locale, t]);

  const canSend = errors.length === 0 && !createRecognition.isPending;

  const previewRecognition = useMemo<RecognitionDto | null>(() => {
    if (!me) return null;
    const receiver = recipients[0];
    return {
      id: 'preview',
      batchId: null,
      sender: me.user,
      receiver: receiver ?? {
        id: 'preview-receiver',
        samAccountName: '',
        displayName: t('composer.to'),
        avatarUrl: null,
        hasDirectoryPhoto: false,
        title: null,
        department: null,
      },
      amount,
      bonusAmount: 0,
      multiplierBps: 10000,
      message: message || t('composer.messagePlaceholder'),
      visibility: 'PUBLIC',
      origin: 'web',
      editedAt: null,
      editCount: 0,
      spendableAmount: amount,
      forfeitedAmount: 0,
      reactionCount: 0,
      commentCount: 0,
      createdAt: new Date().toISOString(),
      tags: selectedTags,
      reactions: [],
    };
  }, [me, recipients, amount, message, selectedTags, t]);

  const finishSend = useCallback(() => {
    setFlight(null);
    close();
  }, [close]);

  const onSend = useCallback(() => {
    if (!canSend) return;

    const names = recipients.map((r) => r.displayName).join(t('common.and'));

    createRecognition.mutate(
      {
        receiverIds: recipients.map((r) => r.id),
        amount,
        message: message.trim(),
        tagIds: selectedTags.map((tag) => tag.id),
        visibility: 'PUBLIC',
      },
      {
        onSuccess: () => {
          if (reduced) {
            // THE reduced-motion fallback for the coin flight: the balance has
            // already updated optimistically, and this names where the coins
            // went. The information survives; only the flight goes.
            toast(t('composer.sent', { count: recipients.length, names }), { tone: 'earned' });
            close();
            return;
          }

          const from = centreOf(columnRef.current);
          const to = centreOf(targetRef.current);
          if (!from || !to) {
            toast(t('composer.sent', { count: recipients.length, names }), { tone: 'earned' });
            close();
            return;
          }

          setFlight({
            from,
            to,
            coins: Math.max(1, Math.round(totalCost / denomination)),
            size: 26,
          });
        },
        onError: () => {
          toast(t('errors.loadFailed'), { tone: 'people' });
        },
      },
    );
  }, [
    canSend,
    recipients,
    amount,
    message,
    selectedTags,
    createRecognition,
    reduced,
    close,
    t,
    totalCost,
    denomination,
  ]);

  if (!me || !settings) return null;

  const messageLength = message.length;
  const overLimit = messageLength > settings.messageMaxLength;

  return (
    <>
      <Modal
        open={open}
        onClose={close}
        title={t('composer.title')}
        description={t('composer.previewHint')}
        size="wide"
        footer={
          <>
            <span className="me-auto text-xs text-text-faint">
              {t('composer.capNote', {
                amount: formatKudos(settings.pairSpendableCapPerSeason, locale),
              })}
            </span>
            <Button variant="ghost" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={onSend}
              disabled={!canSend}
              busy={createRecognition.isPending}
            >
              {createRecognition.isPending ? t('composer.sending') : t('composer.send')}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
          {/* ── Compose ─────────────────────────────────────────────────── */}
          <div className="flex min-w-0 flex-col gap-5">
            <div>
              <label htmlFor="composer-to" className="text-sm font-medium text-text">
                {t('composer.to')}
              </label>

              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-card border border-border bg-surface p-2">
                {recipients.map((person) => (
                  <span
                    key={person.id}
                    className="inline-flex items-center gap-1.5 rounded-chip bg-sunken py-1 ps-1 pe-2 text-sm"
                  >
                    <Avatar user={person} size={20} decorative />
                    <span className="max-w-32 truncate">{person.displayName}</span>
                    <button
                      type="button"
                      aria-label={t('composer.remove', { name: person.displayName })}
                      onClick={() => setRecipients((r) => r.filter((x) => x.id !== person.id))}
                      className="rounded-chip px-1 text-text-faint hover:text-text"
                    >
                      ×
                    </button>
                  </span>
                ))}

                <input
                  id="composer-to"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('composer.searchPeople')}
                  className="min-w-32 flex-1 bg-transparent px-1 py-1 text-sm outline-none placeholder:text-text-faint"
                />
              </div>

              {search.trim().length > 0 && (
                <ul className="mt-1.5 max-h-44 overflow-y-auto rounded-card border border-border">
                  {(results ?? [])
                    .filter((person) => !recipients.some((r) => r.id === person.id))
                    .map((person) => (
                      <li key={person.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setRecipients((r) => [...r, person]);
                            setSearch('');
                          }}
                          className="flex w-full items-center gap-2 px-2 py-2 text-start text-sm hover:bg-sunken"
                        >
                          <Avatar user={person} size={24} decorative />
                          <span className="min-w-0 flex-1 truncate">{person.displayName}</span>
                          <span className="truncate text-xs text-text-faint">{person.title}</span>
                        </button>
                      </li>
                    ))}
                  {(results ?? []).length === 0 && (
                    <li className="px-3 py-3 text-sm text-text-faint">
                      {t('composer.noPeopleFound')}
                    </li>
                  )}
                </ul>
              )}

              {recent && recent.length > 0 && recipients.length === 0 && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-xs text-text-faint">{t('composer.recent')}</span>
                  {recent.slice(0, 5).map((person) => (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => setRecipients([person])}
                      title={person.displayName}
                      className="rounded-coin"
                    >
                      <Avatar user={person} size={24} />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* ── Amount: the interactive Coin Column ────────────────────── */}
            <div>
              <span className="text-sm font-medium text-text">{t('composer.amount')}</span>

              <div className="mt-2 flex items-start gap-5">
                <div ref={columnRef}>
                  <CoinColumn
                    scale="interactive"
                    total={me.period.defaultAmount}
                    remaining={givingBalance}
                    held={Math.min(totalCost, givingBalance)}
                    denomination={denomination}
                    overdraft={overdraft}
                    onPick={(picked) =>
                      setAmount(Math.min(settings.maxAmount, Math.max(settings.minAmount, picked)))
                    }
                    caption={false}
                  />
                </div>

                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {QUICK_AMOUNTS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setAmount(value)}
                        aria-pressed={amount === value}
                        className={cn(
                          'rounded-chip border px-3 py-1 text-sm transition-colors',
                          amount === value
                            ? 'border-marigold bg-marigold text-on-marigold'
                            : 'border-border text-text-muted hover:border-border-strong',
                        )}
                      >
                        <Amount value={value} tone="inherit" />
                      </button>
                    ))}
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="sr-only">{t('composer.amount')}</span>
                    <input
                      type="range"
                      min={settings.minAmount}
                      max={settings.maxAmount}
                      step={5}
                      value={amount}
                      onChange={(e) => setAmount(Number(e.target.value))}
                      className="accent-marigold"
                      aria-valuetext={formatKudos(amount, locale)}
                    />
                  </label>

                  <p className="text-sm text-text-muted">
                    <Amount value={amount} tone="giving" className="font-semibold" />{' '}
                    <span className="text-xs">{t('composer.perPerson')}</span>
                  </p>

                  {recipients.length > 1 && (
                    <p className="text-xs text-text-muted">
                      {t('composer.multi', {
                        count: recipients.length,
                        total: formatKudos(totalCost, locale),
                      })}
                    </p>
                  )}

                  <p className="text-xs text-text-faint">
                    {t('composer.balanceAfter', {
                      before: formatKudos(givingBalance, locale),
                      after: formatKudos(Math.max(0, givingBalance - totalCost), locale),
                    })}
                  </p>
                </div>
              </div>
            </div>

            {/* ── Tags ──────────────────────────────────────────────────── */}
            <div>
              <span className="text-sm font-medium text-text">{t('composer.tags')}</span>
              <span className="ms-2 text-xs text-text-faint">
                {t('composer.tagsHint', { max: settings.maxTags })}
              </span>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {(tags ?? []).map((tag) => {
                  const selected = selectedTags.some((x) => x.id === tag.id);
                  return (
                    <TagChip
                      key={tag.id}
                      tag={tag}
                      size="md"
                      selected={selected}
                      showMultiplier
                      onToggle={() =>
                        setSelectedTags((current) =>
                          selected
                            ? current.filter((x) => x.id !== tag.id)
                            : current.length >= settings.maxTags
                              ? current
                              : [...current, tag],
                        )
                      }
                    />
                  );
                })}
              </div>
            </div>

            {/* ── Message: the product ──────────────────────────────────── */}
            <div>
              <label htmlFor="composer-message" className="text-sm font-medium text-text">
                {t('composer.message')}
              </label>
              <textarea
                id="composer-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={5}
                maxLength={settings.messageMaxLength}
                placeholder={t('composer.messagePlaceholder')}
                className="mt-1.5 w-full resize-y rounded-card border border-border bg-surface p-3 text-base leading-[26px] outline-none placeholder:text-text-faint focus-visible:border-border-strong"
              />
              <div className="mt-1 flex items-center justify-between">
                <span className="text-xs text-text-faint">
                  {errors[0] && <span className="text-people">{errors[0]}</span>}
                </span>
                <span
                  className={cn('text-xs tabular', overLimit ? 'text-people' : 'text-text-faint')}
                >
                  {t('composer.messageCounter', {
                    used: messageLength,
                    max: settings.messageMaxLength,
                  })}
                </span>
              </div>
            </div>
          </div>

          {/* ── Live preview ────────────────────────────────────────────── */}
          <div className="min-w-0">
            <p className="mb-2 text-sm font-medium text-text">{t('composer.preview')}</p>

            {/* The flight lands here — on the receiver's avatar in the preview. */}
            <div ref={targetRef}>
              {previewRecognition && <FeedCard recognition={previewRecognition} preview />}
            </div>

            {recipients.length > 1 && (
              <p className="mt-3 text-sm text-text-muted">
                {t('composer.multi', {
                  count: recipients.length,
                  total: formatKudos(totalCost, locale),
                })}
              </p>
            )}
          </div>
        </div>
      </Modal>

      <CoinFlight spec={flight} onComplete={finishSend} />
    </>
  );
}
