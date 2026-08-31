import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MotionConfig } from 'motion/react';

import i18n from 'i18next';

import { ApiError } from '@/data/http/client';
import { initI18n, setPlayfulPersian } from '@/i18n';
import { toast } from '@/components/primitives/Toast';
import { applyDocumentChrome, useUiStore } from '@/stores/ui';
import { useSessionStore } from '@/stores/session';
import { usePrefersReducedMotion } from '@/lib/hooks';

/**
 * The message to show for a failed action.
 *
 * `ApiError` already carries what the server said — the transport pulls `code`
 * and `message` off the JSON body — so the API's own sentence is used verbatim
 * where there is one. Those sentences are written to be read by the person who
 * hit the rule ("That costs 500ᵏ but you have 340ᵏ left this month"), and
 * replacing them with a generic failure would throw away the only part of the
 * response that explains anything.
 *
 * A network failure has no server sentence, so it falls back to the translated
 * one.
 */
function messageFor(error: unknown): string {
  if (error instanceof ApiError && error.message.trim() !== '') return error.message;
  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return i18n.t('errors.loadFailed');
}

function makeQueryClient(): QueryClient {
  return new QueryClient({
    /**
     * EVERY FAILED MUTATION SAYS SO.
     *
     * There are 39 mutations and two of them defined an `onError`. The rest
     * rejected into react-query, which stored the error on the mutation and told
     * nobody: the button un-pressed itself and the screen carried on as though
     * nothing had been asked. Every server refusal — an allowance exceeded, a
     * forbidden word, a role somebody may not grant — was written carefully by
     * the API and then discarded by the client.
     *
     * `meta.handledLocally` opts out the handful that already toast, because
     * react-query calls this AND the mutation's own handler, and two toasts for
     * one failure is its own kind of broken.
     */
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.handledLocally === true) return;
        toast(messageFor(error), { tone: 'danger' });
      },
    }),
    defaultOptions: {
      queries: {
        // The feed is not a trading screen. Refetching on every window focus
        // makes an office app feel jumpy for no informational gain.
        refetchOnWindowFocus: false,
        retry: 2,
        staleTime: 15_000,
        gcTime: 5 * 60_000,
      },
      mutations: {
        // Coin-moving mutations are idempotent server-side (IdempotencyKey), but
        // a blind client retry on a send is still the wrong default: the user
        // should see the failure and decide.
        retry: 0,
      },
    },
  });
}

export function Providers({ children }: { children: ReactNode }) {
  const locale = useUiStore((s) => s.locale);
  const theme = useUiStore((s) => s.theme);
  const reduced = usePrefersReducedMotion();

  // One client per app instance, created lazily so React 19's StrictMode
  // double-invoke does not build two caches.
  const [queryClient] = useState(makeQueryClient);
  const [i18n] = useState(() => initI18n(locale));

  useEffect(() => {
    applyDocumentChrome(theme, locale);
  }, [theme, locale]);

  /**
   * The playful Persian overlay, driven by the admin toggle.
   *
   * Read through the query client rather than a hook so this stays outside the
   * render path of every screen — the tone is a property of the whole app, and
   * it changes about once a quarter.
   */
  const playful = useUiStore((s) => s.playfulPersian);
  useEffect(() => {
    setPlayfulPersian(playful && locale === 'fa');
  }, [playful, locale]);

  /**
   * The one session restore, fired before any route renders.
   *
   * It lives here rather than on `/` because most sessions do not start at `/` —
   * people bookmark the wall and the reward queue — and every one of those has to
   * get its refresh cookie exchanged too. Guarded on `restoring` so React 19's
   * StrictMode double-invoke does not send two, which would rotate the refresh
   * token twice and have the API revoke the family as replay.
   */
  const restore = useSessionStore((s) => s.restore);
  const restoring = useSessionStore((s) => s.restoring);
  const started = useRef(false);

  useEffect(() => {
    if (!restoring || started.current) return;
    started.current = true;
    void restore();
  }, [restoring, restore]);

  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        {/*
          One place decides that motion is reduced. Components still branch on
          it individually — because each of them owes a MEANINGFUL static
          fallback rather than just less movement — but nothing has to remember
          to disable a transition.
        */}
        <MotionConfig reducedMotion={reduced ? 'always' : 'user'}>{children}</MotionConfig>
      </I18nextProvider>
    </QueryClientProvider>
  );
}
