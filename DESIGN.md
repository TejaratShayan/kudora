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

Derived from the product's actual subject rather than from a mood board: a **late
evening in an office where someone is still helping someone else** — the brief's own
example is a code review at 11pm. Deep plum-black for the hour, marigold for the coin
catching the last warm light, jade for what you've banked, blush for the human on the
other end of it.

The two accents are not decoration — they are load-bearing semantics. **Marigold is
always the giving wallet. Jade is always the earned wallet.** A user should be able to
tell the two balances apart from across the room, colour-blind or not, which is why
they also differ in shape (coins vs. bar) and in figure style.

| Token | Hex | Role |
|---|---|---|
| `ink` | `#160F1E` | Dark canvas; primary text on light |
| `plum` | `#2A1B3D` | Dark surface (cards, sheets) |
| `plum-2` | `#3D2A55` | Dark raised surface, borders, muted text on light |
| `marigold` | `#F2A93B` | **Giving allowance**, coins, primary action |
| `jade` | `#3FBF9F` | **Earned balance**, success, affordability |
| `blush` | `#F2789F` | People, reactions, celebration, streaks |
| `paper` | `#FBF7F4` | Light canvas |
| `paper-2` | `#F1E9E4` | Light sunken surface |

Text-safe dark variants for use on light surfaces (accents at full chroma are for
fills and large type only):

| Token | Hex | Contrast on `paper` / `paper-2` |
|---|---|---|
| `marigold-ink` | `#8F5510` | 5.67 / 5.04 — AA |
| `jade-ink` | `#136A56` | 6.11 / 5.43 — AA |
| `blush-ink` | `#AD2A5E` | 6.03 / 5.36 — AA |

Verified ratios (computed, not estimated):

```
17.58 AAA  ink       on paper      9.38 AAA  ink      on marigold
14.90 AAA  paper     on plum       8.17 AAA  jade     on ink
11.87 AAA  plum-2    on paper      7.95 AAA  marigold on plum
 7.10 AAA  blush     on ink        6.33 AA   marigold on plum-2
```

**Rule: never put white on marigold.** Marigold fills always carry `ink` text (9.38).
This is the single most likely accessibility regression in this palette, so it is a
lint rule, not a guideline.

### Dark mode is designed, not inverted

Light mode: `paper` canvas, white cards, warm plum-tinted shadows, accents at
`*-ink` strength for text.
Dark mode: `ink` canvas, `plum` cards, **no shadows at all** — elevation comes from a
1px `rgba(255,255,255,0.06)` top inner border, and accents run at full chroma because
they finally have the ground for it. Dark mode is the better-looking of the two and is
the default for **TV mode** (§6.5).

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
   reading direction: right in LTR, **left in RTL**), the recipient card pulses jade,
   confetti fires once from the impact point. ~900ms, one moment, then stillness.
4. **Overdraft** — the stack refuses: coins snap back with a short damped shake, and
   the meter reads `340ᵏ available` in `blush-ink`. No red, no error dialog.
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
Table / timeline / **graph**. The graph is the payoff but stays visually quiet — plum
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
Rewards: 3-up card grid, "affordable now" as a jade filter toggle; detail in a right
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
place; count-up → final value; confetti → a single static jade check; feed insert →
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

- **Rejected: indigo/violet + white cards.** The 2024 SaaS default. Plum is adjacent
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
