import { useState, type SyntheticEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Button } from '@/components/primitives/Button';
import { LocaleSwitcher } from '@/components/shell/LocaleSwitcher';
import { SiteFooter } from '@/components/shell/SiteFooter';
import { API_MODE } from '@/data/client';
import { DEMO_ACCOUNTS } from '@/data/mock/session';
import { PANEL_HOME, panelFor, useSessionStore } from '@/stores/session';

/**
 * Sign in.
 *
 * Two things about this screen are load-bearing rather than cosmetic:
 *
 *  1. THE USERNAME IS A `sAMAccountName`. Not an email. Active Directory has no
 *     `uid` and the login attribute is the account name, so the field says "work
 *     username" and the hint gives the shape. Labelling it "email" here would
 *     produce a support queue of people typing their address into a form that
 *     will never accept it.
 *
 *  2. ONE ERROR MESSAGE, for every failure. "No such user" versus "wrong
 *     password" tells an attacker which accounts exist — and against a directory
 *     that locks accounts out after a few attempts, it also tells them which
 *     accounts are worth locking. The server is careful about this; the client
 *     must not undo it by being helpful.
 */
export default function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const session = useSessionStore((s) => s.session);
  const restoring = useSessionStore((s) => s.restoring);
  const pending = useSessionStore((s) => s.pending);
  const error = useSessionStore((s) => s.error);
  const login = useSessionStore((s) => s.login);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  if (restoring) return <div className="min-h-dvh bg-desk" aria-busy="true" />;
  if (session) return <Navigate to={PANEL_HOME[panelFor(session.user.roles)]} replace />;

  async function onSubmit(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const ok = await login({ username, password });
    if (!ok) return;
    // Read from the store rather than from the resolved value: the store is what
    // every other screen will consult, and routing off a second source is how a
    // panel and a session end up disagreeing for one frame.
    const next = useSessionStore.getState().session;
    if (next) await navigate(PANEL_HOME[panelFor(next.user.roles)], { replace: true });
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-desk px-5 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/brand/kudora-icon-1024.svg"
              alt=""
              aria-hidden="true"
              width={30}
              height={30}
              className="rounded-[9px]"
            />
            <span className="text-3xl font-bold tracking-tight text-ink">{t('brand.name')}</span>
          </div>
          <LocaleSwitcher />
        </div>

        <div className="card p-6">
          <h1 className="text-4xl font-bold tracking-tight text-ink">{t('auth.title')}</h1>
          <p className="mt-1.5 max-w-[42ch] text-md text-muted">{t('auth.subtitle')}</p>

          <form onSubmit={(e) => void onSubmit(e)} className="mt-6 flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="label-caps">{t('auth.username')}</span>
              <input
                name="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                // 16px, and not for looks: iOS zooms the viewport on focus for
                // anything smaller, and a sign-in form that jumps on the first
                // tap is the worst first impression the app can make.
                className="field px-3.5 py-3 text-lg"
                placeholder={t('auth.usernamePlaceholder')}
                aria-describedby="username-hint"
              />
              <span id="username-hint" className="text-xs text-muted-2">
                {t('auth.usernameHint')}
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="label-caps">{t('auth.password')}</span>
              <input
                name="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                className="field px-3.5 py-3 text-lg"
              />
            </label>

            {/*
              `role="alert"` on an element that only exists when there is an
              error, so it is announced when it appears. The message never names
              which half was wrong.
            */}
            {error && (
              <p
                role="alert"
                className="rounded-card border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-md text-danger"
              >
                {t('auth.failed')}
              </p>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              block
              busy={pending}
              disabled={username.trim().length === 0 || password.length === 0}
            >
              {pending ? t('auth.signingIn') : t('auth.signIn')}
            </Button>
          </form>

          <p className="mt-4 border-t border-line-soft pt-4 text-xs text-muted-2">
            {t('auth.directoryNote')}
          </p>
        </div>

        {API_MODE !== 'http' && <DemoAccounts onPick={setUsername} />}

        <SiteFooter className="mt-8" />
      </div>
    </div>
  );
}

/**
 * Development only, and gated on the API mode rather than on `import.meta.env.DEV`.
 *
 * The distinction matters: a production BUILD pointed at the mock — which is what
 * a demo deployment is — still needs these, and a development build pointed at a
 * real directory must never show them. The condition that matters is which client
 * is wired up, so that is the condition used.
 */
function DemoAccounts({ onPick }: { onPick: (username: string) => void }) {
  const { t } = useTranslation();

  return (
    <div className="mt-4 rounded-card border border-dashed border-line-input px-4 py-3.5">
      <p className="label-caps">{t('auth.demoTitle')}</p>
      <p className="mt-1 text-xs text-muted-2">{t('auth.demoNote')}</p>
      {/*
        Each account names the PERSON behind it, not just the role. Two of them
        are ordinary employees who exist so features about two people can be
        tested with two people — sign in as one here and the other in a second
        tab, which works because the mock session is per-tab.
      */}
      <ul className="mt-2.5 flex flex-wrap gap-1.5">
        {DEMO_ACCOUNTS.map((account) => (
          <li key={account.username}>
            <button
              type="button"
              onClick={() => onPick(account.username)}
              className={cn(
                'pressable flex flex-col items-start rounded-card border border-line-input bg-surface px-3 py-1.5',
                'hover:border-accent',
              )}
            >
              <span className="text-sm font-semibold text-muted">{account.username}</span>
              <span className="text-2xs text-muted-3">{account.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
