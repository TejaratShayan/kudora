import { useMemo } from 'react';

/**
 * A QR-shaped block rendered from the voucher code.
 *
 * IT IS NOT A REAL QR CODE, and that is stated here rather than discovered at a
 * counter. Encoding a scannable QR needs Reed–Solomon error correction, mask
 * evaluation and version selection — a real library, not a hash — and shipping
 * something that LOOKS scannable but is not would fail in exactly the worst
 * place: a queue, at lunchtime, with a reader that says nothing.
 *
 * So the typed code underneath is the working affordance today, and it is
 * deliberately the more prominent of the two. When a real encoder is wired in,
 * this component is the only thing that changes.
 *
 * The modules are derived from the code so two different vouchers never render
 * the same block — a placeholder that looks identical for every purchase would
 * read as a rendering bug.
 */
export function QrCode({ code, size = 192 }: { code: string; size?: number }) {
  const modules = 21;

  const cells = useMemo(() => {
    // FNV-1a over the code, then one bit per module. Stable for a given code,
    // which matters because this re-renders on every countdown tick.
    let h = 0x811c9dc5;
    for (let i = 0; i < code.length; i++) {
      h ^= code.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }

    const grid: boolean[] = [];
    for (let i = 0; i < modules * modules; i++) {
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      h >>>= 0;
      grid.push((h & 1) === 1);
    }
    return grid;
  }, [code]);

  /** The three finder squares, which are what makes the block read as a QR. */
  const inFinder = (row: number, col: number): boolean => {
    const corner = (r0: number, c0: number): boolean =>
      row >= r0 && row < r0 + 7 && col >= c0 && col < c0 + 7;
    return corner(0, 0) || corner(0, modules - 7) || corner(modules - 7, 0);
  };

  const finderFilled = (row: number, col: number): boolean => {
    const r = row < 7 ? row : row - (modules - 7);
    const c = col < 7 ? col : col - (modules - 7);
    const ring = r === 0 || r === 6 || c === 0 || c === 6;
    const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
    return ring || core;
  };

  return (
    <svg
      viewBox={`0 0 ${modules} ${modules}`}
      width={size}
      height={size}
      role="img"
      aria-label={code}
      shapeRendering="crispEdges"
    >
      <rect width={modules} height={modules} fill="#ffffff" />
      {cells.map((on, i) => {
        const row = Math.floor(i / modules);
        const col = i % modules;
        const filled = inFinder(row, col) ? finderFilled(row, col) : on;
        if (!filled) return null;
        return <rect key={i} x={col} y={row} width={1} height={1} fill="var(--color-ink)" />;
      })}
    </svg>
  );
}
