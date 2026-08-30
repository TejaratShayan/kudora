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

---

## Emoji picker for the tag symbol field

**Asked for:** 2026-08-30

In the tag editor, `نماد` is a plain text input you type an emoji into. Clicking
it should open the emoji list and let you pick one.

### Where it is

[`LabelsPage.tsx:245`](apps/web/src/routes/labels/LabelsPage.tsx#L245) — a
`TextInput` bound to `draft.icon`, defaulting to `⭐`.

### Build it with the moderation picker, not beside it

This is the same control as the one wanted on the moderation screen, in a
different shape: **one** emoji, replacing a value, versus **many**, adding to a
set. Whichever gets built first should be a shared component in
`components/primitives/` taking a `multiple` or `value | values` distinction —
two hand-rolled emoji grids that drift apart is the predictable outcome of
building them a week apart.

The palette question from the moderation item does NOT apply here. A tag's icon
is free-form: any emoji is valid, nothing constrains it to a palette, and there
is no dead-end case to design around. So this one can be built as soon as a
picker exists — it is the moderation entry that is blocked on a decision, not
this one.

### Worth fixing while in there

`draft.icon` takes whatever is typed, with no `firstGrapheme` normalisation —
unlike the moderation input, which has it. Paste two emoji into the tag field
today and both are stored and rendered wherever the tag appears. A picker makes
that unreachable through the UI, but the input is also reachable by keyboard;
normalise on save rather than relying on the picker to be the only path in.

---

## The date field's year cannot be typed

**Reported:** 2026-08-30 — "تاریخ تولد فیلدهاش کار نمیکنه، من نمیتونم سال رو تغییر بدم"

### The bug

[`DateField.tsx:137`](apps/web/src/components/primitives/DateField.tsx#L137)

```ts
onChange={(event) => {
  const year = Number(event.target.value);
  // Ignore half-typed years rather than emitting a date in year 14.
  if (year >= yearFloor && year <= yearCeiling) emit({ ...parts, year });
}}
```

The input is **fully controlled** — `value={parts.year}`, and `parts` is derived
from the `value` prop, which only moves when `emit` fires. Every intermediate
state of typing a year is out of bounds: from `1405`, backspacing gives `140`,
which is below `yearFloor` of `1300`, so `emit` is skipped, so the prop never
changes, so React re-renders `1405` and the keystroke is undone. The same is
true of every shorter prefix.

The guard is right about not emitting year 14. It is wrong about what to do
instead: rejecting the keystroke rather than holding it. The field is therefore
only changeable with the spinner arrows, one year per click — and for a birthday
that is roughly thirty clicks from the default.

### The fix

Local draft state for the text, committed on blur (or when it parses in range),
instead of deriving the displayed string from the prop on every keystroke. Then
`140` can sit in the box unemitted while somebody finishes typing `1370`, and an
out-of-range value on blur snaps back to the last good one.

### Two more things visible in the same screenshot

- **"تاریخی انتخاب نشده" under a field showing 8 شهریور 1405.** When `value` is
  empty, `parts` falls back to `today` for display, so the control looks like it
  holds a date while the caption correctly says it does not. Either show an
  empty/placeholder state in the three inputs, or drop the caption — showing both
  at once is the control contradicting itself.
- **Defaulting a BIRTHDAY to today's year.** 1405 is the furthest possible
  starting point from any real birth year. `DateField` already takes `minYear` /
  `maxYear`; the birthday usage should pass a sensible default year too, or the
  first thing every single person does is fight the field that does not work.

---

## Make the settings stepper's number typeable

**Follows from:** the kudos step going from 25 to 1 on 2026-08-30

`Stepper` renders its value as a `<span>`, not an input
([`CataloguePage.tsx:498`](apps/web/src/routes/catalogue/CataloguePage.tsx#L498)),
so the two buttons are the only way to change any of these settings.

That was survivable at a step of 25 and is not at a step of 1. Taking
`allowance.monthlyAmount` from 500 to 1000 is now five hundred clicks. The
smaller step is right — a bound of 32 has to be reachable — but it only pays off
once the number can be typed.

### Shape

Value becomes an `<input type="text" inputMode="numeric">` with local draft
state, committed on blur or Enter, buttons unchanged. Note the same controlled-
input trap the date field fell into: hold the draft locally while it is being
typed rather than deriving it from the prop on every keystroke, or a
half-deleted number snaps back and the field cannot be edited at all.

Locale digits are the other catch — `formatKudos` and `formatNumber` render
Persian digits, and the input has to accept `۳۰` as well as `30`. Parse both;
`packages/shared` already has the digit handling.

### Where it lands

`Stepper` lives in `CataloguePage.tsx` and is imported by the settings screen.
It is a shared primitive in everything but location — move it to
`components/primitives/` as part of this.
