import type { RecognitionDto } from '@/data/types';

/** One card. A batch of several becomes a single entry with several receivers. */
export interface FeedCard {
  /** The first recognition in the group — the one whose id keys the card. */
  readonly lead: RecognitionDto;
  readonly receivers: RecognitionDto['receiver'][];
  /** Everything the sender paid across the group, for the header figure. */
  readonly totalAmount: number;
  /** Every recognition in the group, for anything that acts per-row. */
  readonly members: readonly RecognitionDto[];
}

/**
 * One send, one card.
 *
 * ── Why five cards appeared ──────────────────────────────────────────────────
 *
 * A recognition really is per-person: the credit, the ledger entry and the
 * anti-trading cap are all per receiver, so thanking five colleagues is five
 * rows and should be. `RecognitionBatch` has existed since the composer learned
 * to take more than one recipient, and `batchId` is written on every one of
 * those rows — but nothing ever read it, so the wall rendered the rows as it
 * found them and the same message appeared five times in a column.
 *
 * ── Adjacent only, and why that is enough ────────────────────────────────────
 *
 * Members of a batch are created in one transaction, so their uuidv7 ids are
 * consecutive and the feed's ordering keeps them together. Grouping only
 * ADJACENT rows means this needs no index, no second query and no change to
 * keyset paging — the cursor is still a recognition id.
 *
 * The cost is a batch that straddles a page boundary, which shows as two cards
 * rather than one. It degrades into exactly what the wall did before, for one
 * card in twenty, and the alternative is teaching the pager about groups whose
 * size it cannot know before fetching them.
 */
export function groupBatches(items: readonly RecognitionDto[]): FeedCard[] {
  const cards: FeedCard[] = [];

  for (const item of items) {
    const previous = cards.at(-1);
    const sameSend =
      previous !== undefined &&
      item.batchId !== null &&
      previous.lead.batchId === item.batchId;

    if (sameSend) {
      // Mutating the entry just pushed, which is local to this function and
      // cheaper than rebuilding the array on every member of a large send.
      cards[cards.length - 1] = {
        ...previous,
        receivers: [...previous.receivers, item.receiver],
        totalAmount: previous.totalAmount + item.amount,
        members: [...previous.members, item],
      };
      continue;
    }

    cards.push({
      lead: item,
      receivers: [item.receiver],
      totalAmount: item.amount,
      members: [item],
    });
  }

  return cards;
}
