import { useState } from 'react';

/**
 * The Tejarat Shayan lockup.
 *
 * ── Nothing here is drawn by hand ────────────────────────────────────────────
 *
 * A first version of this file traced the symbol by eye from a small raster. It
 * was wrong, and it was the kind of wrong a brand owner spots instantly — which
 * is the whole problem with approximating a trademark: it either matches
 * exactly or it is a different logo wearing the company's name.
 *
 * So the lockup is an ASSET at `/brand/tejarat-shayan-logo.png`, and it is the WHOLE
 * lockup — the symbol and both lines of Persian type, exactly as the company
 * supplied it. That is why this is one image rather than a symbol with the name
 * set beside it in Vazirmatn: the type in the artwork is part of the mark, and
 * pairing it with a second, live rendering of the same words would print the
 * company's name twice in two different faces.
 *
 * ── What the name costs, and how it is paid back ─────────────────────────────
 *
 * Baking type into a raster loses what live text gives you for free: selection,
 * scaling with the reader's settings, and a screen reader. The first two are
 * accepted — a footer logo is not read at 200% or copied — and the third is
 * bought back with a real `alt`, which is why it carries the company name in
 * Persian rather than the empty string a decorative image would use.
 *
 * ── The fallback is the old behaviour, kept ──────────────────────────────────
 *
 * `public/` is not known to Vite, so whether the file exists is a runtime fact.
 * If it 404s, the wordmark renders as text — a company name set in the
 * company's own language is correct with no artwork at all, and a broken-image
 * icon in the footer of every page is not.
 */
export function CompanyLockup({ className }: { className?: string }) {
  const [missing, setMissing] = useState(false);

  // Spread rather than passing `undefined`: the repo builds with
  // `exactOptionalPropertyTypes`, under which an absent prop and one set to
  // undefined are different types.
  if (missing) return <CompanyWordmark {...(className === undefined ? {} : { className })} />;

  return (
    <img
      src="/brand/tejarat-shayan-logo.png"
      alt="تجارت شایان"
      /*
       * Intrinsic size declared so the footer does not reflow when the image
       * decodes, and so the browser can pick the right layer.
       */
      width={188}
      height={69}
      /*
       * Height-constrained, width automatic: the lockup is wide and its exact
       * ratio belongs to the artwork, not to this component. Fixing both would
       * squash whichever dimension guessed wrong.
       *
       * `h-6` — 24px — is not a taste call, it is the arithmetic. The source is
       * 69px tall, so a 3× phone has 69 device pixels to fill 3 × the CSS
       * height: 24 needs 72 and is a hair soft, 32 would need 96 and is
       * visibly soft. Rendering a logo larger than its raster can carry is how
       * a company mark ends up looking cheaper on the newest hardware.
       */
      className={`company-lockup h-6 w-auto shrink-0 ${className ?? ''}`}
      onError={() => setMissing(true)}
    />
  );
}

/**
 * The text-only rendering, used when the artwork is absent.
 *
 * Kept as a named export as well: a place that needs the name in the page's own
 * type rather than as a picture — a print stylesheet, a plain-text header —
 * should use this rather than reaching for the image and hiding it.
 */
export function CompanyWordmark({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className ?? ''}`}>
      <span className="leading-tight">
        <span className="block text-base font-bold text-muted">تجارت شایان</span>
        <span className="block text-2xs text-muted-3">سامانهٔ کسب‌وکار فناوری</span>
      </span>
    </span>
  );
}
