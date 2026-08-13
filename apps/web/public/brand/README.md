# Brand assets

Two brands live here and they are not the same thing. **Kudora** is the product;
**Tejarat Shayan** is the company that owns it. The Kudora mark identifies the
app — header, favicon, install prompt. The company lockup appears once, in the
footer, beside the copyright line.

## Tejarat Shayan

| File | Use |
|---|---|
| `tejarat-shayan.png` | the complete lockup — symbol plus both lines of Persian type, as supplied by the company. Rendered by `CompanyMark.tsx` in the footer of every page and of the sign-in screen. |

**Not present yet.** Until it is, the footer falls back to the company name set
in Vazirmatn, which is correct-if-plain; a traced approximation of the symbol
would not be, and an earlier attempt at one was rejected by the brand owner.

Do not redraw it, and do not export an SVG by auto-tracing the raster. If a
vector is wanted, ask the company for theirs.

The artwork is dark on light. On a dark footer `global.css` inverts it, which is
a compromise — it flips the symbol's tonality as well as the type's. A supplied
light variant would beat that; drop it in as `tejarat-shayan-light.png` and swap
the CSS filter for a `<picture>`.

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
