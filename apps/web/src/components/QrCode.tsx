import { useEffect, useState } from 'react';
import { toString as qrToString } from 'qrcode';

/**
 * A real, scannable QR code for the café voucher.
 *
 * This replaced a hash-derived placeholder that LOOKED like a QR and encoded
 * nothing — which would have failed in exactly the worst place: a lunchtime
 * queue, at a counter, with a reader that says nothing. The `qrcode` package
 * does the actual Reed–Solomon and mask work; this component only decides the
 * presentation.
 *
 * Error correction M and the ink-on-white palette are deliberate: M survives a
 * thumb over a corner of a phone screen, and scanners are calibrated for dark
 * modules on light ground — inverting for aesthetics is how a code stops
 * scanning in the exact environment it exists for.
 */
export function QrCode({ code, size = 192 }: { code: string; size?: number }) {
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void qrToString(code, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 0,
      color: { dark: '#1f1c19', light: '#ffffff' },
    }).then((markup) => {
      if (!cancelled) setSvg(markup);
    });
    return () => {
      cancelled = true;
    };
  }, [code]);

  if (svg === null) {
    // The typed code below the QR is the working fallback the whole time, so
    // an empty box for one frame is fine — a spinner here would imply the code
    // itself is not ready, and it is.
    return <div style={{ width: size, height: size }} aria-hidden="true" />;
  }

  return (
    <div
      role="img"
      aria-label={code}
      style={{ width: size, height: size }}
      // Trusted markup: generated locally by the encoder from a code the server
      // minted. Nothing user-authored passes through here.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
