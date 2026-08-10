import { useEffect, useRef, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MotionConfig } from 'motion/react';

import { initI18n, setPlayfulPersian } from '@/i18n';
import { applyDocumentChrome, useUiStore } from '@/stores/ui';
import { useSessionStore } from '@/stores/session';
import { usePrefersReducedMotion } from '@/lib/hooks';

function makeQueryClient(): QueryClient {
  return new QueryClient({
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
