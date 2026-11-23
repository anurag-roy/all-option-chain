const BID_BALANCE = 0.05;

export const calculateSellValue = (bid: number, lotSize: number) => (bid - BID_BALANCE) * lotSize;

export const calculateStrikePosition = (strike: number, ltp: number) => (Math.abs(strike - ltp) * 100) / ltp;

/** Compare against the 2.5% bounds without subtracting decimal prices. */
export function isWithinStrikePositionBand(strike: number, ltp: number, includeBoundaries = false): boolean {
  const scaledStrike = strike * 1000;
  const lowerBound = ltp * 975;
  const upperBound = ltp * 1025;
  return includeBoundaries
    ? scaledStrike >= lowerBound && scaledStrike <= upperBound
    : scaledStrike > lowerBound && scaledStrike < upperBound;
}

export const calculateReturnValue = (sellValue: number, orderMargin: number) => {
  if (orderMargin <= 0) {
    return 0;
  }
  return (sellValue * 100) / orderMargin;
};
