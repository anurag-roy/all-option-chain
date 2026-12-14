export type OptionSelectionInput = {
  cashPrice: number | null;
  strikePositionPct: number;
  sigmaXiPct: number;
  rvPct: number | null;
  delta: number | null;
  dailyVolatility: number;
  previousClose: number | null;
  expirySettlement: number | null;
  sessionsElapsed: number;
};

export type OptionSelectionScore = {
  calculatedAt: string;
  status: 'complete' | 'incomplete';
  total: number | null;
  trueSd: number | null;
  rvPct: number | null;
  absoluteDelta: number | null;
  idm: number | null;
  sdm: number | null;
  combinedImSdm: number | null;
  dailySdPoints: number | null;
  points: {
    trueSd: number | null;
    rv: number | null;
    delta: number | null;
    movement: number | null;
  };
};

export type OptionSelectionDisplayScore = OptionSelectionScore & {
  movementInputs: Pick<OptionSelectionInput, 'cashPrice' | 'previousClose' | 'expirySettlement' | 'sessionsElapsed'> & {
    expirySettlementDate: string;
    frozen: boolean;
  };
};

export type PriceObservation = {
  price: number;
  receivedAt: number;
  exchangeAt: number | null;
  source: 'kite-rest' | 'kite-ticker';
};

export type OptionSelectionAudit = {
  score: OptionSelectionScore;
  inputs: OptionSelectionInput;
  details: {
    underlying: PriceObservation | null;
    bid: PriceObservation;
    sellValue: number;
    lotSize: number;
    margin: number | null;
    marginUpdatedAt: number | null;
    officialCloseQuoteAt: number | null;
    expirySettlementDate: string;
    expirySettlementSource: string;
    expirySettlementFetchedAt: string | null;
    frozen: boolean;
  };
};
