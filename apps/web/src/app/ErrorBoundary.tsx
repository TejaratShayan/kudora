import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isRouteErrorResponse, useNavigate, useRouteError } from 'react-router';

import { Button } from '@/components/primitives/Button';
import { EmptyState } from '@/components/primitives/EmptyState';

interface Props {
  children: ReactNode;
  /** Rendered instead of the default shell — used to keep the header alive. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * The class boundary. React still has no hook equivalent, and a render error
 * must not take the whole app to a blank page — particularly not a lazily
 * loaded route chunk that failed to download on a flaky office network.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Wire to the real reporter when one exists; until then, do not swallow it.
    console.error('[kudora] render error', error, info.componentStack);
  }

  private reset = (): void => this.setState({ error: null });

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.reset);
    return <ErrorScreen error={error} onRetry={this.reset} />;
  }
}

interface ErrorScreenProps {
  error: Error;
  onRetry: () => void;
}

/**
 * The visible half. Tone matters here: the copy says what still works and what
 * to do, and the stack trace is behind a `<details>` rather than in the user's
 * face — an employee who came to thank a colleague should not be shown a
 * component stack.
 */
export function ErrorScreen({ error, onRetry }: ErrorScreenProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="mx-auto max-w-2xl px-4 py-16">
      <EmptyState
        title={t('errors.boundaryTitle')}
        body={t('errors.boundaryBody')}
        actionLabel={t('errors.boundaryReload')}
        onAction={onRetry}
        secondaryLabel={t('errors.boundaryHome')}
        onSecondary={() => {
          onRetry();
          void navigate('/');
        }}
      />

      <details className="mt-6 rounded-card border border-border bg-sunken p-4">
        <summary className="cursor-pointer text-sm text-text-muted">
          {t('errors.boundaryDetails')}
        </summary>
        <pre className="mt-3 overflow-x-auto text-xs whitespace-pre-wrap text-text-faint">
          {error.stack ?? error.message}
        </pre>
      </details>
    </div>
  );
}

/**
 * React Router's own error element. Distinct from the class boundary above: it
 * catches loader/action failures and 404s, which have a different shape and a
 * different remedy.
 */
export function RouteErrorElement() {
  const { t } = useTranslation();
  const error = useRouteError();
  const navigate = useNavigate();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <EmptyState
          title={t('errors.notFoundTitle')}
          body={t('errors.notFoundBody')}
          actionLabel={t('errors.boundaryHome')}
          onAction={() => void navigate('/')}
        />
      </div>
    );
  }

  return (
    <ErrorScreen
      error={error instanceof Error ? error : new Error(String(error))}
      onRetry={() => window.location.reload()}
    />
  );
}

/** Query-level failure: smaller, inline, and retryable without a reload. */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-card border border-dashed border-border p-8 text-center">
      <p className="text-sm font-medium text-text">{t('errors.loadFailed')}</p>
      <p className="mt-1 text-sm text-text-muted">{t('errors.loadFailedBody')}</p>
      <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </div>
  );
}
