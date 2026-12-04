import type { MarketQuoteService, LiveQuote } from '../marketQuoteService.js';
import {
  getIndexedCollection,
  StorageUnavailableError
} from './mongoClient.js';

export const PAPER_STARTING_BALANCE_USD = 100_000;

export interface PaperPosition {
  symbol: string; // e.g. 'SOL/USDC'
  unit: string; // e.g. 'SOL'
  quantity: number; // > 0 LONG, < 0 SHORT
  avgEntryPrice: number;
  updatedAt: number;
}

export interface PaperTradeRecord {
  id: string;
  timestamp: number;
  symbol: string;
  unit: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  quantity: number;
  price: number;
  notionalUsd: number;
  realizedPnlUsd: number;
  source: 'AI_AGENT' | 'MANUAL' | 'RULE_TRIGGER' | 'MCP';
  aiModel?: string;
  reasoning?: string;
  correlationId?: string;
  previewId?: string;
  priceSource?: 'backpack' | 'binance';
}

export interface PaperPortfolioState {
  firebaseUid: string;
  startingBalanceUsd: number;
  cashBalanceUsd: number;
  realizedPnlUsd: number;
  positions: Record<string, PaperPosition>;
  trades: PaperTradeRecord[];
  updatedAt: number;
  version: number;
}

export interface PaperPortfolioDocument extends PaperPortfolioState {
  createdAt: Date;
  updatedAtDate: Date;
}

export interface PaperPortfolioCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<PaperPortfolioDocument | null>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { upsert?: boolean; returnDocument?: 'after' | 'before' }
  ): Promise<PaperPortfolioDocument | null>;
}

export class PaperTradeValidationError extends Error {
  public readonly code: string;
  constructor(message: string, code = 'PAPER_VALIDATION_ERROR') {
    super(message);
    this.name = 'PaperTradeValidationError';
    this.code = code;
  }
}

export class PortfolioConflictError extends Error {
  public readonly code = 'PORTFOLIO_CONFLICT' as const;
  public readonly httpStatus = 409 as const;
  constructor(message = 'Paper portfolio state changed concurrently; please refresh preview') {
    super(message);
    this.name = 'PortfolioConflictError';
  }
}

async function getPaperPortfoliosCollection() {
  return getIndexedCollection<PaperPortfolioDocument>('paper_portfolios', async (col) => {
    await col.createIndex({ firebaseUid: 1 }, { unique: true });
  });
}

export function createInitialPaperPortfolio(firebaseUid: string): PaperPortfolioState {
  return {
    firebaseUid,
    startingBalanceUsd: PAPER_STARTING_BALANCE_USD,
    cashBalanceUsd: PAPER_STARTING_BALANCE_USD,
    realizedPnlUsd: 0,
    positions: {},
    trades: [],
    updatedAt: Date.now(),
    version: 0
  };
}

function toPaperPortfolioState(doc: PaperPortfolioDocument): PaperPortfolioState {
  return {
    firebaseUid: doc.firebaseUid,
    startingBalanceUsd: Number(doc.startingBalanceUsd ?? PAPER_STARTING_BALANCE_USD),
    cashBalanceUsd: Number(doc.cashBalanceUsd ?? PAPER_STARTING_BALANCE_USD),
    realizedPnlUsd: Number(doc.realizedPnlUsd ?? 0),
    positions: doc.positions ? { ...doc.positions } : {},
    trades: Array.isArray(doc.trades) ? [...doc.trades] : [],
    updatedAt: Number(doc.updatedAt ?? Date.now()),
    version: Number(doc.version ?? 0)
  };
}

function roundUsd(value: number): number {
  return Number(value.toFixed(4));
}

function roundQty(value: number): number {
  return Number(value.toFixed(6));
}

export interface ExecutePaperTradeInput {
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType?: 'MARKET' | 'LIMIT';
  quantity: number;
  price: number;
  source: 'AI_AGENT' | 'MANUAL' | 'RULE_TRIGGER' | 'MCP';
  aiModel?: string;
  reasoning?: string;
  correlationId?: string;
  previewId?: string;
  priceSource?: 'backpack' | 'binance';
}

/**
 * Pure portfolio state transition supporting LONG, SHORT, partial closes, and flips.
 * Rejects LIMIT orders until resting-limit semantics exist in paper mode.
 * Ensures cashBalanceUsd + open position collateral/equity + PnL reconcile cleanly.
 */
export function applyPaperTradeToState(
  state: PaperPortfolioState,
  input: ExecutePaperTradeInput
): { nextState: PaperPortfolioState; trade: PaperTradeRecord } {
  const orderType = String(input.orderType || 'MARKET').toUpperCase();
  if (orderType === 'LIMIT') {
    throw new PaperTradeValidationError(
      'LIMIT orders are not supported in paper mode; only MARKET orders are supported.',
      'UNSUPPORTED_ORDER_TYPE'
    );
  }
  if (orderType !== 'MARKET') {
    throw new PaperTradeValidationError(
      `Unsupported paper orderType: ${String(input.orderType)}. Expected MARKET.`,
      'UNSUPPORTED_ORDER_TYPE'
    );
  }

  const symbol = input.symbol.trim().toUpperCase().replace('_', '/');
  const unit = symbol.split('/')[0] || symbol;
  const qty = Number(input.quantity);
  const price = Number(input.price);

  if (!Number.isFinite(qty) || qty <= 0) {
    throw new PaperTradeValidationError('Trade quantity must be greater than 0.');
  }
  if (!Number.isFinite(price) || price <= 0) {
    throw new PaperTradeValidationError('Trade execution price must be greater than 0.');
  }

  let cash = state.cashBalanceUsd;
  let realizedPnl = state.realizedPnlUsd;
  const positions: Record<string, PaperPosition> = { ...state.positions };
  const existing = positions[symbol];
  const prevQty = existing?.quantity ?? 0;
  const prevAvg = existing?.avgEntryPrice ?? 0;

  let tradeRealizedPnl = 0;
  const now = Date.now();

  if (input.side === 'BUY') {
    if (prevQty < 0) {
      // Covering SHORT first
      const shortAbs = Math.abs(prevQty);
      const coverQty = Math.min(qty, shortAbs);
      const coverPnl = (prevAvg - price) * coverQty;
      const releasedCollateral = prevAvg * coverQty;
      cash += releasedCollateral + coverPnl;
      tradeRealizedPnl += coverPnl;
      realizedPnl += coverPnl;

      const excessBuyQty = roundQty(qty - coverQty);
      if (excessBuyQty > 0) {
        const excessCost = excessBuyQty * price;
        if (cash < excessCost) {
          throw new PaperTradeValidationError(
            `Insufficient paper USD balance. Available $${cash.toFixed(2)}, required $${excessCost.toFixed(2)}.`
          );
        }
        cash -= excessCost;
        positions[symbol] = {
          symbol,
          unit,
          quantity: excessBuyQty,
          avgEntryPrice: price,
          updatedAt: now
        };
      } else {
        const remainingShort = roundQty(prevQty + coverQty);
        if (Math.abs(remainingShort) < 1e-6) {
          delete positions[symbol];
        } else {
          positions[symbol] = {
            symbol,
            unit,
            quantity: remainingShort,
            avgEntryPrice: prevAvg,
            updatedAt: now
          };
        }
      }
    } else {
      // Opening or adding to LONG
      const costUsd = qty * price;
      if (cash + 1e-6 < costUsd) {
        throw new PaperTradeValidationError(
          `Insufficient paper USD balance. Available $${cash.toFixed(2)}, required $${costUsd.toFixed(2)}.`
        );
      }
      cash = Math.max(0, cash - costUsd);
      const nextQty = roundQty(prevQty + qty);
      const nextAvg = ((prevQty * prevAvg) + costUsd) / nextQty;
      positions[symbol] = {
        symbol,
        unit,
        quantity: nextQty,
        avgEntryPrice: Number(nextAvg.toFixed(6)),
        updatedAt: now
      };
    }
  } else {
    // SELL
    if (prevQty > 0) {
      // Closing LONG first
      const closeQty = Math.min(qty, prevQty);
      const closePnl = (price - prevAvg) * closeQty;
      const proceeds = price * closeQty;
      cash += proceeds;
      tradeRealizedPnl += closePnl;
      realizedPnl += closePnl;

      const excessSellQty = roundQty(qty - closeQty);
      if (excessSellQty > 0) {
        const shortCollateral = excessSellQty * price;
        if (cash < shortCollateral) {
          throw new PaperTradeValidationError(
            `Insufficient paper USD margin to flip short. Available $${cash.toFixed(2)}, required $${shortCollateral.toFixed(2)}.`
          );
        }
        cash -= shortCollateral;
        positions[symbol] = {
          symbol,
          unit,
          quantity: -excessSellQty,
          avgEntryPrice: price,
          updatedAt: now
        };
      } else {
        const remainingLong = roundQty(prevQty - closeQty);
        if (remainingLong < 1e-6) {
          delete positions[symbol];
        } else {
          positions[symbol] = {
            symbol,
            unit,
            quantity: remainingLong,
            avgEntryPrice: prevAvg,
            updatedAt: now
          };
        }
      }
    } else {
      // Opening or adding to SHORT (locks 1x collateral from paper cash)
      const marginUsd = qty * price;
      if (cash + 1e-6 < marginUsd) {
        throw new PaperTradeValidationError(
          `Insufficient paper USD margin. Available $${cash.toFixed(2)}, required $${marginUsd.toFixed(2)}.`
        );
      }
      cash = Math.max(0, cash - marginUsd);
      const prevShortAbs = Math.abs(prevQty);
      const nextShortAbs = roundQty(prevShortAbs + qty);
      const nextAvg = ((prevShortAbs * prevAvg) + marginUsd) / nextShortAbs;
      positions[symbol] = {
        symbol,
        unit,
        quantity: -nextShortAbs,
        avgEntryPrice: Number(nextAvg.toFixed(6)),
        updatedAt: now
      };
    }
  }

  const suffix = (globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % 900) + 100;
  const trade: PaperTradeRecord = {
    id: `PPR-${now.toString().slice(-6)}-${suffix}`,
    timestamp: now,
    symbol,
    unit,
    side: input.side,
    orderType: 'MARKET',
    quantity: roundQty(qty),
    price,
    notionalUsd: roundUsd(qty * price),
    realizedPnlUsd: roundUsd(tradeRealizedPnl),
    source: input.source,
    ...(input.aiModel ? { aiModel: input.aiModel } : {}),
    ...(input.reasoning ? { reasoning: input.reasoning } : {}),
    ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    ...(input.previewId ? { previewId: input.previewId } : {}),
    ...(input.priceSource ? { priceSource: input.priceSource } : {})
  };

  const nextState: PaperPortfolioState = {
    firebaseUid: state.firebaseUid,
    startingBalanceUsd: state.startingBalanceUsd,
    cashBalanceUsd: roundUsd(cash),
    realizedPnlUsd: roundUsd(realizedPnl),
    positions,
    trades: [trade, ...state.trades].slice(0, 500),
    updatedAt: now,
    version: (state.version ?? 0) + 1
  };

  return { nextState, trade };
}

export interface EnrichedPaperPositionSummary extends PaperPosition {
  positionSide: 'LONG' | 'SHORT';
  absQuantity: number;
  markPrice: number;
  markPriceSource: 'backpack' | 'binance' | 'entry_fallback';
  quoteTimestamp: number | null;
  costBasisUsd: number;
  equityValueUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
}

export interface PaperPortfolioSummary {
  mode: 'PAPER';
  startingBalanceUsd: number;
  cashBalanceUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalPnlUsd: number;
  totalPnlPct: number;
  totalAllocatedUsd: number;
  totalEquityUsd: number;
  totalVolumeUsd: number;
  openPositionsCount: number;
  tradeCount: number;
  closedCount: number;
  winRatePct: number | null;
  bestTradePnlUsd: number;
  worstTradePnlUsd: number;
  quotes: Record<string, LiveQuote>;
  enrichedPositions: EnrichedPaperPositionSummary[];
  quoteTimestamp: number | null;
  quoteWarnings: string[];
}

export async function buildPaperPortfolioSummary(
  portfolio: PaperPortfolioState,
  quoteService: MarketQuoteService
): Promise<PaperPortfolioSummary> {
  const openSymbols = Object.values(portfolio.positions || {})
    .filter((p) => Math.abs(p.quantity) >= 1e-8)
    .map((p) => p.symbol);

  const { quotes, errors } =
    openSymbols.length > 0
      ? await quoteService.getQuotes(openSymbols)
      : { quotes: {} as Record<string, LiveQuote>, errors: {} as Record<string, string> };

  const quoteWarnings: string[] = [];
  const enrichedPositions: EnrichedPaperPositionSummary[] = [];
  let totalUnrealizedPnlUsd = 0;
  let totalAllocatedUsd = 0;
  let positionsEquitySum = 0;
  let latestQuoteTs: number | null = null;

  for (const pos of Object.values(portfolio.positions || {})) {
    const absQty = Math.abs(pos.quantity);
    if (absQty < 1e-8) continue;

    const positionSide: 'LONG' | 'SHORT' = pos.quantity > 0 ? 'LONG' : 'SHORT';
    const liveQuote = quotes[pos.symbol];
    let markPrice = pos.avgEntryPrice;
    let markPriceSource: 'backpack' | 'binance' | 'entry_fallback' = 'entry_fallback';
    let posQuoteTs: number | null = null;

    if (liveQuote && Number.isFinite(liveQuote.price) && liveQuote.price > 0) {
      markPrice = liveQuote.price;
      markPriceSource = liveQuote.priceSource;
      posQuoteTs = liveQuote.timestamp;
      if (latestQuoteTs === null || liveQuote.timestamp > latestQuoteTs) {
        latestQuoteTs = liveQuote.timestamp;
      }
    } else {
      const reason = errors[pos.symbol] || `Live quote unavailable for ${pos.symbol}`;
      quoteWarnings.push(
        `${pos.symbol}: ${reason}; using entry price $${pos.avgEntryPrice} for mark-to-market`
      );
    }

    const costBasisUsd = absQty * pos.avgEntryPrice;
    const unrealizedPnlUsd =
      positionSide === 'LONG'
        ? (markPrice - pos.avgEntryPrice) * absQty
        : (pos.avgEntryPrice - markPrice) * absQty;
    const equityValueUsd = costBasisUsd + unrealizedPnlUsd;
    const unrealizedPnlPct = costBasisUsd > 0 ? (unrealizedPnlUsd / costBasisUsd) * 100 : 0;

    totalUnrealizedPnlUsd += unrealizedPnlUsd;
    totalAllocatedUsd += costBasisUsd;
    positionsEquitySum += equityValueUsd;

    enrichedPositions.push({
      ...pos,
      positionSide,
      absQuantity: absQty,
      markPrice,
      markPriceSource,
      quoteTimestamp: posQuoteTs,
      costBasisUsd: roundUsd(costBasisUsd),
      equityValueUsd: roundUsd(equityValueUsd),
      unrealizedPnlUsd: roundUsd(unrealizedPnlUsd),
      unrealizedPnlPct: Number(unrealizedPnlPct.toFixed(4))
    });
  }

  enrichedPositions.sort((a, b) => b.updatedAt - a.updatedAt);

  const totalEquityUsd = roundUsd(portfolio.cashBalanceUsd + positionsEquitySum);
  const totalPnlUsd = roundUsd(totalEquityUsd - portfolio.startingBalanceUsd);
  const totalPnlPct =
    portfolio.startingBalanceUsd > 0
      ? Number(((totalPnlUsd / portfolio.startingBalanceUsd) * 100).toFixed(4))
      : 0;

  let totalVolumeUsd = 0;
  let closedCount = 0;
  let wins = 0;
  let bestTradePnlUsd = 0;
  let worstTradePnlUsd = 0;

  for (const tr of portfolio.trades || []) {
    totalVolumeUsd += Number(tr.notionalUsd) || 0;
    const rp = Number(tr.realizedPnlUsd) || 0;
    if (Math.abs(rp) > 1e-6) {
      closedCount++;
      if (rp > 0) wins++;
      if (rp > bestTradePnlUsd) bestTradePnlUsd = rp;
      if (rp < worstTradePnlUsd) worstTradePnlUsd = rp;
    }
  }

  return {
    mode: 'PAPER',
    startingBalanceUsd: portfolio.startingBalanceUsd,
    cashBalanceUsd: portfolio.cashBalanceUsd,
    realizedPnlUsd: portfolio.realizedPnlUsd,
    unrealizedPnlUsd: roundUsd(totalUnrealizedPnlUsd),
    totalPnlUsd,
    totalPnlPct,
    totalAllocatedUsd: roundUsd(totalAllocatedUsd),
    totalEquityUsd,
    totalVolumeUsd: roundUsd(totalVolumeUsd),
    openPositionsCount: enrichedPositions.length,
    tradeCount: portfolio.trades.length,
    closedCount,
    winRatePct: closedCount > 0 ? Number(((wins / closedCount) * 100).toFixed(2)) : null,
    bestTradePnlUsd: roundUsd(bestTradePnlUsd),
    worstTradePnlUsd: roundUsd(worstTradePnlUsd),
    quotes,
    enrichedPositions,
    quoteTimestamp: latestQuoteTs,
    quoteWarnings
  };
}

export function createPaperPortfolioRepository(
  getCollection: () => Promise<PaperPortfolioCollectionLike> = getPaperPortfoliosCollection
) {
  async function getOrCreatePaperPortfolio(firebaseUid: string): Promise<PaperPortfolioState> {
    try {
      const col = await getCollection();
      const existing = await col.findOne({ firebaseUid });
      if (existing) {
        return toPaperPortfolioState(existing);
      }

      const initial = createInitialPaperPortfolio(firebaseUid);
      const now = new Date();
      const doc = await col.findOneAndUpdate(
        { firebaseUid },
        {
          $setOnInsert: {
            ...initial,
            createdAt: now,
            updatedAtDate: now
          }
        },
        { upsert: true, returnDocument: 'after' }
      );
      return doc ? toPaperPortfolioState(doc) : initial;
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function executePaperTradeWithVersion(
    firebaseUid: string,
    input: ExecutePaperTradeInput,
    expectedVersion: number
  ): Promise<{ portfolioBefore: PaperPortfolioState; portfolio: PaperPortfolioState; trade: PaperTradeRecord }> {
    const current = await getOrCreatePaperPortfolio(firebaseUid);
    if (current.version !== expectedVersion) {
      throw new PortfolioConflictError(
        `Paper portfolio version mismatch (expected ${expectedVersion}, found ${current.version})`
      );
    }

    const { nextState, trade } = applyPaperTradeToState(current, input);

    try {
      const col = await getCollection();
      const versionFilter =
        expectedVersion === 0
          ? { firebaseUid, $or: [{ version: 0 }, { version: { $exists: false } }] }
          : { firebaseUid, version: expectedVersion };

      const updated = await col.findOneAndUpdate(
        versionFilter,
        {
          $set: {
            startingBalanceUsd: nextState.startingBalanceUsd,
            cashBalanceUsd: nextState.cashBalanceUsd,
            realizedPnlUsd: nextState.realizedPnlUsd,
            positions: nextState.positions,
            trades: nextState.trades,
            updatedAt: nextState.updatedAt,
            version: nextState.version,
            updatedAtDate: new Date()
          }
        },
        { upsert: false, returnDocument: 'after' }
      );

      if (!updated) {
        throw new PortfolioConflictError();
      }

      return {
        portfolioBefore: current,
        portfolio: toPaperPortfolioState(updated),
        trade
      };
    } catch (err) {
      if (
        err instanceof PortfolioConflictError ||
        err instanceof PaperTradeValidationError ||
        err instanceof StorageUnavailableError
      ) {
        throw err;
      }
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function restorePaperPortfolioState(
    firebaseUid: string,
    previousState: PaperPortfolioState,
    expectedCurrentVersion: number
  ): Promise<void> {
    try {
      const col = await getCollection();
      await col.findOneAndUpdate(
        { firebaseUid, version: expectedCurrentVersion },
        {
          $set: {
            startingBalanceUsd: previousState.startingBalanceUsd,
            cashBalanceUsd: previousState.cashBalanceUsd,
            realizedPnlUsd: previousState.realizedPnlUsd,
            positions: previousState.positions,
            trades: previousState.trades,
            updatedAt: previousState.updatedAt,
            version: previousState.version,
            updatedAtDate: new Date()
          }
        },
        { upsert: false, returnDocument: 'after' }
      );
    } catch {
      // Best-effort compensation
    }
  }

  async function executePaperTradeForUser(
    firebaseUid: string,
    input: ExecutePaperTradeInput
  ): Promise<{ portfolio: PaperPortfolioState; trade: PaperTradeRecord; portfolioBefore: PaperPortfolioState }> {
    const current = await getOrCreatePaperPortfolio(firebaseUid);
    return executePaperTradeWithVersion(firebaseUid, input, current.version);
  }

  async function resetPaperPortfolioForUser(
    firebaseUid: string
  ): Promise<PaperPortfolioState> {
    const current = await getOrCreatePaperPortfolio(firebaseUid);
    const fresh = createInitialPaperPortfolio(firebaseUid);
    fresh.version = current.version + 1;
    try {
      const col = await getCollection();
      const now = new Date();
      const updated = await col.findOneAndUpdate(
        { firebaseUid },
        {
          $set: {
            ...fresh,
            updatedAtDate: now
          },
          $setOnInsert: {
            createdAt: now
          }
        },
        { upsert: true, returnDocument: 'after' }
      );
      return updated ? toPaperPortfolioState(updated) : fresh;
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  return {
    getOrCreatePaperPortfolio,
    executePaperTradeWithVersion,
    restorePaperPortfolioState,
    executePaperTradeForUser,
    resetPaperPortfolioForUser
  };
}

const defaultRepo = createPaperPortfolioRepository();

export const getOrCreatePaperPortfolio = defaultRepo.getOrCreatePaperPortfolio;
export const executePaperTradeWithVersion = defaultRepo.executePaperTradeWithVersion;
export const restorePaperPortfolioState = defaultRepo.restorePaperPortfolioState;
export const executePaperTradeForUser = defaultRepo.executePaperTradeForUser;
export const resetPaperPortfolioForUser = defaultRepo.resetPaperPortfolioForUser;
