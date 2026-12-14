import {
  clearHolidayCacheForTests,
  countTradingSessions,
  getMarketSession,
  previousStockExpiry,
  setHolidayCacheForTests,
} from '@server/lib/market-minutes';
import { afterEach, describe, expect, it } from 'vitest';
import { parseExpirySettlements } from './stock-expiry-settlements';

afterEach(clearHolidayCacheForTests);

describe('NSE option score reference dates', () => {
  it('rolls only after the holiday-adjusted NSE expiry and counts the first session at the open', () => {
    setHolidayCacheForTests(['2026-11-24']);
    expect(previousStockExpiry('2026-11-23')).toBe('2026-10-27');
    expect(previousStockExpiry('2026-11-25')).toBe('2026-11-23');
    expect(previousStockExpiry('2027-01-01')).toBe('2026-12-29');
    expect(countTradingSessions('2026-11-23', '2026-11-25')).toBe(1);
    expect(countTradingSessions('2026-11-23', '2026-11-30')).toBe(4);
    expect(getMarketSession(new Date('2026-11-25T09:14:59+05:30')).active).toBe(false);
    expect(getMarketSession(new Date('2026-11-25T09:15:00+05:30')).active).toBe(true);
  });

  it('uses only stock futures on their actual expiry and excludes conflicting records', () => {
    const csv = [
      'DATE,INSTRUMENT,UNDERLYING,EXPIRY DATE,MTM SETTLEMENT PRICE',
      '23-NOV-2026,FUTSTK,INFY,23-NOV-2026,1103.40',
      '23-NOV-2026,FUTSTK,INFY,26-NOV-2026,1110',
      '23-NOV-2026,FUTSTK,INFY,29-DEC-2026,1120',
      '23-NOV-2026,OPTSTK,INFY,23-NOV-2026,5',
      '23-NOV-2026,FUTSTK,TEST,23-NOV-2026,99',
      '23-NOV-2026,FUTSTK,TEST,23-NOV-2026,100',
      '26-NOV-2026,FUTSTK,OTHER,26-NOV-2026,101',
    ].join('\r\n');
    expect([...parseExpirySettlements(csv, '2026-11-23')]).toEqual([['INFY', 1103.4]]);
    expect(() => parseExpirySettlements(csv, '2026-11-25')).toThrow('No valid expiring stock futures');
  });
});
