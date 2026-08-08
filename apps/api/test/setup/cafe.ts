import { CAFE_DEFAULTS, generateVoucherCode, voucherExpiresAt } from '@kudora/shared';
import type { PoolClient } from 'pg';

import { LedgerBook, makeReward, prisma } from './db.js';

/**
 * The café counter flow, expressed once so every test burns a voucher the same way
 * the API will have to.
 *
 * Coins are held at ISSUE, not at burn. Otherwise one balance could back ten
 * vouchers and all ten could be presented before any of them settled.
 */
export interface IssuedVoucher {
  redemptionId: string;
  voucherId: string;
  code: string;
  cost: number;
  expiresAt: Date;
}

export async function issueVoucher(o: {
  userId: string;
  book: LedgerBook;
  periodId?: string;
  cost?: number;
  ttlMinutes?: number | null;
  /** Backdated so the voucher is already dead on arrival. */
  issuedAt?: Date;
  rewardId?: string;
  dayKey?: string;
}): Promise<IssuedVoucher> {
  const reward = o.rewardId
    ? await prisma.reward.findUniqueOrThrow({ where: { id: o.rewardId } })
    : await makeReward({
        cost: o.cost ?? 60,
        ...(o.ttlMinutes === undefined ? {} : { voucherTtlMinutes: o.ttlMinutes }),
      });

  const issuedAt = o.issuedAt ?? new Date();
  const expiresAt = voucherExpiresAt(issuedAt, reward.voucherTtlMinutes);

  const redemption = await prisma.redemption.create({
    data: {
      userId: o.userId,
      rewardId: reward.id,
      cost: reward.cost,
      // No approval step for café items — a coffee that needs sign-off is not a
      // coffee. It goes straight to APPROVED, then FULFILLED when burned.
      status: 'APPROVED',
      quarterKey: '2026-Q3',
      dayKey: o.dayKey ?? issuedAt.toISOString().slice(0, 10),
      createdAt: issuedAt,
      approvedAt: issuedAt,
    },
  });

  const voucher = await prisma.redemptionVoucher.create({
    data: {
      redemptionId: redemption.id,
      code: generateVoucherCode(CAFE_DEFAULTS.voucherCodeLength),
      expiresAt,
      createdAt: issuedAt,
    },
  });

  await o.book.post({
    userId: o.userId,
    wallet: 'EARNED',
    type: 'REDEEM_HOLD',
    delta: -reward.cost,
    refType: 'Redemption',
    refId: redemption.id,
    ...(o.periodId ? { periodId: o.periodId } : {}),
  });

  return {
    redemptionId: redemption.id,
    voucherId: voucher.id,
    code: voucher.code,
    cost: reward.cost,
    expiresAt,
  };
}

/**
 * THE AUTHORITATIVE DOUBLE-SPEND GUARD.
 *
 * A single conditional UPDATE claims the voucher. Under READ COMMITTED a second
 * concurrent transaction blocks on the row lock, then re-evaluates the WHERE clause
 * against the committed row and matches nothing — so it updates zero rows and knows
 * it lost. No application-level check, no advisory lock, no SELECT-then-UPDATE
 * window.
 *
 * Expiry is part of the same predicate on purpose. Checking it separately would
 * reintroduce a window in which a voucher expires between the check and the claim.
 */
export const CLAIM_VOUCHER_SQL = `
  UPDATE "RedemptionVoucher"
     SET "redeemedAt" = now(), "redeemedById" = $2, "counterNote" = $3
   WHERE "code" = $1
     AND "redeemedAt" IS NULL
     AND "expiresAt" > now()
  RETURNING "id", "redemptionId"
`;

export interface BurnResult {
  burned: boolean;
  redemptionId?: string;
}

/**
 * The complete burn: claim the voucher, close the hold with a zero-delta REDEEM,
 * and mark the redemption FULFILLED — all in one transaction, so a loser rolls back
 * without leaving a half-spent coffee behind.
 */
export async function burnVoucher(
  client: PoolClient,
  o: { code: string; operatorId: string; userId: string; note?: string | null },
): Promise<BurnResult> {
  await client.query('BEGIN');
  try {
    const claim = await client.query<{ id: string; redemptionId: string }>(CLAIM_VOUCHER_SQL, [
      o.code,
      o.operatorId,
      o.note ?? null,
    ]);

    if (claim.rowCount === 0) {
      await client.query('ROLLBACK');
      return { burned: false };
    }

    const redemptionId = claim.rows[0]!.redemptionId;

    await client.query(
      `INSERT INTO "LedgerEntry" ("userId", "wallet", "type", "delta", "balanceAfter", "refType", "refId")
       SELECT $1, 'EARNED', 'REDEEM', 0,
              COALESCE((SELECT sum(delta) FROM "LedgerEntry" WHERE "userId" = $1 AND wallet = 'EARNED'), 0),
              'Redemption', $2`,
      [o.userId, redemptionId],
    );

    await client.query(
      `UPDATE "Redemption" SET "status" = 'FULFILLED', "fulfilledAt" = now() WHERE "id" = $1`,
      [redemptionId],
    );

    await client.query('COMMIT');
    return { burned: true, redemptionId };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}
