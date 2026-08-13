# Brand assets

Two brands live here and they are not the same thing. **Kudora** is the product;
**Tejarat Shayan** is the company that owns it. The Kudora mark identifies the
app — header, favicon, install prompt. The company lockup appears once, in the
footer, beside the copyright line.

## Tejarat Shayan

| File | Use |
|---|---|
| `tejarat-shayan-logo.png` | the complete lockup — symbol plus both lines of Persian type, as supplied by the company. Rendered by `CompanyMark.tsx` in the footer of every page and of the sign-in screen. |

Do not redraw it, and do not export an SVG by auto-tracing the raster. An
earlier hand-traced approximation of the symbol was rejected by the brand owner.
If a vector is wanted, ask the company for theirs.

**It needs no dark-mode variant, and gets no filter.** The artwork is one flat
ink — `#8b8b8b` — on full transparency, with the symbol knocked out rather than
painted. That mid grey measures 3.21:1 on the light footer and 5.13:1 on the
dark one, sitting just under the copyright line in both, which is the right
relationship for a credit. See the note in `global.css` for why the invert that
was planned would have made it worse in both directions.

**188 × 69 is small for a brand asset.** It is rendered at 24px tall, which is
the largest size that stays sharp on a 3× phone (69 ÷ 3 = 23). A larger export —
or a vector — would let the footer carry it at a more natural size. Ask before
scaling this one up.

## Kudora

The icon pack, as supplied.

| File | Use |
|---|---|
| `kudora-icon-1024.svg` | the app icon — rounded square, purple ground. Used for the header mark, the favicon and the install prompt. |
| `kudora-icon-square.svg` | same art, no corner radius. The source for the maskable PNG, which Android crops itself. |
| `kudora-icon-light.svg` | light-ground variant, for placement on dark brand material. |
| `kudora-mark-color.svg` | the mark alone — purple stem, teal arms, gold star. |
| `kudora-mark-mono.svg` | one-colour mark, for stamps, faxes and anything that cannot hold three inks. |
| `kudora-mark-white.svg` | white mark with the gold star, for dark grounds. |
| `icon-192.png` `icon-512.png` | web app manifest, `purpose: any`. |
| `icon-maskable-512.png` | manifest, `purpose: maskable` — the art is inset to the 80% safe zone because Android crops a maskable icon to a circle. |
| `apple-touch-icon.png` | 180×180, what Safari uses for Add to Home Screen. |

The PNGs are rendered from the SVGs. Regenerate them if the art changes — an
icon pack whose raster exports have drifted from its vectors is worse than
having none, because nobody knows which is current.

The mark's purple (#3B3A80), teal (#2E9C8E) and gold (#E0A73A) are the ONLY
places those colours appear. They are not design tokens and must not be used for
interface elements: WCAG 1.4.3 exempts logotypes from contrast requirements, and
nothing else here is a logotype.
