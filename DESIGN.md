# Kudora — Design Plan

Status: **approved** (§7 deliverable). Tokens below are now binding on all UI work.

This document is the design source of truth. Tokens defined here become
`packages/shared/src/design-tokens.ts` and the Tailwind theme extension; nothing in
the UI may hardcode a colour, radius, duration, or font size that is not listed here.

---

## 0. The one-line thesis

> Kudos are countable, physical, and perishable. The interface should make you feel
> that you are **holding something that will melt if you don't hand it over.**

Everything below is downstream of that sentence. It is also why the signature element
is the allowance meter and not the relationship graph.

---

## 1. Palette

**Graphite.** Revised twice. §1.1 records what came before and why each went.

Near-monochrome by design. The neutrals are almost chroma-free and the three
accents are *desaturated* — brass rather than amber, steel rather than sky, clay
rather than coral.

The reasoning is not taste. In a product where two colours carry a specific
meaning, every other saturated pixel competes with them: a quiet ground is what
makes an accent legible AS an accent. It is also the difference between a tool
somebody sits in for six hours and a page they look at once.

**Marigold is always the giving wallet. Sky is always the earned wallet.** They
also differ in SHAPE — coins versus a bar — which is what carries the
distinction in greyscale, and what lets the hues be this quiet without the
meaning going with them.

| Token | Hex | Role |
|---|---|---|
| `ink` | `#0D1013` | Dark canvas; primary text on light |
| `slate` | `#171B1F` | Dark surface (cards, sheets) |
| `slate-2` | `#272C33` | Dark raised surface, borders, muted text on light |
| `marigold` | `#C89434` | **Giving allowance**, coins, primary action — brass |
| `sky` | `#5E9BBE` | **Earned balance**, success, affordability — steel |
| `coral` | `#B87A78` | People, reactions, celebration, streaks — clay |
| `paper` | `#FCFCFD` | Light canvas |
| `paper-2` | `#F0F2F4` | Light sunken surface |

Text-safe dark variants for use on light surfaces (accents at full chroma are for
fills and large type only):

| Token | Hex | Contrast on `paper` / `paper-2` |
|---|---|---|
| `marigold-ink` | `#7A5210` | 6.73 / 6.15 — AA |
| `sky-ink` | `#1F5878` | 7.52 / 6.87 — AAA / AA |
| `coral-ink` | `#8E3A38` | 7.28 / 6.65 — AAA / AA |

Verified ratios (computed for THESE hexes, not carried over):

```
18.61 AAA  ink       on paper      7.03 AAA  ink      on marigold
16.89 AAA  paper     on slate      6.38 AA   marigold on slate
13.71 AAA  slate-2   on paper      6.28 AA   sky      on ink
 5.54 AA   coral     on ink        5.02 AA   coral    on slate
```

**Rule: never put white on marigold.** Marigold fills always carry `ink` text
(7.03). White on brass measures **2.71** — desaturating did not retire the rule,
it made it sharper, because brass is darker than the amber it replaced. Enforced
by `theme/marigold.test.ts`, which greps the tree, not by memory.

### Dark mode is designed, not inverted

Light mode: `paper` canvas, white cards, a shallow neutral shadow, accents at
`*-ink` strength for text.
Dark mode: `ink` canvas, `slate` cards, **no cast shadows** — elevation is a 1px
`rgba(255,255,255,0.06)` top inner border — and accents at full chroma because
they finally have the ground for it.

### 1.1 What the old palettes were, and why they changed

**Slate & Sky** (the second) was cool-neutral with vivid accents: `ink #0E1116`,
`slate #181D26`, `marigold #F5A524`, `sky #38A3F1`, `coral #FF6B6B`,
`paper #F7F9FC`. It was replaced because the accents were too loud for a tool:
"formal and minimal" and "three saturated accents over a coloured ground" cannot
both be true. The hues and their roles survived; only the chroma changed.

The first palette was warm: `ink #160F1E`, `plum #2A1B3D`, `plum-2 #3D2A55`,
`marigold #F2A93B`, `jade #3FBF9F` (earned), `blush #F2789F` (people), `paper #FBF7F4`.
It was derived from a scene — "a late evening in an office where someone is still
helping someone else" — and it read well on its own terms.

It was replaced on the product owner's call, and two things fell out of doing it
properly rather than swapping hexes:

- **`jade` and `plum` had to be RENAMED, not just re-valued.** A token called `jade`
  holding `#38A3F1` is a landmine — the next person reads the name, not the hex.
  `jade → sky`, `blush → coral`, `plum → slate`. `marigold`, `paper` and `ink` kept
  their names because those names are still true of the new values.
- **The light-mode shadows and the modal scrim were silently wrong.** They are literal
  `rgba()` — a box-shadow list needs a per-layer alpha, so they cannot be `color-mix`
  of a palette var — which makes them the only place in the theme where palette values
  are *copied*. They still held the old warm ink and plum, so every card in light mode
  would have cast a faintly purple shadow onto a cool blue-grey canvas. Re-derived by
  hand; flagged in the token file so the next repalette does not miss them.

---

## 2. Typography

| Use | Latin | Persian | Notes |
|---|---|---|---|
| Display | **Fraunces** (var: `opsz`, `wght`, `SOFT`, `WONK`) | **Morabba** | ≥ 28px only |
| Body / UI | **Vazirmatn** (variable) | **Vazirmatn** | one family, both scripts |
| Tabular figures | **IBM Plex Mono** | Vazirmatn `tnum` | ledger, ranks, balances |

The considered choice here is **Vazirmatn for body in both locales.** The usual
approach — Inter for English, a Persian face bolted on — produces different x-heights,
different vertical rhythm, and a visible reflow when you switch language. Vazirmatn's
Latin and Persian are metrically designed together, so the Persian build of Kudora is
the same design rather than a translation of it. Fraunces earns its place by being
warm and slightly irregular (`SOFT` up, `WONK` on for the podium) — a thank-you note,
not a quarterly report — and it is used on perhaps six surfaces total.

Type scale (base 16, ~1.2, tightening at the top):

```
xs   12/16   labels, meta, timestamps
sm   14/20   secondary text, table cells
base 16/26   message body — the most important size in the app
lg   18/28   card lead, drawer titles
xl   22/30   section headings
2xl  28/34   page titles                     ← display face starts here
3xl  36/40   wallet balances, podium names
4xl  48/50   year-in-review, TV mode
5xl  64/62   podium #1, TV mode headline
```

Message text is set at `base/26` — generous leading, max 68ch. It is never truncated
in the feed below 4 lines. **The message is the product**; if a layout tension arises
between the message and a number, the number loses.

---

## 3. Signature element — the Coin Column

> Not a progress bar. A **countable stack of minted coins that visibly leaves you.**

A 500ᵏ allowance renders as **20 discrete coins of 25ᵏ**, stacked vertically. Discrete,
not continuous, because "I have 14 coins left" is a thought a person can have and
"I have 68% of my budget" is not.

```
 composer (interactive, 120px)     sidebar (ambient, 40px)   profile (with period ring)
        ╭──────────╮                    ╭────╮                    ╭─╮ ◜◝
        │ ◎◎◎◎◎    │ ← held (lifting)   │ ▤  │                 ◜  │▤│  ◝  6 days left
        │ ▤▤▤▤▤▤▤▤ │                    │ ▤  │                 │  │▤│  │
        │ ▤▤▤▤▤▤▤▤ │   340ᵏ             │ ▤  │  340ᵏ           ◟  │▤│ ◞   340ᵏ
        ╰──────────╯                    ╰────╯                    ╰─╯
```

Behaviour:

1. **Idle** — coins sit stacked, minted edge catching a slow marigold specular sweep
   (8s loop, pauses off-screen, disabled under reduced-motion).
2. **Choosing an amount** — coins *detach from the top of the stack* and rise into a
   held cluster above it. Dragging the slider lifts and drops coins one at a time with
   a spring. You are physically picking coins up.
3. **Send** — held coins arc along a quadratic path to the recipient's avatar (in
   reading direction: right in LTR, **left in RTL**), the recipient card pulses sky,
   confetti fires once from the impact point. ~900ms, one moment, then stillness.
4. **Overdraft** — the stack refuses: coins snap back with a short damped shake, and
   the meter reads `340ᵏ available` in `coral-ink`. No red, no error dialog.
5. **Month end** — remaining coins **dissolve upward and fade** on the period-close
   screen. This is the only place in the app where something is taken away with
   animation, and it is deliberate: it makes "use it or lose it" felt rather than read.

Reduced-motion fallback is not "no animation" — it is a **static split stack**: held
coins are drawn separated from the remainder with a labelled gap, and counts
cross-fade. The information the motion carried survives; only the motion goes.

Everything around the Coin Column stays quiet: flat cards, one accent per screen,
no competing animation within 200px of it.

---

## 4. Layouts

### Wall of Gratitude (`/`)
Two-column: a persistent left rail (ambient coin column + filters), an infinite feed
centre-right. Feed and mosaic are the same data at two densities.

```
┌────────────┬──────────────────────────────────────────────┬───────────┐
│  ▤ 340ᵏ    │  [ Feed | Mosaic ]        filters ▾   ⌘K    │  Nudges   │
│  6 days    │ ┌──────────────────────────────────────────┐ │ ┌───────┐ │
│            │ │ (A)→(B)   Sara → Nima          25ᵏ  2h   │ │ │You    │ │
│  Filters   │ │                                          │ │ │have   │ │
│  ○ Company │ │ "Stayed on the call until the customer   │ │ │340ᵏ & │ │
│  ○ My team │ │  was actually unblocked, not until the   │ │ │6 days │ │
│  ○ Dept    │ │  ticket was closed."                     │ │ │[Give] │ │
│  ○ Mentions│ │                                          │ │ └───────┘ │
│            │ │ #Ownership  #CustomerObsession           │ │  Birthdays│
│  Tags      │ │ 🎉12 👏4  ·  3 comments                  │ │  Anniv.   │
│  [chips]   │ └──────────────────────────────────────────┘ │           │
└────────────┴──────────────────────────────────────────────┴───────────┘
```

The card leads with **the message**, not the amount. Amount is `sm` tabular, top-right,
deliberately unemphatic. Sender→receiver avatars overlap by 8px with a marigold
connector — the visual atom of the whole product.

### Composer (modal, `G` / `⌘K`)
Two panes: compose left, live preview right. The preview is the *actual feed card
component*, not a mock.

```
┌─────────────────────────────────────────────────────────────┐
│  Give Kudos                                            [✕]  │
├──────────────────────────────┬──────────────────────────────┤
│ To  [Nima ✕][Sara ✕] search… │   Preview                    │
│ Recent: (A)(B)(C)(D)         │  ┌────────────────────────┐  │
│                              │  │ (You)→(Nima)     25ᵏ   │  │
│ Amount  ╭────╮               │  │ "…"                    │  │
│  ◎◎     │◎◎◎◎│ (10)(25)(50) │  │ #Ownership             │  │
│  ▤▤▤▤▤▤ │▤▤▤▤│ ├──●───┤ 25ᵏ │  └────────────────────────┘  │
│         ╰────╯   340→315ᵏ    │   ×2 recipients = 50ᵏ        │
│ Tags  #Ownership #Craft +    │                              │
│ Message ───────────────────  │   [ Send Kudos ]             │
│ "What did they actually do?" │                              │
│                     124/500  │                              │
└──────────────────────────────┴──────────────────────────────┘
```

### Leaderboard
Podium (Fraunces `WONK` on, staggered rise 2→1→3), then a virtualized table with the
current user's row **pinned to the bottom edge** when out of range.

```
        ╭───╮                    Most Appreciated ▾   This season ▾   Company ▾
   ╭───╮│ 1 │╭───╮
   │ 2 ││(A)││ 3 │      # │ person      │ tags mix        │ earned │ Δ
   │(B)││   ││(C)│      4 │ (D) Roya    │ ▓▓▓░░           │ 1,240ᵏ │ ▲3
   ╰───╯╰───╯╰───╯      5 │ (E) Kian    │ ▓▓░░░           │ 1,180ᵏ │ ▼1
                        ─────────────────────────────────────────────
                       12 │ (You) Amin  │ ▓▓▓▓░           │   860ᵏ │ ▲2   ← pinned
```

### Recognition explorer (`/explorer`)
Table / timeline / **graph**. The graph is the payoff but stays visually quiet — slate
canvas, marigold edges, node size = earned, edge weight = coins. Hovering a node dims
everything else to 15% and lights its connections.

```
┌ [Table] [Timeline] [Graph] ─────────── filters (deep-linked ?sender=&tag=) ─ [CSV] ┐
│                          (Nima)                                                    │
│                         ╱   │  ╲            hover: Nima                            │
│                    (Sara)  (Roya)—(Kian)    earned 1,240ᵏ · 18 people · #Ownership │
│                        ╲    │    ╱                                                 │
│                          (Amin)                                                    │
└────────────────────────────────────────────────────────────────────────────────────┘
```

### Rewards, Profile, Admin
Rewards: 3-up card grid, "affordable now" as a sky filter toggle; detail in a right
drawer, never a page change. Profile: wallet header (both balances, distinct shapes),
tag radar, badge shelf with progress rings, history below. Admin: a genuinely
different skin — denser, `paper-2` canvas, tabular everywhere, no display face, no
celebration motion. Admin is a tool; the employee app is a place.

---

## 5. Motion

| Token | Spec | Used for |
|---|---|---|
| `spring.card` | stiffness 260, damping 26 | card entrance, hover lift |
| `spring.coin` | stiffness 420, damping 30 | coin lift/drop |
| `ease.out` | `cubic-bezier(.16,1,.3,1)` 240ms | drawers, modals |
| `stagger.list` | 40ms, cap 8 items | feed, podium, table rows |
| `count.up` | 600ms, ease-out, tabular | every number, always |

Rules: shared-layout transitions between routes (avatar in feed → avatar on profile
is the *same element*), never a blanket fade. `AnimatePresence` on removal. Skeletons
that match final layout, never spinners. Optimistic reactions/comments/sends.

`prefers-reduced-motion` is a first-class branch with a **meaningful static fallback**
for each: coin flight → instant balance update + toast; podium rise → rendered in
place; count-up → final value; confetti → a single static sky check; feed insert →
appears with a 1s marigold left-border marker instead of sliding.

---

## 6. RTL

Logical properties only (`margin-inline-start`, `inset-inline`) — no `[dir=rtl]`
override sheet. Direction-aware: coin flight, movement arrows, progress fills, and the
sender→receiver connector all follow reading order. **Not** mirrored: clocks, charts
with a time axis, media controls, the relationship graph. Numerals follow locale
(`fa` → Persian digits) but tabular alignment is preserved in both. Persian is
tested as a first-class locale in Playwright, not smoke-tested.

---

## 7. Critique of this plan — and what changed

Written before code, as §7 requires. What I rejected and why:

- **Rejected: indigo/violet + white cards.** The 2024 SaaS default. Slate is adjacent
  but pulls red not blue, and pairing it with marigold rather than a cool accent moves
  it out of fintech territory. Checked against the three banned looks — no cream, no
  serif-on-cream, no acid green, no hairline broadsheet.
- **Rejected: the flip-card as signature.** It hides the message behind an
  interaction, which directly contradicts the brief's own principle that the message
  matters more than the number. Cut.
- **Rejected: the relationship graph as signature.** It is beautiful but lives on a
  page most employees visit twice a year. A signature element should sit in the daily
  loop. The graph stays excellent, but as the explorer's payoff, not the app's face.
- **Revised: the allowance meter.** First pass was a continuous draining bar — i.e. a
  progress bar with a coin texture, which is exactly the generic default the brief
  warns about. Changed to discrete countable coins, which additionally dramatizes
  non-rollover at period close.
- **Revised: accent contrast.** First-pass marigold-on-paper measured 3.54 (AA-large
  only) and white-on-marigold 3.77 — both would have shipped as real a11y bugs.
  Darkened to `#8F5510` and made ink-on-marigold the only permitted fill pairing.
- **Revised: font pairing.** First pass was Inter + Noto Sans Arabic, which would make
  the Persian build feel like a port. Vazirmatn across both scripts fixes it.
- **Remaining risk:** three families plus two Persian display faces is a lot of font
  payload. Mitigation: variable fonts, subset per locale, `size-adjust` fallbacks, and
  Fraunces/Morabba loaded only on routes that use display type. If the budget is
  breached at milestone 4, Fraunces is the first thing cut — not Vazirmatn.

---

## 8. Materials

Added after §1–§7 shipped, then cut back hard. This section defines what the
surfaces are **made of**, which §1 left open.

### 8.0 The thesis

> **Glass only where there is content behind it to blur.** Everywhere else:
> a hairline, a fill, and space.

A blur exists to push a real backdrop out of focus so text can sit in front of
it. The header does that — the feed scrolls underneath. A sheet does that. A
**card does not**: behind a card is the canvas, and blurring a flat colour
returns that same flat colour at the cost of a compositor layer per element.

| Material | Where |
|---|---|
| **Glass** | header, modal sheets, popovers, toasts — and nothing else |
| **Flat** | every card, table, rail, chip and control |
| **Field** | inputs — a sunken fill and a border |

Depth comes from the border and the spacing, not from shadows pretending the
screen has a light source.

### 8.1 Interaction

`pressable` — 110ms, `scale(0.985)`. That is the whole of the press feedback.
`liftable` — a card firms up its BORDER on hover rather than rising: same
information, without moving the thing the pointer is aimed at.

Everything §5 already specified — coin flight, count-up, stagger, the podium
rise, the reduced-motion fallbacks — is unchanged. What went is decoration that
carried no information.

### 8.2 Layout frame

Routes had invented five different content frames (`max-w-2xl` through a bare
`1440px`, each with its own padding). The **measure** still varies by route and
should — a profile is a reading column, an admin table wants width — but the
**rhythm** is one utility, `page-shell`, so the content edge lands in the same
place on every screen. Admin is `max-w-7xl`: tabular data needs width, and §4
already calls admin a denser, different skin.

### 8.3 What was removed, and why

This section previously defined eleven utilities — glass in three weights,
neumorphic `relief`, `relief-pressed`, `relief-well`, `embossed`,
`embossed-pressed`, a pointer-tracked specular `sheen`, and a drifting
three-colour `aurora` field — plus a runtime probe that measured whether the
machine could afford blurred cards. It now defines five utilities and no probe.

- **The aurora went first.** Its only job was to give CARDS something to
  refract — i.e. to manufacture a backdrop so the blur would have work to do.
  That is decoration justifying decoration. Removing it removed the reason for
  everything else.
- **Relief went with it.** Its dual shadows were doing the job a 1px border
  already does, less legibly at high zoom and not at all under `forced-colors`.
  The accessible version of neumorphism is a bordered control with a soft
  shadow on top, and at that point the shadow is not carrying anything.
- **The sheen went.** A specular highlight that follows the cursor is the
  single most decorative thing in a design brief that asks for *formal*.
- **The glass tier probe went, because it was solving a problem that no longer
  exists.** With cards flat, the only blurred surfaces are the header and a
  sheet: bounded, always affordable, no need to measure the device.

### 8.4 Kept from the removed work

Three findings outlived the code that produced them:

- **Never hand-write `-webkit-backdrop-filter`.** Tailwind 4 runs Lightning CSS,
  which generates prefixes from the standard property — supply both and it drops
  the standard one and emits only the `-webkit-` version. Chrome accepts the
  alias so it looks correct; **Firefox supports the standard property and not the
  alias**, so it silently fell through to an unblurred translucent panel over
  live content — the exact unreadable outcome the `@supports` fallback exists to
  prevent, and one it cannot catch, because the feature query it tests *passes*
  in Firefox.
- **`box-shadow: none` is not valid inside a list.** `--shadow-card: none` in
  dark mode made `inset …, none` a parse error, so the whole declaration was
  dropped — including the inner top border that §1 says dark-mode elevation IS.
  Use `0 0 0 0 transparent`.
- **`body` must not carry a background.** `html` already propagates its
  background to the viewport canvas; a second one on `body` paints over anything
  at a negative z-index.

### 8.5 Critique — and what changed

- **Rejected: glassmorphism plus neumorphism.** They are opposite physics —
  translucent-and-floating versus opaque-and-extruded — and the first pass
  resolved that by assigning each a job by elevation. That was a real system and
  it worked, but it was answering the wrong question: the brief that followed
  asked for *formal and minimal*, and the honest answer to that is less material,
  not better-organised material.
- **The mistake worth recording:** each round of "I don't like it" was answered
  by ADDING — more glass, then an aurora, then a tier probe to afford the
  aurora. The design got heavier every time it was disliked. What fixed it was
  deleting roughly 300 lines of CSS and a module.
- **Remaining risk:** with the accents this desaturated, the giving/earned
  distinction leans harder on SHAPE (coins vs bar) than on hue. §3 already
  requires that and the Coin Column delivers it, but any new surface that shows
  a balance without the shape is now a genuine ambiguity rather than a
  theoretical one.
