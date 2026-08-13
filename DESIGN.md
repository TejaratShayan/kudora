# Kudora — Design

Status: **current**. This describes the shipped system, rebuilt to
`design_handoff_kudora/` (the approved high-fidelity handoff). Tokens live in
`packages/shared/src/design-tokens.ts`; the Tailwind theme is generated from
them (`pnpm --filter @kudora/web theme:gen`), and nothing in the UI may
hardcode a colour, radius, duration or font size that is not a token.

Two earlier systems preceded this one — a marigold/sky "coins on graphite"
design, then a glassmorphism pass — and both are gone. Their one surviving
idea is the discipline: hue lives in one file, ratios are computed not
estimated, and every rule here is enforced by a test where a test can reach it.

---

## 0. The one-line thesis

> The message is the product. Everything on screen is either the sentence
> somebody wrote about a colleague, or scaffolding that must not compete
> with it.

This is why the wall message is the largest running text in the app (18/1.55),
why amounts are small and grey, and why the palette has exactly one working
colour.

---

## 1. Palette

A warm paper ground with a single purple accent, taken from the Kudora mark.

The mark is a purple ground, teal arms and a gold spark. **Purple** is what the
icon reads as at a glance, so it is what the interface is built from — and it is
the strongest of the three at 9.99:1 on white, legible as small text and usable
as a fill under a white label, which the old green needed two tokens to manage.
**Gold** is the `warn` family, unmodified in the dark scheme where it clears
8.12:1. **Teal is not in the palette at all**: it fails two rules this system
enforces (ink on it measures 5.06:1, where the decorative accent must stay under
4.5 so nobody can use it as a text ground), and a second working colour would
undo the one-accent discipline. Teal lives in the logo, and only there.

| Token | Value | Job |
|---|---|---|
| `desk` | `#efeae3` | the ground outside the app frame |
| `bg` | `#faf8f5` | app canvas |
| `surface` | `#ffffff` | cards, rows, panels |
| `surface-alt` | `#f4f0ea` | sidebar, mobile bars |
| `ink` / `ink-strong` | `#1f1c19` / `#241f1b` | text; the wall message |
| `muted` → `muted-3` | `#565048` → `#736a61` | the informational grey ramp |
| `muted-4` | `#8b8178` | **disabled text only** — below AA by design |
| `line*` | `#ebe4db` … | decorative hairlines |
| `line-input` | `#8f857a` | control boundaries — the one line that must clear 3:1 |
| `accent` | `#7b78c4` | the brand purple, light: borders, tints, fills, ≥24px figures |
| `accent-strong` | `#3b3a80` | the brand purple exactly — carries text, and takes white labels |
| `warn` | `#8a6420` | expiry, money-affecting flags, withheld results |
| `danger` | `#a8503c` | declines, invalid codes |

**Five values differ from the handoff, by measurement.** As delivered, the
handoff's `muted-2/3/4`, the brand green under 14px white labels, and the
input border all failed WCAG (worst: the input border at 1.44:1 against a
3:1 requirement). Each was shifted along its own hue until it clears the bar
for the job the handoff gives it. `design-tokens.test.ts` recomputes every
ratio on every run; the deliberate exemptions (`muted-4` below AA, `accent`
pinned below the small-text bar) are asserted as exemptions so promoting them
fails a test before it ships.

Tag colours and the eight avatar tints are token sets with the same property:
every foreground clears 4.5:1 on its own background, and the runtime looks
them up by slug/hash — no hex ever travels through a prop, so an admin cannot
configure an illegible label.

**Hard rule:** the only permitted foreground on a purple fill is white, and the
only purples that may be a fill under it are `accent-strong` and `accent-hover`.
There is no legible pairing with the light accent at small sizes; that is why
`accent-strong` exists.

## 2. Type

- **Figtree** (Latin UI) and **Vazirmatn** (Persian UI) — separate faces
  swapped on `<html lang>`, never merged into one stack. Both vendored, OFL,
  variable weights.
- **Persian is typeset differently, not merely translated.** Tracking is
  neutralised for the whole `lang="fa"` tree — Arabic-script letters join, so
  the negative tracking that flatters Latin display type crowds the connecting
  strokes and the dots under ب پ ت ث, and the positive tracking on caps labels
  opens gaps in words meant to be continuous. Leading goes to 1.75 on body copy
  and 1.85 on the wall message, because descenders on ج چ ح خ ی and the marks
  above and below sit outside the Latin envelope. `text-transform: uppercase`
  is a no-op in a caseless script, so the small caps label takes a size bump
  under `fa` instead of losing its emphasis silently.
- **JetBrains Mono** for every figure: amounts, balances, ranks, codes,
  timestamps. It has no Persian digits, so under `fa` the numeric face is
  Vazirmatn with `tnum` — the family is per-locale, the tabular figures are
  not (`numericFontClass()` is the only place this branches).
- Scale: the sizes the handoff was drawn at, 10.5px–34px, with two
  load-bearing entries — the wall message (18/1.55, 68ch measure) and the
  served café item (34/750, readable across a counter).
- Titles: 30/750 on the Wall and Counter (the two stared-at screens), 26/700
  elsewhere. Figtree is variable, so 750 is a real weight.

## 3. Materials

Paper. One card (`surface` on a `line` hairline, `0 1px 2px @ 4%`), one
wall-card variant (radius 16, lifts on hover — border firms, shadow to 7%),
one field style, which carries its own SIZE as well as its colours — 40px tall,
14px of inline padding — so a bare `field` is a complete control rather than an
unusable sliver that needs three more classes remembered at every call site.
Deviating is still allowed and the call site still wins; it just deviates from
something correct. (Focus: the border recolours to accent with a 3px glow — the
border change is the WCAG-compliant part, the glow is findability.) Depth comes from
the hairline and spacing; there is no elevation ladder and no glass.

**There is now a dark scheme.** It was a documented non-goal for months — the
handoff is a single light design and says its colours are final — and was then
asked for, so it exists and is built to the same standard rather than by
lightening the light values. `design-tokens.test.ts` runs the entire contrast
contract twice, once per palette, including the deliberate exemptions.

It is a **near-neutral slate**, not a warm dark. The first version carried the
paper theme's ochre cast into the dark on the reasoning that it would read as
the same product with the lights off; in practice a warm dark reads as dimmed
paper — muddy, closer to a screenshot at low brightness than to a dark
interface. The replacement sits at a very low saturation around hue 220, which
recedes, and leaves the single green as the only colour on screen doing work.

Two tokens invert and only two. `on-accent` becomes dark, because the fill it
sits on is a light green in dark mode. And `accent` gets DARKER while every
other token gets lighter: it is the 3:1 decorative token whose job is to sit
between 3 and 4.5 against its own ground, and against a dark ground that means
a deeper green. A brighter one would quietly become text-legible while carrying
a comment saying it is not.

**The palette was never the hard part.** The first dark build looked
half-finished because the layer around it — scrims, skeletons, disabled fills,
placeholders, every shadow and the focus ring — is generated separately from the
palette and had no dark counterpart at all. A disabled button rendering in
near-white on a dark page was the most visible version of that, since it read as
the primary action rather than an inert one. Those now have dark values too, and
the shadows are rebuilt rather than re-tinted: every light shadow is a wash of
the ink colour, which on a dark ground is lighter than what it falls on and
therefore invisible.

The scheme is chosen by `data-theme` on `<html>` (explicit, wins always) or
`prefers-color-scheme` (only when nothing is set), guarded so that choosing
light on a dark machine keeps light — the classic "the toggle does nothing at
night" bug. The switcher offers three options rather than two, because a
two-state control cannot answer what it should show before anybody touches it.

The segmented control is a sunken track with the active segment lifted out as a
white chip. The track has its OWN token rather than reusing `surface-alt`: the
sidebar is already `surface-alt`, so pointing the groove at it erases the groove
and the segments read as three loose buttons. The prototype's `#e3ddd4` track
exists only in its dev toolbar and does not ship.

All three sidebar switchers — panel, language, theme — are full-width with
equal segments. They sit directly under one another, and three stacked controls
of three different widths read as an accident rather than a set.

**Nothing inside the app scrolls; the page does.** The frame was once pinned to
the viewport height with `main` as the only scroller, which put an inner
scrollbar beside the browser's own and made the wall feel like a panel rather
than a page. The frame now takes the height of its content. The cost is stated
rather than hidden: with no fixed height there is no bottom to pin the sidebar
footer to, so on a long feed the sidebar scrolls away with the page. Sticky with
a max-height was tried and rejected — the employee nav is taller than a 1000px
window, so it grew exactly the scrollbar this removes.

## 4. Structure

Four role panels at four URL trees, each with its own navigation, guarded once
in the shell:

| Panel | Tree | Lands on |
|---|---|---|
| Employee | `/app` | the Wall |
| HR | `/hr` | reward queue |
| Administrator | `/admin` | settings, plus a **Configure** group (labels, catalogue, suppliers, surveys, allowances, moderation, access) |
| Café staff | `/counter` | the counter, plus its own wallet and history |

The café restriction is structural rather than a matter of care: `/me` is never
fetched for that panel, and `VoucherLookup` — the shape the scanner consumes —
carries no balance, no user id, no department. Roles resolve to panels in
`stores/session.ts`; `CAFE_OPERATOR` is checked last because it is a
restriction, not a promotion.

That tree grew from one screen to three when the café gained a wallet, and the
constraint was kept rather than dropped. The two new screens show the
**supplier's** own money and its own sales — never an employee balance — the
bank account arrives from the server already masked, and the scanner stays the
index route so a shared counter device idles on the screen it exists for.

The wall has three directions (Notes / Ledger / Board) — three readings of the
same feed, switchable, all sharing one rule: the amount is small and quiet.

## 5. Motion

Little, and all of it state-change made legible: 280ms screen enter (6px
rise), 180ms card hover, 110ms press (scale 0.985 — compression, not
displacement), a 0.8s scanner ring, and the Servatjoo emoji rain (one-shot,
compositor-only, `pointer-events: none`). Under `prefers-reduced-motion`
everything is cut except two exemptions that carry information: the scanner
ring (it reports the reader is alive) and the emoji rain's replacement — a
static line naming who sent what, because deleting the animation must not
delete the message.

## 6. Both languages, one register each

Persian and English are both first-class, and **English is the default** — a
first visit lands in English and in the light scheme, with both switches one
click away in the sidebar. That is a deployment choice, not a statement about
which language matters: the Persian table is complete and the i18n test asserts
that `fa` covers every `en` key. Light is the default for the same kind of
reason — `system` is offered as the middle option, but somebody opening this for
the first time on a machine set to dark should see the design as approved.

RTL is `dir` on `<html>` plus
logical properties everywhere — there is no `[dir=rtl]` sheet. Persian digits
come from Intl (`fa-IR`), dates from the Persian calendar, and `{{count}}`
placeholders route through `number` formatting so a Persian sentence never
carries Latin digits.

**The allowance month is the Jalali month.** `AllowancePeriod.year`/`.month`
were Gregorian, so the giving allowance reset on the 1st of January, February
and so on — a "month" that begins and ends mid-Mordad for everybody using it.
They are now Shamsi, opening at midnight in Tehran and closing exactly where the
next opens, with the year rolling over at Nowruz rather than on 1 January. The
columns are integers, so this was a change of meaning, not of schema.

Two functions count days and they count differently, on purpose: the wallet's
"days left" EXCLUDES today (on 20 Mordad it says 11, because the 21st to the
31st are what is left to act in), while proration INCLUDES the joining day (a
joiner on the 20th gets 12/31, because they can give on the 20th).

The Persian table is written in one consistent polite register. A **playful
overlay** (`fa-playful.ts`) can be switched on by an administrator: informal
voice, greetings and empty states only. It is a partial resource-bundle merge
over a `structuredClone` of the sober table, and it deliberately never touches
a rule, a warning, a money notice or the survey privacy promise — a company
that jokes in the same breath as a promise has told people not to believe it.

## 7. Enforcement

What keeps this document honest:

- `packages/shared/src/design-tokens.test.ts` — every contrast ratio,
  including the deliberate failures, recomputed per run
- `apps/web/scripts/generate-theme.ts` + `theme:check` — the CSS theme cannot
  drift from the tokens; the generated file is committed and CI fails if stale
- `packages/shared/src/rules/forbidden-words.test.ts` — the moderation
  matcher's whole-word and Persian-boundary behaviour
- the i18n test — `fa` covers every `en` key exactly, and every placeholder
  survives translation

What is deliberately *not* enforced anywhere: taste. Where the handoff and
accessibility conflicted, accessibility won and the deviation is documented at
the token. Where the handoff was silent (notifications, access admin,
moderation), the new screens follow its vocabulary rather than inventing one.
