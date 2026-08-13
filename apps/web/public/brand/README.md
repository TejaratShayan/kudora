# Brand assets

Drop the official Tejarat Shayan symbol here as:

    tejarat-shayan.svg

`CompanyMark` loads that exact path and renders nothing if it is absent, so the
footer degrades to the wordmark alone rather than showing a broken image.

Requirements:

- **SVG**, not PNG. The footer draws it at 34px and a retina phone at 3× needs
  102px of real detail; a small raster will look soft next to text.
- **Square-ish viewBox.** It is rendered at 34×34 and will letterbox otherwise.
- No embedded raster, no external font reference. An SVG that `<use>`s a font
  renders differently on every machine.

The wordmark ("تجارت شایان" and the tagline) is deliberately NOT part of this
file — it is set as live text in `CompanyMark.tsx` so it stays selectable,
searchable and legible to a screen reader.
