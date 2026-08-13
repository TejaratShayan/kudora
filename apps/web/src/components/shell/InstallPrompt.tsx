import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/primitives/Button';
import { NavIcon } from './NavIcon';

/**
 * The "add Kudora to your home screen" prompt.
 *
 * ── Why this is not just a button ────────────────────────────────────────────
 *
 * A browser will only install a PWA in response to a real user gesture, and it
 * decides for itself whether the app is eligible. `beforeinstallprompt` is how
 * it tells us: the event fires only when the manifest, the service worker and
 * the engagement heuristics are all satisfied. Holding onto that event and
 * calling `prompt()` later from a click is the only supported way to show the
 * native dialog — a button rendered unconditionally would do nothing on most
 * visits, which is worse than no button.
 *
 * ── Once, and never again if declined ────────────────────────────────────────
 *
 * A banner that returns on every visit is an advertisement. This one is
 * dismissible, the dismissal is remembered, and it never appears again on that
 * device — installing is a convenience, and a convenience that nags is not one.
 * It also stays out of the way until the person has actually used the app:
 * offering to install something somebody has looked at for four seconds asks
 * them to commit before they know what it is.
 *
 * ── iOS has no such event ────────────────────────────────────────────────────
 *
 * Safari never fires `beforeinstallprompt` and exposes no install API at all;
 * the only route is Share → Add to Home Screen, done by hand. So on iOS this
 * shows instructions instead of a button, and only when the app is not already
 * running standalone — telling somebody who has already installed it how to
 * install it is the most annoying possible version of this component.
 */

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISSED_KEY = 'kudora.install.dismissed';
/** Long enough to have read a screen; short enough to catch the first session. */
const APPEAR_AFTER_MS = 25_000;

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    // Safari's own flag, which predates the standard media query.
    ('standalone' in window.navigator && window.navigator.standalone === true)
  );
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

export function InstallPrompt() {
  const { t } = useTranslation();
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    if (localStorage.getItem(DISMISSED_KEY) !== null) return;

    const onBeforeInstall = (event: Event): void => {
      // Preventing the default stops Chrome's own mini-infobar, which we are
      // replacing with something that matches the app and can be dismissed.
      event.preventDefault();
      setDeferred(event as InstallEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    // iOS gets the instructions on a timer, since no event will ever arrive.
    const timer = isIos() ? window.setTimeout(() => setShowIosHint(true), APPEAR_AFTER_MS) : 0;

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      if (timer !== 0) window.clearTimeout(timer);
    };
  }, []);

  function dismiss(): void {
    localStorage.setItem(DISMISSED_KEY, new Date().toISOString());
    setDeferred(null);
    setShowIosHint(false);
  }

  async function install(): Promise<void> {
    if (deferred === null) return;
    await deferred.prompt();
    // Either outcome ends this banner: accepted means it is installed, and
    // dismissed means they were asked and said no.
    await deferred.userChoice;
    dismiss();
  }

  if (deferred === null && !showIosHint) return null;

  return (
    <div
      role="dialog"
      aria-labelledby="install-title"
      /* Above the tab bar, not over it: the bar is the way out of this screen
         and covering it to advertise an install would trap somebody. */
      className="fixed inset-x-3 bottom-20 z-40 rounded-sheet border border-line bg-surface p-4 shadow-sheet md:hidden"
    >
      <div className="flex items-start gap-3">
        <img src="/brand/kudora-icon-1024.svg" alt="" width={40} height={40} className="shrink-0 rounded-[10px]" />
        <div className="min-w-0 flex-1">
          <p id="install-title" className="text-md font-semibold text-ink">
            {t('install.title')}
          </p>
          <p className="mt-0.5 text-sm text-muted">
            {showIosHint ? t('install.iosBody') : t('install.body')}
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t('common.close')}
          className="pressable -m-1 shrink-0 rounded-control p-1 text-muted-3 hover:text-ink"
        >
          <NavIcon name="close" size={18} />
        </button>
      </div>

      {!showIosHint && (
        <Button className="mt-3" variant="primary" size="sm" block onClick={() => void install()}>
          {t('install.action')}
        </Button>
      )}
    </div>
  );
}
