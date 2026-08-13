# Brand assets

The Kudora icon pack, as supplied.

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
