import { Suspense, useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Sidebar } from '@/components/shell/Sidebar';
import { MobileBars } from '@/components/shell/MobileBars';
import { InstallPrompt } from '@/components/shell/InstallPrompt';
import { ReleaseNotes } from '@/components/shell/ReleaseNotes';
import { SiteFooter } from '@/components/shell/SiteFooter';
import { ToastViewport } from '@/components/primitives/Toast';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { ErrorBoundary, ErrorScreen } from './ErrorBoundary';
import { PANEL_NAV } from './panels';
import { useMe, useModeration } from '@/data/queries';
import { useUiStore } from '@/stores/ui';
import { PANEL_HOME, panelsFor, useSessionStore, type Panel } from '@/stores/session';

/**
 * The application shell, mounted once per panel.
 *
 * The four panels share this frame and differ in exactly one input: which
 * navigation goes into it. That is deliberate — the alternative, four shells,
 * is four places to fix a layout bug and four places for the café restriction to
 * be forgotten.
 *
 * The shell also owns the ENTITLEMENT check. A route tree cannot mount without
 * passing through here, so "can this person be in this panel" is answered once,
 * before any screen inside it renders and requests data it may not read.
 */
export function AppShell({ panel }: { panel: Panel }) {
  const { t } = useTranslation();
  const location = useLocation();
  const session = useSessionStore((s) => s.session);
  const restoring = useSessionStore((s) => s.restoring);

  const groups = PANEL_NAV[panel];

  /**
   * The tone is an app-wide setting, so it is synced once here rather than read
   * by every screen. `Providers` applies it — it owns i18n — but it sits above
   * the query client and cannot fetch it itself.
   */
  const moderation = useModeration();
  const setPlayful = useUiStore((s) => s.setPlayfulPersian);
  useEffect(() => {
    setPlayful(moderation.data?.playfulPersian === true);
  }, [moderation.data?.playfulPersian, setPlayful]);

  /**
   * `/me` is skipped entirely for café staff.
   *
   * Not fetched-and-hidden: the counter device must not hold a wallet in memory
   * at all, and the endpoint would 403 for a café-only principal in any case —
   * which would surface as an error boundary on the one screen that has to keep
   * working when everything else is broken.
   */
  const meQuery = useMe();
  const me = panel === 'cafe' ? undefined : meQuery.data;

  if (restoring) return <BootScreen />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;

  const allowed = panelsFor(session.user.roles);
  if (!allowed.includes(panel)) {
    const home = allowed[0] ?? 'employee';
    return <Navigate to={PANEL_HOME[home]} replace />;
  }

  /**
   * The mobile top bar names the current screen, matched by the longest `to`
   * that prefixes the path — so `/app/rewards` wins over `/app` without the nav
   * table having to carry an ordering.
   */
  const current = groups
    .flatMap((g) => g.items)
    .filter((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`))
    .sort((a, b) => b.to.length - a.to.length)[0];

  return (
    <div className="min-h-dvh bg-desk">
      <a href="#main" className="sr-only-focusable">
        {t('common.skipToContent')}
      </a>

      {/*
        THE IMPERSONATION BANNER, and it is not dismissible on purpose. The API
        note says why the web must render it: an admin who forgets they are
        acting as someone else is how support tickets get "fixed" by the wrong
        person. It sits above the frame, in warn, full-width — the one piece of
        chrome allowed to be louder than the content.
      */}
      {session.impersonatedBy && (
        <div
          role="alert"
          className="flex items-center justify-center gap-2 bg-warn px-4 py-2 text-md font-semibold text-on-accent"
        >
          {t('auth.impersonating', {
            name: session.user.displayName,
            admin: session.impersonatedBy.displayName,
          })}
        </div>
      )}

      {/*
        The app frame: a bounded sheet floating on the desk, which is what makes
        this read as an application rather than as a website. It stops at 1360px
        because a 236px sidebar next to a 2000px feed is not a layout anybody
        designed — it is what happens when nobody decides.
      */}
      {/*
        The frame grows with its content; the PAGE scrolls, nothing inside it.

        It used to be pinned to the viewport height with `main` as the only
        scroller, so a long feed scrolled inside a fixed box. That gave the app
        an inner scrollbar next to the browser's own and made the wall feel like
        a panel rather than a page. Now the frame takes the height of whatever is
        in it and the document scrolls — one scrollbar, at the edge of the window,
        where people expect it.

        What that costs is the sidebar footer: with no fixed height there is no
        bottom to pin it to, so on a long feed the nav scrolls away with the
        page. Sticky-with-a-max-height was tried and rejected — the employee
        panel's nav is taller than a 1000px window, so it grew its own scrollbar
        and put back what this removes.
      */}
      <div className="mx-auto flex min-h-dvh w-full max-w-[1360px] flex-col bg-bg md:my-6 md:min-h-[600px] md:rounded-wall md:border md:border-line-input md:shadow-frame">
        <InstallPrompt />

        <MobileBars
          panel={panel}
          groups={groups}
          me={me}
          title={current ? t(`nav.${current.key}`) : t('brand.name')}
        />

        {/*
          `overflow-hidden` is here for the CORNERS, not for scrolling.

          The frame is rounded; the sidebar inside it is a square block of
          `surface-alt`. Without clipping, that block paints straight through the
          top-left radius and the frame looks like it has one corner missing —
          which is exactly what happened when the height was unpinned and this
          class went with it. The row's height is auto, so nothing is clipped
          vertically and no scroller is created.

          TOP corners only, since the footer moved in below this row and now
          closes the bottom of the frame. Rounding all four would curve this
          row's bottom edge away from the straight rule directly beneath it.
        */}
        <div className="flex min-h-0 flex-1 md:overflow-hidden md:rounded-t-wall">
          <div className="hidden md:flex">
            <Sidebar panel={panel} groups={groups} me={me} />
          </div>

          <main
            id="main"
            // The tab-bar clearance lives here again: the footer is hidden below
            // `md`, so `main` is once more the lowest thing on a phone and the
            // last row of every screen would otherwise sit under the bar.
            className="min-w-0 flex-1 pb-24 md:pb-0"
          >
            <ErrorBoundary
              // Keyed on the path so navigating away from a broken screen clears
              // the boundary — otherwise one bad route poisons the whole panel
              // until a reload.
              key={location.pathname}
              fallback={(error, reset) => <ErrorScreen error={error} onRetry={reset} />}
            >
              <Suspense
                fallback={
                  <div className="page-shell max-w-2xl">
                    <FeedSkeleton count={3} />
                  </div>
                }
              >
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </main>
        </div>

        {/*
          The LAST ROW OF THE FRAME, and a sibling of the sidebar/content row
          rather than a child of `main`.

          Three placements have been tried and the distinction between them is
          the point. Inside `main` it was part of the page content, so it
          arrived under whatever the screen rendered and read as belonging to
          that screen. Outside the frame entirely it floated on the desk and no
          longer looked like part of the application at all. Here it is inside
          the box, below everything, and owned by the shell — which is what it
          describes: the app and its build, not the page.

          Full width of the frame, so it sits under the sidebar as well as the
          content and the whole box is closed off by one rule.
        */}
        {/*
          DESKTOP ONLY. On a phone the tab bar is fixed to the bottom of the
          viewport, so the footer sat in the few pixels above it — a lockup, a
          copyright and a build hash crushed against a navigation bar, competing
          with the one control that matters on that screen. None of it is
          information anybody needs on a phone, and the version is still on the
          desktop view for the bug reports that quote it.
          
          `hidden` rather than a conditional render: this is a layout decision
          about a viewport, and it belongs where the rest of them are.
        */}
        <div className="hidden border-t border-line-2 px-5 md:block md:rounded-b-wall">
          <SiteFooter className="border-t-0 pt-4 pb-4" />
        </div>
      </div>

      {/*
        Rendered by the SHELL so it is offered once wherever somebody happens to
        land, rather than on one screen they might never open. It is a Modal, so
        it traps focus and closes on Escape like every other one — a dialog
        nobody asked for has to be at least as easy to leave as one they did.
      */}
      <ReleaseNotes />

      <ToastViewport />
    </div>
  );
}

/**
 * Shown for the one round-trip it takes to exchange the refresh cookie.
 *
 * Deliberately almost empty. A skeleton of the app would be a lie about which
 * app is coming — the panel is not known yet — and a spinner for 200ms is worse
 * than nothing at all.
 */
function BootScreen() {
  return <div className="min-h-dvh bg-desk" aria-busy="true" />;
}
