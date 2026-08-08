import { useTranslation } from 'react-i18next';

interface PeriodRingProps {
  /** Outer width of the ring box. */
  size: number;
  /** Outer height of the ring box. */
  height: number;
  remainingDays: number;
  /** Length of the allowance period. Monthly by default. */
  totalDays?: number;
}

/**
 * The period ring for the profile-scale Coin Column (DESIGN.md §3).
 *
 * It answers the second half of the sentence the column starts: "340ᵏ" is what
 * you have, "6 days" is how long you have it for — and the two together are the
 * whole of the giving allowance's meaning, since it does not roll over.
 *
 * It is a stadium outline rather than a circle because the column is tall and
 * narrow, and a circle around it would be mostly empty.
 *
 * Direction: the ring DEPLETES in reading order, so it is one of the elements
 * §6 lists as direction-aware. That is a single `rtl:-scale-x-100`, not a
 * mirrored stylesheet — and the label inside it is not flipped with it.
 */
export function PeriodRing({ size, height, remainingDays, totalDays = 30 }: PeriodRingProps) {
  const { t } = useTranslation();
  const elapsed = Math.min(1, Math.max(0, 1 - remainingDays / Math.max(1, totalDays)));

  const inset = 1.5;
  const w = size - inset * 2;
  const h = height - inset * 2;
  const r = w / 2;

  return (
    <svg
      width={size}
      height={height}
      viewBox={`0 0 ${size} ${height}`}
      className="pointer-events-none absolute -start-[13px] -top-[13px] rtl:-scale-x-100"
      role="img"
      aria-label={t('coins.periodRing', {
        days: t('wallet.daysLeft', { count: remainingDays }),
      })}
    >
      <rect
        x={inset}
        y={inset}
        width={w}
        height={h}
        rx={r}
        fill="none"
        stroke="var(--color-border)"
        strokeWidth="2"
      />
      <rect
        x={inset}
        y={inset}
        width={w}
        height={h}
        rx={r}
        fill="none"
        stroke="var(--color-giving-fill)"
        strokeWidth="2"
        strokeLinecap="round"
        // pathLength normalises the perimeter to 1, so the dash maths does not
        // have to know the stadium's actual circumference.
        pathLength={1}
        strokeDasharray={`${Math.max(0.001, 1 - elapsed)} 1`}
        opacity={0.9}
      />
    </svg>
  );
}
