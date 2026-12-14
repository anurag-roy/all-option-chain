import { calculateOptionSelection } from '@server/lib/calculators/option-selection';
import { logger } from '@server/lib/logger';
import type {
  OptionSelectionAudit,
  OptionSelectionDisplayScore,
  OptionSelectionInput,
  OptionSelectionScore,
} from '@shared/types/option-selection';
import type { OptionChainRow } from '@shared/types/types';

const SNAPSHOT_INTERVAL_MS = 5 * 60_000;

type Snapshot = OptionSelectionAudit & { expiry: string; tradingsymbol: string };

function displayScore(
  score: OptionSelectionScore,
  { cashPrice, previousClose, expirySettlement, sessionsElapsed }: OptionSelectionInput,
  { expirySettlementDate, frozen }: OptionSelectionAudit['details']
): OptionSelectionDisplayScore {
  return {
    ...score,
    movementInputs: { cashPrice, previousClose, expirySettlement, sessionsElapsed, expirySettlementDate, frozen },
  };
}

export class OptionSelectionBook {
  private calculations = new WeakMap<OptionChainRow, { key: string; score: OptionSelectionDisplayScore }>();
  private latest = new Map<string, OptionSelectionAudit>();
  private pending = new Map<string, Snapshot>();
  private restoredExpiries = new Set<string>();
  private nextFlushAt = 0;
  private wasActive = false;
  private writing: Promise<void> | null = null;

  update(
    row: OptionChainRow,
    inputs: OptionSelectionInput,
    details: OptionSelectionAudit['details'],
    day: string,
    now: Date
  ) {
    const key = JSON.stringify([day, inputs, details.expirySettlementDate, details.frozen]);
    const cached = this.calculations.get(row);
    row.selectionScoreHeld = undefined;
    if (cached?.key === key) {
      row.selectionScore = cached.score;
      return;
    }
    const score = calculateOptionSelection(inputs, now.toISOString());
    row.selectionScore = displayScore(score, inputs, details);
    this.calculations.set(row, { key, score: row.selectionScore });
    if (score.status === 'complete') {
      const snapshot = { tradingsymbol: row.tradingsymbol, expiry: row.expiry, score, inputs, details };
      this.latest.set(row.tradingsymbol, snapshot);
      this.pending.set(row.tradingsymbol, snapshot);
    }
  }

  hold(row: OptionChainRow) {
    const last = this.latest.get(row.tradingsymbol);
    row.selectionScore = last ? displayScore(last.score, last.inputs, last.details) : undefined;
    row.selectionScoreHeld = last
      ? { buyerPrice: last.details.bid.price, sellValue: last.details.sellValue }
      : undefined;
  }

  async restore(expiry: string) {
    if (this.restoredExpiries.has(expiry)) return;
    try {
      const { readLatestOptionScores } = await import('./option-selection-store');
      for (const { tradingsymbol, payload } of await readLatestOptionScores(expiry)) {
        if (!this.latest.has(tradingsymbol)) this.latest.set(tradingsymbol, payload);
      }
      this.restoredExpiries.add(expiry);
    } catch (error) {
      logger.error('Could not restore saved option scores:', error);
    }
  }

  maybeFlush(active: boolean, now: number) {
    if (this.wasActive && !active) this.nextFlushAt = now;
    this.wasActive = active;
    if (this.pending.size && !this.writing && now >= this.nextFlushAt) {
      this.nextFlushAt = now + SNAPSHOT_INTERVAL_MS;
      void this.flush();
    }
  }

  async flush() {
    if (this.writing) return this.writing;
    if (!this.pending.size) return;
    const batch = [...this.pending.values()];
    this.writing = (async () => {
      try {
        const { storeOptionScores } = await import('./option-selection-store');
        await storeOptionScores(
          batch.map(({ tradingsymbol, expiry, ...payload }) => ({
            tradingsymbol,
            expiry,
            calculatedAt: payload.score.calculatedAt,
            payload,
          }))
        );
        for (const snapshot of batch) {
          if (this.pending.get(snapshot.tradingsymbol) === snapshot) this.pending.delete(snapshot.tradingsymbol);
        }
      } catch (error) {
        logger.error('Could not save option score snapshots:', error);
      }
    })();
    await this.writing;
    this.writing = null;
  }

  async shutdown() {
    await this.writing;
    await this.flush();
  }
}
