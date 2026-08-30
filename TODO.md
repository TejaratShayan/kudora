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

---

## Rename "Servatjoo mode" to "Emoji throw mode"

**Asked for:** 2026-08-30

`مود ثروتجو` should read `مود پرتاب ایموجی`. English follows: "Emoji throw mode".

### Scope: display strings only

Five keys in each of [`fa.ts`](apps/web/src/i18n/fa.ts) and
[`en.ts`](apps/web/src/i18n/en.ts) — `servatjoo`, `servatjooOn`, `servatjooOff`,
and the matching pair in `fa-playful.ts`. `servatjooToggle` and `servatjooHint`
already describe throwing emoji and need no change.

### Leave the identifier alone

`servatjoo` is also the KEY, not just the label: the setting is stored as
`moderation.servatjooEnabled` in the `Setting` table, and the name runs through
`types.ts`, both http and mock clients, `WallPage`, `ProfilePage` and the
`servatjoo.*` translation namespace. Renaming those is a data migration for a
word nobody sees. Rename what is displayed; leave the code word as the codename
it is, and add a one-line comment at the `Setting` key saying the two differ so
the next person does not "fix" the mismatch.

---

## Emoji picker for the forbidden list

**Asked for:** 2026-08-30

On the moderation screen, `افزودن ایموجی` is a bare text input you paste a
character into. It should open a browsable list of emoji, with add and remove
done from that list.

### Where it is

[`ModerationPage.tsx:210`](apps/web/src/routes/moderation/ModerationPage.tsx#L210)
— a `TextInput` plus an Add button, then a row of removable pills below.

### DECIDE THIS FIRST — what is the list of?

The palette people actually throw from is **eight hardcoded emoji** in a local
const inside a component:

```ts
// ProfilePage.tsx:152
const PALETTE = ['🎉', '👏', '🔥', '💚', '⭐', '☕', '🌱', '🏆'];
```

`forbiddenEmojis` is subtracted from that list. So today an admin can type 😈,
have it accepted, see it appear as a pill, and have it do **nothing at all** —
it was never in the palette to be removed from. The screen already looks like it
worked. A full-emoji picker makes that dead end much easier to reach, and much
more confusing when it is.

Two coherent answers, and they are different features:

1. **Pick from the palette.** The picker shows those eight, allowed ones
   highlighted. Honest about what the control does, and every choice has an
   effect. Small. Does not need a full emoji dataset.
2. **Make the palette itself editable.** The admin composes the palette from all
   emoji and `forbiddenEmojis` stops existing. This is probably what was actually
   wanted — "add and remove from a list" describes composing a set, not
   subtracting from a hidden one. Bigger: a new setting, a migration from the
   current `forbiddenEmojis`, and `PALETTE` moves out of the component and into
   `packages/shared`.

Do not start until this is settled — the two produce different data models.

### If a full picker is wanted

- Emoji data needs a source. A hand-kept list goes stale; a library is a
  dependency (`emoji-picker-element` and friends are ~50–200KB). Check what it
  costs on the wall's bundle before committing to one.
- Must render right in RTL and be keyboard-navigable — it is an admin tool, not
  a chat toy.
- Skin-tone variants and ZWJ sequences are the usual trap. `firstGrapheme` is
  already used on the current input for exactly that reason; whatever the picker
  emits has to go through the same normalisation or "👍" and "👍🏽" become two
  different entries that look identical in the pill row.
