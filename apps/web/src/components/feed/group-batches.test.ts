import { describe, expect, it } from 'vitest';

import { groupBatches } from './group-batches';
import type { RecognitionDto } from '@/data/types';

/**
 * Sending one message to five colleagues put five identical cards on the wall.
 *
 * The rows are right — a recognition is per-person, because the credit, the
 * ledger entry and the anti-trading cap all are. `batchId` said which rows were
 * one send and nothing read it.
 */

let n = 0;
const rec = (batchId: string | null, receiver: string, amount = 25): RecognitionDto =>
  ({
    id: `r${++n}`,
    batchId,
    amount,
    receiver: { id: receiver, displayName: receiver },
    sender: { id: 'sender', displayName: 'Sender' },
  }) as unknown as RecognitionDto;

describe('grouping a send', () => {
  it('makes one card out of one batch', () => {
    const cards = groupBatches([
      rec('b1', 'Ali'),
      rec('b1', 'Sara'),
      rec('b1', 'Nima'),
    ]);

    expect(cards).toHaveLength(1);
    expect(cards[0]?.receivers.map((r) => r.displayName)).toEqual(['Ali', 'Sara', 'Nima']);
  });

  it('sums what the sender actually paid', () => {
    const cards = groupBatches([rec('b1', 'Ali', 25), rec('b1', 'Sara', 25)]);
    // The header figure is the cost of the SEND, not of one person's share.
    expect(cards[0]?.totalAmount).toBe(50);
  });

  it('leaves single recognitions alone', () => {
    const cards = groupBatches([rec(null, 'Ali'), rec(null, 'Sara')]);
    expect(cards).toHaveLength(2);
  });

  it('never merges two different sends', () => {
    const cards = groupBatches([rec('b1', 'Ali'), rec('b2', 'Sara')]);
    expect(cards).toHaveLength(2);
  });

  /**
   * The one case adjacency gets wrong, asserted rather than hidden: two sends
   * interleaved by ordering would not merge. It cannot happen with uuidv7 ids
   * created in one transaction, and if it ever does the wall shows what it
   * showed before rather than merging somebody else's message into this card.
   */
  it('does not merge across an interruption', () => {
    const cards = groupBatches([rec('b1', 'Ali'), rec(null, 'Other'), rec('b1', 'Sara')]);
    expect(cards).toHaveLength(3);
  });

  it('keeps every member, for anything that acts per row', () => {
    const cards = groupBatches([rec('b1', 'Ali'), rec('b1', 'Sara')]);
    // Reactions, replies and the ledger all key on a single recognition.
    expect(cards[0]?.members).toHaveLength(2);
  });
});
