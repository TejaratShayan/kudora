import { useState } from 'react';

/**
 * The Tejarat Shayan lockup.
 *
 * ── There is no drawn mark here, on purpose ──────────────────────────────────
 *
 * A first version of this file traced the symbol by eye from a small raster.
 * It was wrong, and it was the kind of wrong a brand owner spots instantly —
 * which is the whole problem with approximating a trademark: it either matches
 * exactly or it is a different logo wearing the company's name. Guessing again
 * with better intentions would only produce a second wrong mark.
 *
 * So the symbol is an ASSET, loaded from `/brand/tejarat-shayan.svg`. Drop the
 * official file there and it appears everywhere this component is used. Until
 * then the wordmark renders alone: a company name set in the company's own
 * language is correct with no artwork at all, whereas an invented symbol is
 * incorrect the moment it is drawn.
 *
 * `onError` rather than a build-time check, because the file is served from
 * `public/` — Vite does not know whether it exists, and a broken-image icon in
 * the footer of every page is worse than no image.
 */
export function CompanyMark({ size = 34 }: { size?: number }) {
  const [missing, setMissing] = useState(false);
  if (missing) return null;

  return (
    <img
      src="/brand/tejarat-shayan.svg"
      width={size}
      height={size}
      alt=""
      /* Decorative: the wordmark beside it carries the name as real text, so a
         screen reader announcing the logo too would just say it twice. */
      aria-hidden="true"
      className="shrink-0"
      onError={() => setMissing(true)}
    />
  );
}

/**
 * Mark plus name, as it appears in the footer.
 *
 * The wordmark is TEXT, not paths. It is Persian, the app already ships
 * Vazirmatn, and text scales with the reader's settings, can be selected, and
 * is legible to a screen reader. Outlining type is what makes a logo invisible
 * to everything except eyes.
 */
export function CompanyLockup({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className ?? ''}`}>
      <CompanyMark />
      <span className="leading-tight">
        <span className="block text-base font-bold text-muted">تجارت شایان</span>
        <span className="block text-2xs text-muted-3">سامانهٔ کسب‌وکار فناوری</span>
      </span>
    </span>
  );
}
