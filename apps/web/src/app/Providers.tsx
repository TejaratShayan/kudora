import { useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MotionConfig } from 'motion/react';

import { initI18n } from '@/i18n';
import { applyDocumentChrome, useUiStore } from '@/stores/ui';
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
