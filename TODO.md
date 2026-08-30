# TODO

Work that is agreed but not built. One heading per item, with enough detail that
picking it up does not mean rediscovering the problem.

---

## Move the site footer below the main frame

**Asked for:** 2026-08-30

The footer — company lockup, copyright, version — should sit **below** the main
rounded box, on the desk background, and should not appear inside pages.

### Where it is now

[`AppShell.tsx`](apps/web/src/app/AppShell.tsx) renders `<SiteFooter />` inside
`<main>`, after `<Outlet />`, wrapped in `page-shell pt-0 pb-6`. `main` is inside
the `max-w-[1360px] … md:rounded-wall` frame, so the footer is part of the page
content: it scrolls with the screen, sits on `bg-bg`, and is clipped by the
frame's corners.

The current comment there argues for exactly this placement — "the footer belongs
to the page content" — so it is a deliberate choice being reversed, not an
oversight. Replace that comment rather than leaving it contradicting the code.

### Where it should go

After the frame `<div>` closes, as a sibling of it, still inside the outer
`min-h-dvh` container so it sits on `bg-desk`.

### What has to be handled

- **Width and alignment.** The frame is `mx-auto max-w-[1360px]`; the footer
  needs the same, or it will not line up with the box above it.
- **Horizontal padding.** It currently inherits `page-shell`. On the desk it has
  none — pick a value that matches the frame's optical edge rather than sitting
  flush.
- **Contrast.** `border-t border-line-soft` and `text-muted-3` were chosen
  against `bg-bg`. On `bg-desk` both need re-checking in light AND dark; the
  top border may want dropping entirely once the frame's edge is above it.
- **Mobile.** Below `md` the frame has no margin or radius and the tab bar is
  `position: fixed`. `main` clears it with `pb-24 md:pb-0`; whatever ends up
  lowest on the page needs that clearance instead, or the footer hides under
  the bar.
- **Café panel.** Runs on a shared counter device — confirm the footer is wanted
  there at all before assuming it should render in every panel.

### Not in scope

`__APP_COMMIT__` is still never set at build time, so the commit hash beside the
version is always blank. Separate item; see below.

---

## Set `GIT_COMMIT` at build time

`vite.config.ts` reads it and nothing supplies it, so the footer's commit hash
has always been empty. Two lines in the web Dockerfile and the CI build args.
Leaving the version alone — that one works.
