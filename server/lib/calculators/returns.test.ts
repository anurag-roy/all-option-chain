import {
  calculateReturnValue,
  calculateSellValue,
  calculateStrikePosition,
  isWithinStrikePositionBand,
} from '@server/lib/calculators/returns';
import { describe, expect, it } from 'vitest';

describe('returns calculators', () => {
  it('subtracts bid balance and scales by lot size for sell value', () => {
    expect(calculateSellValue(10, 50)).toBe((10 - 0.05) * 50);
  });

  it('computes strike position as percent distance from LTP', () => {
    expect(calculateStrikePosition(110, 100)).toBe(10);
  });

  it.each([
    [97.49, 100, false, false],
    [97.5, 100, false, true],
    [97.51, 100, true, true],
    [100, 100, true, true],
    [102.49, 100, true, true],
    [102.5, 100, false, true],
    [102.51, 100, false, false],
    [2.05, 2, false, true],
  ])('checks the 2.5%% band for strike %s and LTP %s', (strike, ltp, inside, insideOrBoundary) => {
    expect(isWithinStrikePositionBand(strike, ltp)).toBe(inside);
    expect(isWithinStrikePositionBand(strike, ltp, true)).toBe(insideOrBoundary);
  });

  it('computes return value as sell value over margin', () => {
    expect(calculateReturnValue(500, 10_000)).toBe(5);
  });

  it('returns 0 return when margin is non-positive', () => {
    expect(calculateReturnValue(500, 0)).toBe(0);
    expect(calculateReturnValue(500, -100)).toBe(0);
  });
});
