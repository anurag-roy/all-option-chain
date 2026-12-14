import { logger } from '@server/lib/logger';
import { countTradingSessions, previousStockExpiry } from '@server/lib/market-minutes';

const RETRY_MS = 5 * 60_000;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function settlementReportUrl(expiry: string): string {
  const [year, month, day] = expiry.split('-');
  return `https://archives.nseindia.com/archives/nsccl/sett/FOSett_prce_${day}${month}${year}.csv`;
}

export function parseExpirySettlements(csv: string, expiry: string): Map<string, number> {
  const [year, month, day] = expiry.split('-');
  const reportDate = `${day}-${MONTHS[Number(month) - 1]}-${year}`;
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const fields = (line: string) => line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''));
  if (
    fields(header ?? '')
      .slice(0, 5)
      .join(',') !== 'DATE,INSTRUMENT,UNDERLYING,EXPIRY DATE,MTM SETTLEMENT PRICE'
  ) {
    throw new Error('Unexpected NSE Clearing settlement report header');
  }
  const prices = new Map<string, number>();
  const conflicts = new Set<string>();
  for (const line of lines) {
    const [date, instrument, symbol, contractExpiry, rawPrice] = fields(line);
    if (date !== reportDate || instrument !== 'FUTSTK' || contractExpiry !== reportDate || !symbol) continue;
    const price = Number(rawPrice);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (prices.has(symbol) && prices.get(symbol) !== price) conflicts.add(symbol);
    prices.set(symbol, price);
  }
  for (const symbol of conflicts) prices.delete(symbol);
  if (!prices.size) throw new Error(`No valid expiring stock futures in the ${expiry} NSE Clearing report`);
  return prices;
}

export class StockExpirySettlements {
  private day = '';
  private expiry = '';
  private sessionsElapsed = 0;
  private report: { expiry: string; prices: Map<string, number>; source: string; fetchedAt: string } | null = null;
  private nextAttemptAt = 0;
  private loading = false;

  forSession(day: string, now: number) {
    if (this.day !== day) {
      this.day = day;
      const expiry = previousStockExpiry(day);
      if (expiry !== this.expiry) this.nextAttemptAt = 0;
      this.expiry = expiry;
      this.sessionsElapsed = countTradingSessions(expiry, day);
    }
    if (this.report?.expiry !== this.expiry && !this.loading && now >= this.nextAttemptAt) {
      this.nextAttemptAt = now + RETRY_MS;
      void this.load(this.expiry);
    }
    return {
      expiry: this.expiry,
      sessionsElapsed: this.sessionsElapsed,
      report: this.report?.expiry === this.expiry ? this.report : null,
    };
  }

  private async load(expiry: string) {
    this.loading = true;
    try {
      const archive = settlementReportUrl(expiry);
      const errors: unknown[] = [];
      for (const source of [archive, archive.replace('://archives.', '://nsearchives.')]) {
        try {
          const response = await fetch(source, { signal: AbortSignal.timeout(8_000) });
          if (!response.ok) throw new Error(`HTTP ${response.status} from ${source}`);
          const prices = parseExpirySettlements(await response.text(), expiry);
          this.report = { expiry, prices, source, fetchedAt: new Date().toISOString() };
          return;
        } catch (error) {
          errors.push(error);
        }
      }
      logger.error(`Could not load NSE Clearing stock expiry settlements for ${expiry}:`, errors);
    } finally {
      this.loading = false;
    }
  }
}
