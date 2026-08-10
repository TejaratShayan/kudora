# Prompt for Claude Code

Copy everything below into Claude Code, with `design_handoff_kudora/` present in the repo.

---

Build **Kudora**, a peer-recognition web app, in React.

Read `design_handoff_kudora/README.md` first — it is the full design spec. Read `design_handoff_kudora/Kudora Prototype.dc.html` as the visual reference: it is a working HTML prototype of every screen, with exact colors, spacing, type and copy. Do not copy its markup; it is a design artifact, not production code. Recreate it in React.

## Stack
- React 18 + TypeScript, Vite.
- React Router for screen routing.
- Plain CSS Modules or Tailwind — your call, but the design tokens in the README are the source of truth. No component library that overrides the visual language.
- No backend. Mock all data in a `src/data/` module and hold app state in a single `AppProvider` context so the whole prototype is interactive.

## What to build
Four role panels, switchable at runtime (the prototype has a role switcher in its toolbar; keep an equivalent dev-only switcher):

1. **Employee** — The Wall (feed, 3 selectable visual directions, filters), Give recognition (4-step form, message required), Profile (stats, details, tag mix, badges, spending-cap notice, Received/Given history tabs), Celebrations, Leaderboards, Surveys, Rewards store + reward history, Café instant buy with QR code.
2. **HR** — Reward request queue (approve/decline), catalogue, celebrations, read-only Wall and leaderboards.
3. **Administrator** — Settings (allowance, max per recognition, anti-trading cap, survey threshold — each money-affecting setting visibly flagged), tag configuration, audit log, reward queue.
4. **Café staff** — Counter only. Scan a code, see the order, serve, next customer. No balances, no personal details anywhere in this panel.

## Rules that must be enforced in code
- Two balances. `allowance` (given to you monthly, cannot be kept, expires at month end) and `earned` (yours forever, spendable). They are separate and never convert.
- A recognition cannot be sent without a message. Also requires a recipient and at least one tag.
- Requesting a reward reserves the kudos immediately; spendable balance = earned − reserved. Declining refunds.
- The café purchase is instant — no approval — and issues a QR code that refunds on expiry.
- Anti-trading cap: only the first `capPerColleague` kudos received from any one colleague per season are spendable. Past it, recognition still posts and still counts; it just stops buying anything. Surface this on the profile.
- Survey results stay hidden until the reply threshold is met.

## Internationalization
Full English and Persian, both first-class. RTL layout for Persian (use CSS logical properties throughout — `margin-inline-start`, `padding-inline`, `text-align: start` — never left/right). Persian numerals in all numeric output, and locale-correct dates. Put all strings in `src/i18n/en.ts` and `src/i18n/fa.ts` with identical key sets; a missing key must fail the build, not fall back silently.

## Responsive
Desktop is a sidebar shell; mobile (≤640px) is a top bar plus a bottom tab bar. The prototype demonstrates both. Touch targets 44px minimum.

## Deliverable
A running `npm run dev` app where every screen and every interaction in the prototype works against the mock data. Start with the shared shell, tokens and i18n scaffolding, then the Employee panel, then HR, Admin and Café.
