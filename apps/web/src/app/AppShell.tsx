import { Suspense, lazy } from 'react';
import { Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Header } from '@/components/shell/Header';
import { ToastViewport } from '@/components/primitives/Toast';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { ErrorBoundary, ErrorScreen } from './ErrorBoundary';

/**
 * The composer is a modal, not a route, and it is reachable from every screen —
 * so it is mounted here and code-split, because most sessions never open it.
 */
const ComposerModal = lazy(() =>
  import('@/routes/composer/ComposerModal').then((m) => ({ default: m.ComposerModal })),
);

/**
 * The application shell.
 *
 * The header persists across routes; only the outlet is replaced, which is what
 * makes shared-layout transitions between routes possible (an avatar in the
 * feed and the same avatar on a profile are the same element, per DESIGN.md §5).
 *
 * The error boundary sits INSIDE the shell rather than around it: a route that
 * throws should not take the header, the wallet and the composer down with it.
 */
export function AppShell() {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <a href="#main" className="sr-only-focusable">
        {t('common.skipToContent')}
      </a>

      <Header />

      <main id="main" className="flex-1">
        <ErrorBoundary fallback={(error, reset) => <ErrorScreen error={error} onRetry={reset} />}>
          {/* Route chunks stream in behind a skeleton that matches the feed,
              never a spinner. */}
          <Suspense
            fallback={
              <div className="mx-auto max-w-2xl px-4 py-8">
                <FeedSkeleton count={3} />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>

      <Suspense fallback={null}>
        <ComposerModal />
      </Suspense>

      <ToastViewport />
    </div>
  );
}
