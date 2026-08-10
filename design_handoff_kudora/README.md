# Handoff: Kudora — peer recognition prototype

## Overview

Kudora is a peer-recognition product. Colleagues thank each other with *Kudos*, and Kudos turn into real rewards. Everyone gets a monthly allowance of Kudos to give away; it cannot be kept and expires at month end. Kudos you *receive* are yours forever and are what you spend in the rewards store. That asymmetry is the whole design: generosity costs you nothing and gratitude is worth something.

This bundle covers the full product surface — ten screens across four role panels, in English and Persian.

## About the design files

`Kudora Prototype.dc.html` is a **design reference created in HTML**. It is a working prototype showing intended look and behaviour — not production code to copy. Open it in a browser: the toolbar at the top switches role, language and device, and every screen is interactive against mock data.

The task is to **recreate these designs in the target codebase's environment** using its established patterns. If no environment exists yet, `PROMPT.md` in this folder specifies React + TypeScript + Vite.

## Fidelity

**High fidelity.** Colors, typography, spacing and interaction states are final. Recreate the UI faithfully. Photography is stubbed with tinted placeholder blocks labelled `photo` / `product shot` — real imagery is still needed.

---

## Design tokens

### Color

| Token | Hex | Use |
|---|---|---|
| `desk` | `#efeae3` | Page background outside the app frame |
| `bg` | `#faf8f5` | App canvas |
| `surface` | `#ffffff` | Cards, panels, rows |
| `surface-alt` | `#f4f0ea` | Sidebar, mobile top/bottom bars |
| `surface-head` | `#f7f3ee` | Table header rows |
| `ink` | `#1f1c19` | Primary text |
| `ink-strong` | `#241f1b` | Wall message body |
| `muted` | `#7d746b` | Secondary text |
| `muted-2` | `#8b8178` | Labels, meta |
| `muted-3` | `#a79d92` | Tertiary, timestamps, disabled text |
| `muted-4` | `#b3a99e` | Monospace meta in dense rows |
| `line` | `#ebe4db` | Card borders |
| `line-soft` | `#f2ece4` | Row dividers inside cards |
| `line-2` | `#ece5dc` | Section rules |
| `line-input` | `#ded6cb` | Input and secondary-button borders |
| `accent` | `#2f8f6b` | Primary action, earned balance, positive state |
| `accent-hover` | `#26775a` | Primary button hover |
| `accent-soft` | `#eef4f1` | Accent-tinted fills |
| `accent-line` | `#cfe3d9` | Accent-tinted borders |
| `warn` | `#8a6420` | Expiry, money-affecting flags, withheld results |
| `warn-soft` | `#fbf3e2` | Warn-tinted fills |
| `warn-line` | `#f2e5ca` | Warn-tinted borders |
| `danger` | `#a8503c` | Declined, invalid |
| `danger-soft` | `#f6f0ee` | Declined-tinted fill |

**Tag colors** — each recognition tag has its own pair (`background`, `foreground`):

| Tag | Background | Foreground | Multiplier |
|---|---|---|---|
| Ownership | `#eef2e9` | `#55703f` | ×1 |
| Mentoring | `#efedf5` | `#615693` | ×1.25 |
| Craftsmanship | `#f7efe5` | `#8d6432` | ×1 |
| Customer Obsession | `#eaf3ef` | `#2f8f6b` | ×1.5 |
| Teamwork | `#eaf0f5` | `#42688a` | ×1 |

**Avatar tints** — one per person, background + foreground pair. Values in use:
`#e7eee9`/`#2f8f6b`, `#f3ebe2`/`#9a6f3c`, `#eae7f0`/`#6a5f92`, `#f2e6e4`/`#a8604f`, `#e5edf3`/`#4a708f`, `#f2eee0`/`#8a7a34`, `#e9efe6`/`#5c7a45`, `#f1e6ee`/`#8f5779`.

### Typography

- **Latin:** Figtree (Google Fonts), weights 300–900.
- **Persian:** Vazirmatn (Google Fonts), weights 300–800. Applied to the whole tree when locale is `fa`.
- **Numerals and codes:** JetBrains Mono, weights 400–600. Used for all Kudos amounts, balances, ranks, timestamps in the Ledger wall style, QR codes, and audit timestamps.

| Role | Size | Weight | Letter-spacing |
|---|---|---|---|
| Screen title (`h1`) | 30px (Wall), 26–28px elsewhere | 750 / 700 | −0.03em / −0.025em |
| Section heading (`h2`) | 19px | 700 | −0.02em |
| Wall message body | 18px | 400 | −0.012em, line-height 1.55 |
| Card title | 14.5–15px | 650 | — |
| Body / rows | 13.5–14.5px | 400–550 | — |
| Meta | 11.5–13px | 400–600 | — |
| Uppercase label | 10.5–12px | 700 | 0.05–0.09em, uppercase |
| Balance figure | 26px mono | 600 | −0.02em |
| Café served item | 34px | 750 | −0.03em |

Minimum body size 11.5px; nothing smaller.

### Spacing, radius, elevation

- Spacing scale in use: 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 30, 32, 40, 44, 48.
- Radius: 5 (micro flag), 6–8 (bars, small controls), 9–10 (buttons), 12 (cards, inputs), 14 (feature cards, containers), 16 (wall cards), 18 (café panels, profile header), 20–24 (pills), 30 (mobile frame), 50% (avatars).
- Shadows: `0 1px 2px rgba(31,28,25,.04)` resting card; `0 6px 18px rgba(31,28,25,.07)` wall card hover; `0 1px 2px rgba(31,28,25,.06–.08)` active nav / segmented control; `0 8px 30px rgba(31,28,25,.09)` app frame; `0 6px 20px rgba(31,28,25,.22)` toast.
- Focus ring: `border-color: #2f8f6b; box-shadow: 0 0 0 3px rgba(47,143,107,.12)`.

### Motion

- `kfIn` — screen enter: 0.28s ease, opacity 0→1, translateY 6px→0.
- `kfToast` — 2.6s ease, fade/slide in at 12%, hold, fade out at 88%.
- `kfSpin` — 0.8s linear infinite, café scanner ring.
- Card hover: 0.18s ease on `box-shadow` and `border-color`.
- Progress bars: 0.3s ease on `width`.

---

## Shell

**Desktop.** App frame max-width 1360px, min-height 820px, radius 16px, 1px `line-input` border, `0 8px 30px rgba(31,28,25,.09)` shadow. Flex row: sidebar 236px fixed + main column.

Sidebar (`surface-alt`, 20px/14px padding, `border-inline-end: 1px solid #e6dfd6`), top to bottom:
1. Brand — 26px accent square with white `K`, then "Kudora" 16px/700 with the current role label beneath at 10.5px `muted-3`.
2. Balance card (hidden for Café staff) — white→`#fdfbf8` vertical gradient, radius 14. "TO GIVE" uppercase label with an expiry pill on the right (`warn` on `warn-soft`), 26px mono figure, 6px progress bar showing allowance given this month, caption "{n}ᵏ given this month". Divider. "EARNED" label, 26px mono figure in `accent`, with "{n}ᵏ reserved" beside it when a request is pending.
3. Nav groups — 10px/700/0.09em uppercase group label, then rows: 8px/10px padding, radius 9, 13.5px. Active row is white with weight 650 and a 1px shadow; inactive is transparent, `#6f675f`, weight 500. The HR queue row carries a count badge: accent pill, white mono 10px.
4. Footer, pinned to bottom above a 1px rule — 28px avatar, name and role at 13px/11px.

**Mobile.** Frame 390×800, radius 30. Top bar (`surface-alt`, 14px/16px): brand mark, current screen title, and the two balances in mono 12px on the right — balances hidden for Café staff. Bottom tab bar (`surface-alt`, 8px/6px/10px): equal-width buttons, 11.5px/600, active is white on `accent`. Content padding 22px/18px versus 32px/40px on desktop.

**Prototype toolbar** (above the frame, not part of the product): role switcher, language switcher, device switcher. Segmented control pattern — `#e3ddd4` track, 3px padding, active segment white with a 1px shadow.

**Toast.** Absolutely positioned, bottom 22px, horizontally centred, `ink` background, `bg` text, radius 10, 11px/18px padding, 13.5px/550. Auto-dismisses at 2.6s.

---

## Role panels

Roles change the navigation, the landing screen, and what data is visible. They are not cosmetic.

| Role | Nav groups | Lands on |
|---|---|---|
| Employee | **You**: Wall, Give kudos, Profile, Celebrations · **Explore**: Leaderboards, Surveys · **Store**: Rewards, Café | Wall |
| HR | **Manage**: Reward queue, Catalogue, Celebrations · **Explore**: Leaderboards, The Wall | Reward queue |
| Administrator | **Manage**: Settings, Reward queue · **Explore**: Leaderboards, Surveys | Settings |
| Café staff | **Manage**: Counter | Counter |

Café staff see no balances anywhere — not in the sidebar, not in the mobile top bar — and the sidebar footer reads "Café counter / Scan only" rather than a person. This is a hard requirement, not a styling choice.

---

## Screens

### 1. The Wall
*Employee, HR (read-only). The shared feed of everything being appreciated across the company.*

**Nudge banner** (employee only, shown while allowance remains). `warn-soft` on `warn-line`, radius 14, 14px/18px. Mono 19px allowance figure, then "You still have kudos to give this month. Unspent allowance expires — it cannot be kept.", then a `warn`-filled "Give kudos" button.

**Header.** `h1` "The Wall" 30px/750, subtitle "Everything being appreciated across the company right now." at 14px `muted`, max 46ch. Right: primary "Give kudos" button (accent, radius 10, 10px/16px, 14px/600).

**Filter row** — bottom rule, `line-2`. Left: chips "Everyone / My team / Mentions of me". Chip pattern: radius 8, 6px/12px, 12.5px/600; selected is accent fill with white text, unselected is white with `line-input` border and `#5c554e` text. Right: "DIRECTION" uppercase label plus a segmented control — **Notes / Ledger / Board**. These are three visual directions for the same feed; ship all three or pick one.

**Direction A — Notes** (default). White cards, radius 16, 1px `line`, 22px/24px padding, 12px gap. Header row: 34px avatar, "**{from}** thanked **{to}**" at 13.5px with the verb in `#9c9289`, relative time beneath at 11.5px `muted-3`, amount at the far end in mono 12px `muted-3` — deliberately small and quiet. Body: the message at 18px, line-height 1.55, `ink-strong`. Footer: tag pills in their own colors (11.5px/650, radius 20, 4px/11px), then a Cheer button pushed to the end — radius 20, 4px/12px, 11.5px/600, `line` border and `muted-3` text when off, `accent-soft` fill with accent text and border when on, label "Cheer · {n}". Card hover lifts to `0 6px 18px rgba(31,28,25,.07)` and darkens the border to `#e0d7cb`.

**Direction B — Ledger.** One white container, radius 12, rows divided by `line-soft`. Each row: 44px mono timestamp column in `muted-4`; then a meta line "**{from}** → **{to}** · {tags joined by ·}" at 12.5px; then the message at 14.5px; then the amount right-aligned in mono 13px/600 accent. Dense and scannable.

**Direction C — Board.** CSS `columns: 2`, 12px column gap, cards `break-inside: avoid`. Card backgrounds rotate through `#fffdf9`, `#fdfaf5`, `#fbfaf6`, `#fdf8f3`. Tags at the top as 10.5px/700/0.06em uppercase in tag foreground colors (no pill). Message 16px. Footer: 22px avatar, "{from} → {to}", amount at the end in mono.

**Filters.** *Everyone* — all. *My team* — items where either party is on the viewer's team, plus anything involving the viewer. *Mentions of me* — items to or from the viewer.

### 2. Give kudos
*Employee. Four steps, top to bottom, max-width 660px.*

Subtitle: "Pick someone, choose an amount, tag it, and say what they actually did."

1. **Who** — person chips: 22px avatar + name, radius 24, 5px/14px/5px/5px, 13.5px/550. Selected is `accent-soft` fill with accent border.
2. **How much** — mono amount chips 10ᵏ / 25ᵏ / 50ᵏ / 100ᵏ, filtered to the configured max, 8px/16px, 14px. Caption to the side: "max 100ᵏ per recognition", reflecting the admin setting.
3. **What for** — tag chips, each showing its multiplier in mono 11px at 70% opacity when above ×1. Multi-select.
4. **Why** — label row with a `warn` "Required" flag on the right. Textarea, 4 rows, radius 12, 14px/16px padding, **16px** text (prevents iOS zoom), line-height 1.55, resize vertical. Placeholder: "What did they do? Be specific — the sentence is the point."

**Footer** — top rule, then the send button and a live hint. Button: radius 10, 12px/22px, 15px/650. Enabled is accent on white text; disabled is `#e6e0d8` on `muted-3`. Hint text cycles: "Pick a colleague to continue." → "Add at least one tag." → "Kudora will not send a recognition without a message." → "Ready to send."

**On send:** prepend to the feed, decrement allowance by the amount, reset the form, navigate to the Wall, toast "Recognition sent."

### 3. Profile
*Employee. Max-width 760px.*

**Header card** — white, radius 18, overflow hidden. A 76px cover strip, `linear-gradient(120deg, #eef4f1, #f6efe6)`. Body pulled up 32px: 72px avatar with a 4px white ring, name at 26px/750, role at 14px `muted`. Then a stats grid (`repeat(auto-fit, minmax(130px, 1fr))`, 14px gap) above a `line-soft` rule: **Received this season**, **Given this season**, **Spent all time**, **Months without expiry** — each a 22px mono figure over an 11.5px label.

**Details** — white rows, 110px label column at 13px `muted-2`, value at 14px/550: Team, Role, Joined, Manager.

**Recognised for** — tag mix bars. 130px label, 8px track `#eee8e0` radius 6 with an accent fill, percentage right-aligned in mono 12px.

**Badges** — white cards, radius 12, 12px/16px, min-width 150px: name at 13.5px/650, note at 11.5px `muted-2`.

**Spending cap notice** — `warn-soft` on `warn-line`, radius 12. Title "Spending cap from one colleague", then: "{Name} has given you {n}ᵏ this season. Only the first {cap}ᵏ from any one colleague each season can be spent. Past that her recognition still posts, still appears on the wall, and still counts as appreciation. It simply stops buying anything."

**Recent recognition** — heading with a Received / Given segmented control on the right. White container, rows divided by `line-soft`: "{counterpart} · {time}" at 12.5px `muted-2` over the message at 14.5px, amount right-aligned in mono accent. Empty state: 34px padded card, centred, "Nothing here yet." at 13.5px `muted-3`.

### 4. Celebrations
*Employee, HR. "Birthdays and work anniversaries, so they stop being the thing everyone forgets."*

Rows: 38px avatar, name at 14.5px/650, occasion at 12.5px `muted`, relative date in mono `muted-3`, then a "Say something" button (white, `line-input` border, accent text) that jumps to Give with that person preselected. **Today's** rows use `accent-soft` background and `accent-line` border; the rest are white on `line`.

### 5. Leaderboards
*All roles except Café. "Summer season · resets 30 September".*

Two cards side by side, `repeat(auto-fit, minmax(300px, 1fr))`: **Most appreciated** (kudos received this season) and **Most generous** (kudos given away this season). Being generous is ranked as visibly as being praised — same card weight, same treatment, no hierarchy between them. Rows: mono rank in a 20px column, 26px avatar, name at 13.5px/550, value right-aligned in mono 13px/600 accent.

### 6. Surveys
*Employee, Admin. Max-width 620px. "Periodic pulse questions. Answers are pseudonymous."*

**Open state** — white card, radius 14, 24px. Question at 18px/600, line-height 1.45. Five answer chips: Never / Rarely / Sometimes / Often / Always, 9px/15px, 13.5px.

**Answered state** — "Recorded." at 18px/650, then "Your answer is stored pseudonymously. Nobody, including HR, can trace it back to you." Below a rule: "Results withheld" with a mono `{replies} / {threshold}` counter, a `warn`-filled progress bar, and "Results unlock once at least {threshold} people have replied, so no individual answer can be identified from them."

### 7. Rewards
*Employee (store + history), HR (catalogue).*

Header: title, subtitle "Earned kudos, spent. Most items need a quick approval.", and the spendable balance right-aligned — uppercase label over a 22px mono accent figure.

**Catalogue grid** — `repeat(auto-fill, minmax(230px, 1fr))`, 12px gap. Card: white, radius 14, 16px. A 96px tinted placeholder block (radius 10) carrying a mono 10.5px caption naming what belongs there (`photo`, `product shot`) — **replace with real imagery**. Name at 14.5px/650. Footer row: mono cost, then the action button.

Button label is state-driven: `Buy` for the instant café item, otherwise `Request` → `Requested` → `Approved` / `Declined`, or `Not enough` when the spendable balance is short. Disabled buttons are `#f6f2ec` on `line` with `muted-3` text. Pending cards gain a note above a `line-soft` rule: "Reserved while HR approves. Your balance already reflects it."

Items: Lunch voucher 120ᵏ, An extra day off 900ᵏ, Charity donation 100ᵏ, Kudora hoodie 350ᵏ, A book of your choice 180ᵏ, Café coffee 15ᵏ (instant — routes to the Café screen).

**Your rewards** (employee only, below the grid, 44px gap). Heading "Your rewards" with subtitle "Everything you have spent earned kudos on."; right-aligned "SPENT THIS YEAR" over a 17px mono total. Rows: item name at 14.5px/600 over the date at 12px `muted-3`, then a status pill, then the cost in mono right-aligned in a 62px column. Status pills: **Collected** / **Approved** accent on `accent-soft`; **Awaiting approval** `warn` on `warn-soft`; **Expired · refunded** `muted` on `#f2efe9`; **Declined · refunded** `#a8604f` on `danger-soft`. Café purchases and reward requests both appear here, newest first.

Empty state: "Nothing yet. Earned kudos never expire — there is no rush."

### 8. Café
*Employee. Max-width 620px. "No approval step. A coffee that needs sign-off is not a coffee."*

Menu rows: name at 15px/600, cost in mono, Buy button. Espresso 10ᵏ, Flat white 15ᵏ, Pot of tea 8ᵏ, Slice of cake 20ᵏ.

**Code state** — white card, radius 16, 28px, centred. "SHOW THIS AT THE COUNTER" uppercase, item name at 20px/650, then the QR code: a 21×21 module SVG at 192px, `ink` modules on white, 8px padding, radius 10, 1px `line` border, with the three standard finder squares. Below: the code in mono 15px with 0.16em tracking, expiry at 12.5px/600 `warn` ("Expires in 20 minutes"), then "If you never use the code it expires and the kudos come straight back to you." A "Done" outline button clears it.

Buying deducts immediately and writes an entry into Your rewards.

### 9. Reward queue
*HR, Admin. "Reward requests waiting on approval. Kudos are already set aside."*

Table in a white card, radius 14. Header row on `surface-head`, 11px/700/0.06em uppercase, `line-2` bottom border. Columns: Who (flex 1.4, 26px avatar + name), Item (flex 1.6), Cost (80px, right-aligned mono), Status (190px, right-aligned).

Pending rows show Decline (outline, hovers to `#a8503c`) and Approve (accent fill). Settled rows show a status pill: Approved accent on `accent-soft`, Declined `#a8604f` on `danger-soft`. Approving the viewer's own request clears the reservation and deducts from earned; declining clears the reservation and refunds.

### 10. Settings
*Admin. Max-width 720px. "The rules themselves. Anything touching money is marked before you change it."*

Setting rows — white cards, radius 12, 16px/18px, flex. Left: label at 14.5px/650, an **AFFECTS MONEY** flag beside it where applicable (10px/700/0.06em uppercase, `warn` on `warn-soft` with `warn-line` border, radius 5), and an explanatory note at 12.5px `muted-2`. Right: a stepper — 32px square − and + buttons with `line-input` borders, and a 74px centred mono 15px value.

| Setting | Default | Step | Min | Money |
|---|---|---|---|---|
| Monthly allowance | 500ᵏ | 50 | 0 | yes |
| Max per recognition | 100ᵏ | 25 | 25 | yes |
| Anti-trading cap | 150ᵏ | 25 | 25 | yes |
| Survey result threshold | 12 | 1 | 3 | no |

Notes, verbatim: allowance — "Kudos everyone gets to give away each month. Can differ by department."; max — "The largest single amount anyone can send."; cap — "Only this much received from any one colleague per season can be spent. Past it, recognition still posts — it just stops buying anything."; threshold — "Minimum replies before pulse results are shown to anyone."

Changing the max per recognition immediately filters the amount chips in the Give flow; changing the cap rewrites the profile cap notice; changing the threshold updates the survey progress. These are live dependencies, not decoration.

**Tags** — pills showing name, multiplier in mono, and a × to retire. Retiring removes the tag from the Give flow.

**Recent changes** — audit rows: mono timestamp in a 96px column, description, actor at the end. Every administrative change is recorded with who made it and when.

### 11. Counter
*Café staff only. Max-width 520px, centred. "Scan a customer code. No balances, no details — just the order."*

**Idle** — white card, radius 18, 28px. A 210px dashed-border viewfinder (`#ded6cb`, 2px dashed, radius 14, `#faf7f3` fill) with the caption "Point the reader at the phone." A full-width accent "Scan code" button, 16px padding, 16px/700. Then an "Or type the code" divider and a mono input (centred, 0.1em tracking, placeholder `KD-4928-71`) with a Check button. Valid pattern: `/^kd-?\d{4}-?\d{2}$/i`.

**Scanning** — 60px/28px padded card, a 52px spinner (3px `#eee8e0` ring, accent top, 0.8s linear), "Scanning…" at 15px/600. Resolves after ~1.1s.

**Valid** — `accent-line` border. A "VALID" pill, the item at 34px/750, the customer name at 14px `muted`, and a full-width "Next customer" button.

**Invalid** — `#ecd9d3` border, "Not a valid code." at 20px/700 `danger`, and a "Scan code" button to retry.

Every control here is at least 44px tall. This panel must never render a balance, a profile, or a feed.

---

## State

```
locale            'en' | 'fa'
device            'desktop' | 'mobile'        (prototype only)
role              'employee' | 'hr' | 'admin' | 'cafe'
screen            current route
wallStyle         'a' | 'b' | 'c'
wallFilter        'all' | 'team' | 'me'
profileTab        'received' | 'given'

allowance         number   monthly, expires, cannot be kept
earned            number   permanent, spendable
reserved          number   held against pending reward requests
feed              recognition[]
cheered           id[]

gTo, gAmount, gTags, gMsg                     give-flow draft
reqs              { id, who, item, cost, status }[]
cafeLog           { item, cost, status }[]
pastRewards       seeded history
code              active café code | null
surveyPick        1..5 | null
scanState         'idle' | 'busy' | 'ok' | 'bad'
scanInput         string

cfgAllowance, cfgMax, cfgCap, cfgThreshold    admin settings
retired           retired tag keys
audit             { when, who, what }[]
```

**Derived:** `spendable = earned − reserved`.

**Transitions.** Send recognition → prepend feed, `allowance −= amount`, reset draft, route to Wall, toast. Request reward → `reserved += cost`, append pending request, toast. Approve own request → `reserved −= cost`, `earned −= cost`. Decline → `reserved −= cost` only. Café buy → `earned −= cost`, issue code, log. Retire tag → drop from Give and Settings. Switch role → reset screen to that role's home and clear scanner state.

**Validation.** Send is blocked unless recipient, at least one tag, and a non-empty trimmed message are all present. Reward request is blocked when `spendable < cost`. Café buy is blocked when `spendable < cost`.

---

## Internationalization

Both languages are first-class. Persian is not a translation layer bolted onto an English product.

- `dir` flips to `rtl` on the app frame; the entire layout mirrors.
- Use CSS logical properties throughout — `margin-inline-start`, `padding-inline`, `border-inline-end`, `text-align: start/end`. There are no physical left/right values in the design.
- Font family swaps to Vazirmatn for Persian.
- All numerals render in Persian digits (`۰۱۲۳۴۵۶۷۸۹`) under `fa` — balances, amounts, ranks, percentages, counters, dates, relative times.
- Relative time suffixes localize: `m/h/d` → `د/س/ر`.
- Dates use the Persian calendar (the prototype carries hand-authored Persian dates in its seed data; a real build should format properly).
- String tables must have identical key sets in both locales.

## Assets

No production assets are included. Reward and café imagery is stubbed with tinted placeholder blocks labelled `photo` / `product shot` — supply real photography. Avatars are initials on tinted circles, which is the intended fallback; wire real avatars where available. The QR code is generated as an SVG grid in the prototype and is decorative — replace with a real encoder.

## Files

- `Kudora Prototype.dc.html` — the full interactive prototype. Open in a browser; use the toolbar to switch role, language and device.
- `PROMPT.md` — a ready-to-paste brief for Claude Code covering stack, scope and rules.
