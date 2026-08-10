# Kudora

**Peer recognition for teams.** Colleagues thank each other with *Kudos*, and Kudos
turn into real rewards.

---

## The idea

Good work gets noticed by the people sitting next to it long before it reaches
anyone's performance review. Kudora is a place for that noticing to land — and a
reason for it to keep happening.

Everyone gets a **monthly allowance of Kudos to give away**. You cannot keep it, you
cannot cash it in, and whatever you have not given by the end of the month simply
expires. It exists to be handed to someone else.

Kudos you *receive* are different. They are yours, they never expire, and they are
what you spend in the rewards store.

So there are two balances, and they do opposite things:

|  | **To give** | **Earned** |
|---|---|---|
| Where it comes from | topped up every month | given to you by colleagues |
| What it is for | giving away | spending on rewards |
| If unused | expires at month end | keeps forever |

That asymmetry is the whole design. Generosity costs you nothing and gratitude is
worth something.

---

## Giving recognition

You pick a colleague, choose an amount, add at least one tag, and — the part that
matters — **write a message**. Kudora will not send a recognition without one.

> *"Stayed on the call until the customer was actually unblocked, not until the
> ticket was closed."*

That sentence is the product. The number beside it is deliberately small and quiet.
A wall full of amounts tells you nothing; a wall full of specifics tells you what
the company actually values.

Tags — *Ownership*, *Mentoring*, *Craftsmanship*, *Customer Obsession* and so on —
are how that becomes readable later. Some are worth a multiplier, which is a lever
for pointing attention at whatever matters this quarter.

---

## Where it all shows up

**The Wall** — the shared feed of everything being appreciated across the company,
filterable down to your own team, your department, or mentions of you.

**Leaderboards** — most appreciated and most generous, by season. Being generous is
ranked as visibly as being praised, on purpose.

**Profiles** — what each person is recognised *for* rather than just how much: their
tag mix, their badges, their history.

**Celebrations** — birthdays and work anniversaries, so they stop being the thing
everyone forgets.

**Rewards** — the store where earned Kudos are spent.

**Surveys** — periodic pulse questions. Answers are pseudonymous, and results are
withheld entirely until enough people have replied that no individual could be
identified from them.

---

## Rewards

Anything the company wants to offer: vouchers, merchandise, an extra day off,
a charity donation, lunch. Most need a quick approval; the coins are set aside the
moment you ask, so your balance always reflects what you have actually got left.

**The café is instant.** Buy a coffee, get a QR code on your phone, the counter scans
it, done. No approval step — a coffee that needs sign-off is not a coffee. If you
never use the code, it expires and the Kudos come straight back to you.

---

## Fairness

Kudos are not a currency. They cannot be swapped, sold, pooled or transferred, and
nothing you receive can be given back out again.

The one loophole worth closing is the friendly deal: *"give me 100 and I'll give you
100."* It costs neither person anything and hands both of them real rewards. Rather
than police it after the fact, Kudora just removes the payoff — **only the first
150ᵏ you receive from any one colleague each season can actually be spent.**

Past that, their recognition still posts, still appears on the wall, and still counts
as appreciation. It simply stops buying anything. Being thanked often by someone you
work closely with is normal and stays normal; only the arbitrage disappears.

---

## Who uses it

- **Everyone** — gives, receives, spends.
- **Team leads** — the same, with visibility of their team.
- **Café staff** — a single job: scan a code at the counter. No access to anyone's
  balance or details.
- **HR** — the queue of reward requests, allowances, and the catalogue.
- **Administrators** — the rules themselves: how much everyone gets, what a
  recognition may cost, what the store sells, which tags exist.

Nearly everything is configurable without a developer. Allowances can differ by
department or role, rewards and their prices are editable, tags can be added or
retired, and the anti-trading cap is a number in a settings screen.

Anything that touches money is clearly marked as such before you change it, and
every administrative change is recorded with who made it and when.

---

## Two languages, equally

Kudora is fully bilingual in **English and Persian**, including right-to-left layout,
Persian numerals and locale-correct dates. Persian is not a translation layer bolted
onto an English product — it is built as a first-class version of the same design.

You sign in with your normal work account. There is no separate password to remember,
and people appear automatically as they join.

---

## Status

In active development. The design is documented in [DESIGN.md](DESIGN.md), the
technical setup in [docs/development.md](docs/development.md), and the reasoning
behind the bigger decisions in [docs/adr/](docs/adr/).
