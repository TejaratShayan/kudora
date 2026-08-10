import { useRef, useState, type SyntheticEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { numericFontClass } from '@/lib/format';
import { Button } from '@/components/primitives/Button';
import { api } from '@/data/client';
import type { VoucherLookup } from '@/data/types';

type ScanState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'ok'; voucher: VoucherLookup }
  | { kind: 'bad'; reason: VoucherLookup['status'] };

/**
 * The counter. One screen, one job: read a code, serve, next customer.
 *
 * THIS PANEL MUST NEVER RENDER A BALANCE, A PROFILE OR A FEED. It runs on a
 * shared device at a till that anybody can walk up to and read over a shoulder,
 * so the restriction is structural rather than a matter of care: the café route
 * tree contains only this screen, `/me` is never fetched for this panel, and
 * `VoucherLookup` — the only shape this screen consumes — has no balance, no
 * user id and no department on it. There is nothing here to leak.
 *
 * Every control is at least 44px tall. This is a one-handed device with a queue
 * in front of it, and a mis-tap costs somebody their coffee.
 */
export default function CounterPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const [state, setState] = useState<ScanState>({ kind: 'idle' });
  const [typed, setTyped] = useState('');
  const codeRef = useRef<HTMLInputElement>(null);

  const burn = useMutation({
    mutationFn: (code: string) => api.burnVoucher(code),
  });

  async function check(code: string): Promise<void> {
    const trimmed = code.trim();
    if (trimmed.length === 0) return;

    setState({ kind: 'busy' });
    try {
      /**
       * The code is sent to the server as typed, with no client-side format
       * check beyond "not empty".
       *
       * A regex here would be a second, silently-drifting copy of a format the
       * server owns — and the two known formats already disagree (`KD-4928-71`
       * in the mock, `HX*6-TNVS` from the real issuer). A counter that refuses a
       * valid code because the phone's format changed is worse than one that
       * asks the server and reports what it said.
       */
      const voucher = await burn.mutateAsync(trimmed);
      if (voucher.status === 'VALID') setState({ kind: 'ok', voucher });
      else setState({ kind: 'bad', reason: voucher.status });
    } catch {
      setState({ kind: 'bad', reason: 'UNKNOWN' });
    }
  }

  function reset(): void {
    setState({ kind: 'idle' });
    setTyped('');
  }

  function onSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    void check(typed);
  }

  return (
    <div className="page-shell screen-enter mx-auto max-w-[520px]">
      <header>
        <h1 className="text-[28px] leading-9 font-[750] tracking-[-0.03em] text-ink">{t('counter.title')}</h1>
        <p className="mt-1.5 max-w-[46ch] text-md text-muted">{t('counter.subtitle')}</p>
      </header>

      {state.kind === 'busy' && (
        <div className="mt-6 rounded-sheet border border-line bg-surface px-7 py-15 text-center shadow-card">
          <span
            className="spinner mx-auto block size-13 rounded-full border-[3px] border-[#eee8e0] border-t-accent"
            aria-hidden="true"
          />
          <p className="mt-4 text-lg font-semibold text-ink" role="status">
            {t('counter.scanning')}
          </p>
        </div>
      )}

      {state.kind === 'ok' && (
        <div className="mt-6 rounded-sheet border border-accent-line bg-surface px-7 py-7 text-center shadow-card">
          <span className="rounded-pill bg-accent-soft px-3.5 py-1.5 text-sm font-bold tracking-[0.05em] text-accent-strong uppercase">
            {t('counter.valid')}
          </span>
          <h2 className="mt-3 text-6xl font-bold tracking-[-0.03em] text-ink">
            {state.voucher.item[locale] || state.voucher.item.en}
          </h2>
          <p className="mt-1.5 text-md text-muted">{state.voucher.customerName}</p>
          <Button className="mt-6" variant="primary" size="touch" block onClick={reset}>
            {t('counter.next')}
          </Button>
        </div>
      )}

      {state.kind === 'bad' && (
        <div className="mt-6 rounded-sheet border border-[#ecd9d3] bg-surface px-7 py-7 text-center shadow-card">
          {/*
            Three failures, three sentences. "Expired", "already served" and
            "never existed" mean three different things to the customer standing
            there, and flattening them into one red box makes the operator guess.
          */}
          <h2 className="text-3xl font-bold text-danger">{t(`counter.bad.${state.reason}`)}</h2>
          <Button className="mt-6" variant="primary" size="touch" block onClick={reset}>
            {t('counter.scan')}
          </Button>
        </div>
      )}

      {state.kind === 'idle' && (
        <div className="mt-6 rounded-sheet border border-line bg-surface px-7 py-7 shadow-card">
          <div
            className="grid h-52 place-items-center rounded-panel border-2 border-dashed border-line-input bg-[#faf7f3]"
            aria-hidden="true"
          >
            <span className="text-sm text-muted-2">{t('counter.viewfinder')}</span>
          </div>

          {/*
            Always enabled, and it falls through to the typed field.

            There is no camera wired up yet, so the honest options were a
            permanently-disabled primary button or one that does something. A
            grey primary button is the largest thing on the screen and reads as
            "this app is broken" to an operator who has never seen it working —
            so with no code typed it focuses the input instead, which is the next
            thing they need anyway.
          */}
          <Button
            className="mt-5"
            variant="primary"
            size="touch"
            block
            onClick={() => {
              if (typed.trim().length > 0) void check(typed);
              else codeRef.current?.focus();
            }}
          >
            {t('counter.scan')}
          </Button>

          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-line-2" />
            <span className="text-sm text-muted-2">{t('counter.orType')}</span>
            <span className="h-px flex-1 bg-line-2" />
          </div>

          <form onSubmit={onSubmit} className="flex gap-2">
            <input
              ref={codeRef}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="KD-4928-71"
              aria-label={t('counter.orType')}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              className={cn(
                'field min-h-11 flex-1 px-4 py-3 text-center text-lg tracking-[0.1em]',
                mono,
              )}
            />
            <Button type="submit" size="touch" disabled={typed.trim().length === 0}>
              {t('counter.check')}
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
