import type { OptionSelectionInput, OptionSelectionScore } from '@shared/types/option-selection';

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
const isPositive = (value: number | null): value is number => value !== null && Number.isFinite(value) && value > 0;

export function calculateOptionSelection(input: OptionSelectionInput, calculatedAt: string): OptionSelectionScore {
  const { cashPrice, strikePositionPct, sigmaXiPct, rvPct, delta, dailyVolatility, previousClose, expirySettlement } =
    input;
  // Both percentages use the same cash-price basis, which cancels in the ratio.
  const trueSd =
    isPositive(cashPrice) && Number.isFinite(strikePositionPct) && strikePositionPct >= 0 && isPositive(sigmaXiPct)
      ? strikePositionPct / sigmaXiPct
      : null;
  const rv = rvPct !== null && Number.isFinite(rvPct) && rvPct >= 0 ? rvPct : null;
  const absoluteDelta = delta !== null && Number.isFinite(delta) ? Math.abs(delta) : null;
  const dailySdPoints =
    isPositive(previousClose) && isPositive(dailyVolatility) ? previousClose * dailyVolatility : null;
  const idm =
    isPositive(cashPrice) && isPositive(previousClose) && isPositive(dailySdPoints)
      ? Math.abs(cashPrice - previousClose) / dailySdPoints
      : null;
  const sdm =
    isPositive(cashPrice) &&
    isPositive(expirySettlement) &&
    isPositive(dailySdPoints) &&
    Number.isInteger(input.sessionsElapsed) &&
    input.sessionsElapsed > 0
      ? Math.abs(cashPrice - expirySettlement) / (dailySdPoints * Math.sqrt(input.sessionsElapsed))
      : null;
  const combinedImSdm = idm === null || sdm === null ? null : clamp(idm + sdm, 5);
  const points = {
    trueSd: trueSd === null ? null : 35 * clamp((trueSd - 1) / 3.99, 1),
    rv: rv === null ? null : 25 * clamp(rv, 1),
    delta: absoluteDelta === null ? null : 20 * (1 - clamp(absoluteDelta, 1)),
    movement: combinedImSdm === null ? null : 4 * combinedImSdm,
  };
  const total =
    points.trueSd === null || points.rv === null || points.delta === null || points.movement === null
      ? null
      : points.trueSd + points.rv + points.delta + points.movement;

  return {
    calculatedAt,
    status: total === null ? 'incomplete' : 'complete',
    total,
    trueSd,
    rvPct: rv,
    absoluteDelta,
    idm,
    sdm,
    combinedImSdm,
    dailySdPoints,
    points,
  };
}
