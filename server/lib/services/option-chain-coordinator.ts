import { calculateDelta } from '@server/lib/calculators/delta';
import {
  calculateReturnValue,
  calculateSellValue,
  calculateStrikePosition,
  isWithinStrikePositionBand,
} from '@server/lib/calculators/returns';
import { calculateSd, calculateSigmaN, calculateSigmaX, calculateSigmaXi } from '@server/lib/calculators/sigma';
import { logger } from '@server/lib/logger';
import { getMarketSession } from '@server/lib/market-minutes';
import { accessToken } from '@server/lib/services/access-token';
import { ensureTodayNseBans, getBannedNames } from '@server/lib/services/bans-service';
import { ClosingSession } from '@server/lib/services/closing-session';
import {
  gsecExchangeQuoteTime as exchangeQuoteTime,
  gsecRestExchangeQuoteTime as restExchangeQuoteTime,
} from '@server/lib/services/gsec-quote-time';
import {
  getEquityByName,
  getFuturesForName,
  getOptionsForNameAndExpiry,
  type DbInstrument,
} from '@server/lib/services/instrument-catalog';
import { getFullQuotes, type KiteFullQuote } from '@server/lib/services/kite';
import { marginBook } from '@server/lib/services/margin-book';
import { marketDataService } from '@server/lib/services/market-data';
import { marketMinutesCache } from '@server/lib/services/market-minutes-cache';
import { OptionSelectionBook } from '@server/lib/services/option-selection-book';
import { settlementReportUrl, StockExpirySettlements } from '@server/lib/services/stock-expiry-settlements';
import {
  instrumentQuoteKey,
  planInstrumentsForSymbol,
  type PlannedInstrument,
} from '@server/lib/services/subscription-planner';
import { NSE_STOCKS_TO_INCLUDE } from '@server/shared/config';
import type { ChainFilter } from '@server/shared/schemas/chain-filter';
import type { PriceObservation } from '@shared/types/option-selection';
import type { ChainEngineStatus, OptionChainData, OptionChainRow } from '@shared/types/types';
import type { TickFull } from 'kiteconnect-ts';

type ChainUpdateHandler = (data: OptionChainData, status: ChainEngineStatus) => void;

type InternalRow = OptionChainRow & {
  futExpiry: string;
  bidObservation: PriceObservation;
};

type EquitySnapshot = {
  symbol: string;
  quoteKey: string;
  prevClose: number;
  scoreClose?: { day: string; price: number; exchangeAt: number };
};

type SymbolInstruments = {
  options: DbInstrument[];
  futures: DbInstrument[];
};

const OI_RECHECK_MS = 60_000;
const CLOSE_RECHECK_MS = 60_000;

function restObservation(price: number, quote: KiteFullQuote | undefined, receivedAt: number): PriceObservation {
  const timestamp = restExchangeQuoteTime(quote?.timestamp);
  return { price, receivedAt, exchangeAt: timestamp ? Date.parse(timestamp) : null, source: 'kite-rest' };
}

function observationInSession(price: PriceObservation, openAt: number, now: number) {
  const time = price.exchangeAt ?? (price.source === 'kite-ticker' ? price.receivedAt : NaN);
  return time >= openAt && time <= now;
}

function readOfficialClose(
  quote: KiteFullQuote | undefined,
  session: ReturnType<typeof getMarketSession>,
  receivedAt: number
): EquitySnapshot['scoreClose'] {
  const close = quote?.ohlc?.close;
  const observation = restObservation(close ?? 0, quote, receivedAt);
  if (!close || !Number.isFinite(close) || close <= 0 || observation.exchangeAt === null) return;
  if (!observationInSession(observation, session.openAt, receivedAt)) return;
  return { day: session.day, price: close, exchangeAt: observation.exchangeAt };
}

export class OptionChainCoordinator {
  private rows = new Map<number, InternalRow>();
  private equityLtps = new Map<string, PriceObservation>();
  private closingSession = new ClosingSession<PriceObservation>();
  private equityByToken = new Map<number, EquitySnapshot>();
  private equityBySymbol = new Map<string, EquitySnapshot>();
  private settlements = new StockExpirySettlements();
  private scores = new OptionSelectionBook();
  private nextCloseCheck = 0;
  private refreshingCloses = false;
  private symbolInstruments = new Map<string, SymbolInstruments>();
  private candidates = new Map<number, PlannedInstrument>();
  // Once a candidate has OI, retain its subscription through zero-OI ticks.
  private watchedOptions = new Set<number>();
  private oiCheckedAt = 0;
  private filterVersion = 0;
  private selectionRefreshing = false;
  private filter: ChainFilter | null = null;
  private status: ChainEngineStatus['status'] = 'idle';
  private statusMessage?: string;
  private updateHandler: ChainUpdateHandler | null = null;
  private computeTimer: ReturnType<typeof setInterval> | null = null;
  private marginTimer: ReturnType<typeof setInterval> | null = null;
  private tickUnsubscribe: (() => void) | null = null;

  async init() {
    await marketMinutesCache.initializeRuntimeCache();
    await marketDataService.connect();

    this.tickUnsubscribe = marketDataService.onTick((tick) => {
      const fullTick = tick as TickFull;
      const receivedAt = Date.now();
      const timestamp = tick.mode === 'full' ? exchangeQuoteTime(fullTick.exchange_timestamp) : null;
      const exchangeAt = timestamp ? Date.parse(timestamp) : null;

      const equitySnapshot = this.equityByToken.get(fullTick.instrument_token);
      if (equitySnapshot) {
        // Capture all last-known LTPs before the first post-cutoff tick can overwrite one.
        this.closingSession.getPrices(this.equityLtps);
        const price = fullTick.last_price;
        if (price > 0) {
          this.equityLtps.set(equitySnapshot.symbol, { price, receivedAt, exchangeAt, source: 'kite-ticker' });
        }
        return;
      }

      if (tick.mode !== 'full') {
        return;
      }

      const instrument = this.candidates.get(fullTick.instrument_token);
      if (!instrument) {
        return;
      }

      const previous = this.rows.get(fullTick.instrument_token);
      const oi = fullTick.oi ?? previous?.oi ?? 0;
      if (oi <= 0) {
        this.rows.delete(fullTick.instrument_token);
        return;
      }

      // An empty book clears the bid; retaining it would keep a row above entry value.
      const bid = fullTick.depth ? (fullTick.depth.buy[0]?.price ?? 0) : (previous?.bid ?? 0);
      const observation: PriceObservation = { price: bid, receivedAt, exchangeAt, source: 'kite-ticker' };
      const row = previous ?? this.createRow(instrument, observation, oi);
      if (fullTick.depth) row.bidObservation = observation;
      row.bid = bid;
      row.oi = oi;
      row.sellValue = calculateSellValue(bid, row.lotSize);
      this.rows.set(row.instrumentToken, row);
    });

    this.computeTimer = setInterval(() => {
      this.recomputeRows();
      this.publish();
      void this.refreshSelection().catch((error) => logger.error('Failed to refresh option selection:', error));
    }, 500);

    this.marginTimer = setInterval(() => {
      void this.refreshMargins();
    }, 5000);
  }

  onUpdate(handler: ChainUpdateHandler) {
    this.updateHandler = handler;
  }

  getStatus(): ChainEngineStatus {
    return {
      status: this.status,
      message: this.statusMessage,
      filter: this.filter
        ? {
            expiry: this.filter.expiry,
            sdMultiplier: this.filter.sdMultiplier,
            entryValue: this.filter.entryValue,
          }
        : null,
      subscribedTokenCount: marketDataService.getSubscribedTokens('option-chain').size,
      rowCount: this.getEligibleRows().length,
      visibleRowCount: this.getVisibleRowCount(),
      hasAccessToken: Boolean(accessToken),
    };
  }

  async applyFilter(filter: ChainFilter) {
    const version = ++this.filterVersion;
    this.filter = filter;
    this.setStatus('warming', 'Applying filter');

    await ensureTodayNseBans();
    const bannedNames = await getBannedNames();
    const baseSymbols = filter.symbols?.length ? filter.symbols : [...NSE_STOCKS_TO_INCLUDE];
    const symbols = baseSymbols.filter((symbol) => {
      if (bannedNames.has(symbol)) {
        logger.debug(`Skipping banned symbol: ${symbol}`);
        return false;
      }
      return true;
    });
    if (version !== this.filterVersion) return;
    const symbolInstruments = new Map<string, SymbolInstruments>();

    this.setStatus('fetching_quotes', 'Fetching underlying quotes');

    const equityKeys: string[] = [];
    const equityRecords: Array<{ symbol: string; token: number; key: string }> = [];
    for (const symbol of symbols) {
      const equity = await getEquityByName(symbol);
      if (equity) {
        const key = instrumentQuoteKey(equity);
        equityKeys.push(key);
        equityRecords.push({ symbol, token: equity.instrumentToken, key });
      }
    }

    const equityQuotes = await getFullQuotes(equityKeys);
    if (version !== this.filterVersion) return;
    const equityReceivedAt = Date.now();
    const initialSession = getMarketSession(new Date(equityReceivedAt));
    const equityByToken = new Map<number, EquitySnapshot>();
    const equityLtps = new Map<string, PriceObservation>();

    for (const { symbol, token, key } of equityRecords) {
      const quote = equityQuotes[key];
      const ltp = quote?.last_price ?? 0;
      const prevClose = quote?.ohlc?.close ?? ltp;
      if (ltp <= 0) {
        continue;
      }

      equityLtps.set(symbol, restObservation(ltp, quote, equityReceivedAt));
      equityByToken.set(token, {
        symbol,
        quoteKey: key,
        prevClose,
        scoreClose: readOfficialClose(quote, initialSession, equityReceivedAt),
      });
    }

    for (const symbol of symbols) {
      const ltp = equityLtps.get(symbol)?.price ?? 0;
      if (ltp <= 0) {
        continue;
      }

      const [options, futures] = await Promise.all([
        getOptionsForNameAndExpiry(symbol, filter.expiry),
        getFuturesForName(symbol),
      ]);

      symbolInstruments.set(symbol, { options, futures });
    }

    if (version !== this.filterVersion) return;
    const planned = this.planSelection(filter, symbolInstruments, equityLtps);
    this.setStatus('fetching_quotes', 'Fetching option quotes and filtering OI');

    const quoteKeys = planned.map((instrument) => instrumentQuoteKey(instrument));
    const fullQuotes = await getFullQuotes(quoteKeys);
    const optionsReceivedAt = Date.now();
    if (!getMarketSession(new Date(optionsReceivedAt)).active) await this.scores.restore(filter.expiry);
    if (version !== this.filterVersion) return;

    const withOi = planned.filter((instrument) => {
      const quote = fullQuotes[instrumentQuoteKey(instrument)];
      return quote && (quote.oi ?? 0) > 0;
    });

    const optionTokens = new Set(withOi.map((instrument) => instrument.instrumentToken));
    const equityTokens = new Set(equityByToken.keys());
    this.setStatus('subscribing', `Subscribing to ${optionTokens.size} options and ${equityTokens.size} equities`);
    try {
      marketDataService.setSubscriptions('option-chain', { full: [...optionTokens], ltp: [...equityTokens] });
    } catch (error) {
      if (error instanceof Error) this.setStatus('error', error.message);
      throw error;
    }

    this.symbolInstruments = symbolInstruments;
    this.equityByToken = equityByToken;
    this.equityBySymbol = new Map([...equityByToken.values()].map((snapshot) => [snapshot.symbol, snapshot]));
    this.nextCloseCheck = 0;
    this.equityLtps = equityLtps;
    this.candidates = new Map(planned.map((instrument) => [instrument.instrumentToken, instrument]));
    this.watchedOptions = optionTokens;
    this.oiCheckedAt = Date.now();
    this.rows.clear();
    for (const instrument of withOi) {
      const quote = fullQuotes[instrumentQuoteKey(instrument)]!;
      const bid = quote.depth?.buy?.[0]?.price ?? 0;
      const row = this.createRow(instrument, restObservation(bid, quote, optionsReceivedAt), quote.oi ?? 0);
      this.rows.set(row.instrumentToken, row);
    }

    marginBook.markPending(withOi.map((instrument) => instrument.tradingsymbol));
    await this.refreshMargins();
    if (version !== this.filterVersion) return;
    this.recomputeRows();

    this.setStatus('ready');
  }

  private planSelection(
    filter: ChainFilter,
    catalog = this.symbolInstruments,
    ltps = this.equityLtps
  ): PlannedInstrument[] {
    // Preserve the current chain's cutoff prices even when new REST quotes replace its map.
    this.closingSession.getPrices(this.equityLtps);
    const { ltps: selectionLtps, frozen } = this.closingSession.getPrices(ltps);
    return [...catalog].flatMap(([symbol, { options, futures }]) => {
      const ltp = selectionLtps.get(symbol)?.price ?? 0;
      if (ltp <= 0) return [];
      return planInstrumentsForSymbol(symbol, filter.expiry, filter.sdMultiplier, options, futures, ltp).filter(
        (instrument) => !frozen || !isWithinStrikePositionBand(instrument.strike!, ltp, true)
      );
    });
  }

  private async refreshSelection() {
    if (this.status !== 'ready' || !this.filter || this.selectionRefreshing) return;
    this.selectionRefreshing = true;
    const version = this.filterVersion;
    try {
      const planned = this.planSelection(this.filter);
      // Poll initially zero-OI candidates sparingly, without spending ticker slots on them.
      const recheckOi = Date.now() - this.oiCheckedAt >= OI_RECHECK_MS;
      const additions = planned.filter(
        (instrument) =>
          !this.candidates.has(instrument.instrumentToken) ||
          (recheckOi && !this.watchedOptions.has(instrument.instrumentToken))
      );
      const quotes = additions.length ? await getFullQuotes(additions.map(instrumentQuoteKey)) : {};
      const receivedAt = Date.now();
      if (version !== this.filterVersion || this.status !== 'ready') return;
      if (recheckOi) this.oiCheckedAt = Date.now();

      // Prices (or the filter) may have moved while the REST request was in flight.
      const latest = this.planSelection(this.filter);
      const candidates = new Map(
        latest
          .filter(
            (instrument) => this.candidates.has(instrument.instrumentToken) || quotes[instrumentQuoteKey(instrument)]
          )
          .map((instrument) => [instrument.instrumentToken, instrument])
      );
      const watchedOptions = new Set(
        [...candidates.values()]
          .filter(
            (instrument) =>
              this.watchedOptions.has(instrument.instrumentToken) ||
              (quotes[instrumentQuoteKey(instrument)]?.oi ?? 0) > 0
          )
          .map((instrument) => instrument.instrumentToken)
      );
      const changed =
        candidates.size !== this.candidates.size ||
        [...candidates.keys()].some((token) => !this.candidates.has(token)) ||
        watchedOptions.size !== this.watchedOptions.size ||
        [...watchedOptions].some((token) => !this.watchedOptions.has(token));
      if (!changed) return;

      marketDataService.setSubscriptions('option-chain', {
        full: [...watchedOptions],
        ltp: [...this.equityByToken.keys()],
      });
      for (const token of this.rows.keys()) {
        if (!candidates.has(token)) this.rows.delete(token);
      }
      for (const [token, instrument] of candidates) {
        if (this.watchedOptions.has(token)) continue;
        const quote = quotes[instrumentQuoteKey(instrument)];
        if (quote && (quote.oi ?? 0) > 0) {
          const bid = restObservation(quote.depth?.buy[0]?.price ?? 0, quote, receivedAt);
          this.rows.set(token, this.createRow(instrument, bid, quote.oi!));
        }
      }
      this.candidates = candidates;
      this.watchedOptions = watchedOptions;
      marginBook.markPending([...this.rows.values()].map((row) => row.tradingsymbol));
      this.recomputeRows();
      this.publish();
    } finally {
      this.selectionRefreshing = false;
    }
  }

  async updateSdMultiplier(value: number) {
    if (!this.filter) {
      return false;
    }

    await this.applyFilter({ ...this.filter, sdMultiplier: value });
    return true;
  }

  getSnapshot(): OptionChainData {
    const snapshot: OptionChainData = {};

    for (const row of this.getEligibleRows()) {
      const { futExpiry: _futExpiry, bidObservation: _bidObservation, ...publicRow } = row;
      snapshot[row.instrumentToken] = publicRow;
    }

    return snapshot;
  }

  getVisibleRowCount(): number {
    const entryValue = this.filter?.entryValue ?? 0;
    return this.getEligibleRows().filter((row) => (row.selectionScoreHeld?.sellValue ?? row.sellValue) >= entryValue)
      .length;
  }

  private getEligibleRows(): InternalRow[] {
    const { ltps, frozen } = this.closingSession.getPrices(this.equityLtps);
    return [...this.rows.values()].filter(
      (row) =>
        !isWithinStrikePositionBand(row.strike, row.underlyingLtp) &&
        (!frozen || !isWithinStrikePositionBand(row.strike, ltps.get(row.name)?.price ?? row.underlyingLtp, true))
    );
  }

  private createRow(instrument: PlannedInstrument, bidObservation: PriceObservation, oi: number): InternalRow {
    const bid = bidObservation.price;
    return {
      instrumentToken: instrument.instrumentToken,
      tradingsymbol: instrument.tradingsymbol,
      name: instrument.name,
      expiry: instrument.expiry!,
      strike: instrument.strike!,
      instrumentType: instrument.instrumentType as 'CE' | 'PE',
      lotSize: instrument.lotSize!,
      tickSize: instrument.tickSize!,
      av: instrument.av ?? 0,
      dv: instrument.dv ?? 0,
      underlyingLtp: instrument.underlyingLtp,
      futExpiry: instrument.futExpiry,
      bid,
      bidObservation,
      sellValue: calculateSellValue(bid, instrument.lotSize!),
      strikePosition: calculateStrikePosition(instrument.strike!, instrument.underlyingLtp),
      orderMargin: 0,
      returnValue: 0,
      sd: 0,
      sigmaN: 0,
      sigmaX: 0,
      sigmaXI: 0,
      delta: 0,
      oi,
      marginStatus: 'loading',
    };
  }

  private recomputeRows() {
    const now = new Date();
    const session = getMarketSession(now);
    const active = session.active && marketDataService.isConnected();
    if (this.rows.size === 0) {
      this.scores.maybeFlush(active, +now);
      return;
    }

    const marketMinutesInLastYear = marketMinutesCache.getMarketMinutesInLastYear();
    const { ltps, frozen } = this.closingSession.getPrices(this.equityLtps, now);
    const settlement = active ? this.settlements.forSession(session.day, +now) : null;
    if (active) this.refreshScoreCloses(session, +now);

    for (const row of this.rows.values()) {
      const underlying = ltps.get(row.name);
      const equityLtp = underlying?.price ?? row.underlyingLtp;
      const equitySnapshot = this.equityBySymbol.get(row.name);
      row.underlyingLtp = equityLtp;
      row.gainLossPercent = equitySnapshot
        ? equitySnapshot.prevClose > 0
          ? ((equityLtp - equitySnapshot.prevClose) * 100) / equitySnapshot.prevClose
          : 0
        : undefined;

      const prevStrikePosition = row.strikePosition;
      row.strikePosition = calculateStrikePosition(row.strike, equityLtp);
      row.strikePositionChange = prevStrikePosition > 0 ? row.strikePosition - prevStrikePosition : 0;
      row.sellValue = calculateSellValue(row.bid, row.lotSize);

      if (row.av > 0) {
        const marketMinutesTillExpiry = marketMinutesCache.getMarketMinutesTillExpiry(row.expiry);
        const sigma = calculateSd(row.av, marketMinutesInLastYear, marketMinutesTillExpiry);
        // SD multiplier applies only to strike-selection bounds, not per-row sigma display.
        const sigmaN = calculateSigmaN(sigma, 1);
        const sigmaX = calculateSigmaX(sigmaN, marketMinutesInLastYear, marketMinutesTillExpiry);
        const sigmaXI = calculateSigmaXi(sigmaN, sigmaX, row.instrumentType);

        row.sd = sigma;
        row.sigmaN = sigmaN;
        row.sigmaX = sigmaX;
        row.sigmaXI = sigmaXI;

        const timeToExpiry = marketMinutesTillExpiry / marketMinutesInLastYear;
        row.delta = calculateDelta(equityLtp, row.strike, row.av, timeToExpiry, row.instrumentType);
      }

      const marginEntry = marginBook.getMargin(row.tradingsymbol);
      if (marginEntry?.status === 'ready' && marginEntry.price === row.bid && marginEntry.quantity === row.lotSize) {
        row.orderMargin = marginEntry.margin;
        row.marginStatus = 'ready';
        row.returnValue = calculateReturnValue(row.sellValue, marginEntry.margin);
      } else if (marginEntry?.status === 'error') {
        row.marginStatus = 'error';
      } else {
        row.marginStatus = 'loading';
      }

      if (!settlement) {
        this.scores.hold(row);
        continue;
      }

      const close = equitySnapshot?.scoreClose;
      const matchedMargin =
        row.marginStatus === 'ready' &&
        marginEntry &&
        marginEntry.margin > 0 &&
        marginEntry.updatedAt >= session.openAt;
      const validBid = row.bid > 0 && observationInSession(row.bidObservation, session.openAt, +now);
      const validUnderlying = underlying && observationInSession(underlying, session.openAt, +now);
      this.scores.update(
        row,
        {
          cashPrice: validUnderlying ? underlying.price : null,
          strikePositionPct: row.strikePosition,
          sigmaXiPct: row.sigmaXI,
          rvPct: matchedMargin && validBid ? row.returnValue : null,
          delta: validUnderlying && row.sigmaXI > 0 ? row.delta : null,
          dailyVolatility: row.dv,
          previousClose: close?.day === session.day ? close.price : null,
          expirySettlement: settlement.report?.prices.get(row.name) ?? null,
          sessionsElapsed: settlement.sessionsElapsed,
        },
        {
          underlying: underlying ?? null,
          bid: row.bidObservation,
          sellValue: row.sellValue,
          lotSize: row.lotSize,
          margin: matchedMargin ? marginEntry.margin : null,
          marginUpdatedAt: matchedMargin ? marginEntry.updatedAt : null,
          officialCloseQuoteAt: close?.day === session.day ? close.exchangeAt : null,
          expirySettlementDate: settlement.expiry,
          expirySettlementSource: settlement.report?.source ?? settlementReportUrl(settlement.expiry),
          expirySettlementFetchedAt: settlement.report?.fetchedAt ?? null,
          frozen,
        },
        session.day,
        now
      );
    }
    this.scores.maybeFlush(active, +now);
  }

  private refreshScoreCloses(session: ReturnType<typeof getMarketSession>, now: number) {
    if (now < this.nextCloseCheck || this.refreshingCloses) return;
    const missing = [...this.equityBySymbol.values()].filter((snapshot) => snapshot.scoreClose?.day !== session.day);
    this.nextCloseCheck = now + CLOSE_RECHECK_MS;
    if (!missing.length) return;

    this.refreshingCloses = true;
    const version = this.filterVersion;
    void getFullQuotes(missing.map((snapshot) => snapshot.quoteKey))
      .then((quotes) => {
        if (version !== this.filterVersion) return;
        const receivedAt = Date.now();
        const currentSession = getMarketSession(new Date(receivedAt));
        if (currentSession.day !== session.day) return;
        for (const snapshot of missing) {
          snapshot.scoreClose = readOfficialClose(quotes[snapshot.quoteKey], currentSession, receivedAt);
        }
      })
      .catch((error) => logger.error('Could not refresh official closes for option scores:', error))
      .finally(() => {
        this.refreshingCloses = false;
      });
  }

  private async refreshMargins() {
    const orders = [...this.rows.values()].map((row) => ({
      tradingsymbol: row.tradingsymbol,
      quantity: row.lotSize,
      price: row.bid,
    }));
    await marginBook.refresh(orders);
    this.recomputeRows();
    this.publish();
  }

  private setStatus(status: ChainEngineStatus['status'], message?: string) {
    this.status = status;
    this.statusMessage = message;
    this.publish();
  }

  private publish() {
    this.updateHandler?.(this.getSnapshot(), this.getStatus());
  }

  async shutdown() {
    ++this.filterVersion;
    this.status = 'idle';
    if (this.computeTimer) {
      clearInterval(this.computeTimer);
    }
    if (this.marginTimer) {
      clearInterval(this.marginTimer);
    }
    this.tickUnsubscribe?.();
    marketDataService.disconnect();
    await this.scores.shutdown();
  }
}

export const optionChainCoordinator = new OptionChainCoordinator();
