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
  source: 'AI_AGENT' | 'MANUAL' | 'RULE_TRIGGER';
  aiModel?: string;
  reasoning?: string;
}

export interface PaperPortfolioState {
  firebaseUid: string;
  startingBalanceUsd: number;
  cashBalanceUsd: number;
  realizedPnlUsd: number;
  positions: Record<string, PaperPosition>;
  trades: PaperTradeRecord[];
  updatedAt: number;
}

interface PaperPortfolioDocument extends PaperPortfolioState {
  createdAt: Date;
  updatedAtDate: Date;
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
    updatedAt: Date.now()
  };
}

function toPaperPortfolioState(doc: PaperPortfolioDocument): PaperPortfolioState {
  return {
    firebaseUid: doc.firebaseUid,
    startingBalanceUsd: Number(doc.startingBalanceUsd ?? PAPER_STARTING_BALANCE_USD),
    cashBalanceUsd: Number(doc.cashBalanceUsd ?? PAPER_STARTING_BALANCE_USD),
    realizedPnlUsd: Number(doc.realizedPnlUsd ?? 0),
    positions: doc.positions ?? {},
    trades: Array.isArray(doc.trades) ? doc.trades : [],
    updatedAt: Number(doc.updatedAt ?? Date.now())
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
  source: 'AI_AGENT' | 'MANUAL' | 'RULE_TRIGGER';
  aiModel?: string;
  reasoning?: string;
}

export class PaperTradeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaperTradeValidationError';
  }
}

/**
 * Pure portfolio state transition supporting LONG, SHORT, partial closes, and flips.
 * Ensures cashBalanceUsd + open position collateral/equity + PnL reconcile cleanly.
 */
export function applyPaperTradeToState(
  state: PaperPortfolioState,
  input: ExecutePaperTradeInput
): { nextState: PaperPortfolioState; trade: PaperTradeRecord } {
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

  const trade: PaperTradeRecord = {
    id: `PPR-${now.toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
    timestamp: now,
    symbol,
    unit,
    side: input.side,
    orderType: input.orderType || 'MARKET',
    quantity: roundQty(qty),
    price,
    notionalUsd: roundUsd(qty * price),
    realizedPnlUsd: roundUsd(tradeRealizedPnl),
    source: input.source,
    ...(input.aiModel ? { aiModel: input.aiModel } : {}),
    ...(input.reasoning ? { reasoning: input.reasoning } : {})
  };

  const nextState: PaperPortfolioState = {
    firebaseUid: state.firebaseUid,
    startingBalanceUsd: state.startingBalanceUsd,
    cashBalanceUsd: roundUsd(cash),
    realizedPnlUsd: roundUsd(realizedPnl),
    positions,
    trades: [trade, ...state.trades].slice(0, 100),
    updatedAt: now
  };

  return { nextState, trade };
}

export async function getOrCreatePaperPortfolio(
  firebaseUid: string
): Promise<PaperPortfolioState> {
  try {
    const col = await getPaperPortfoliosCollection();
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

export async function executePaperTradeForUser(
  firebaseUid: string,
  input: ExecutePaperTradeInput
): Promise<{ portfolio: PaperPortfolioState; trade: PaperTradeRecord }> {
  const current = await getOrCreatePaperPortfolio(firebaseUid);
  const { nextState, trade } = applyPaperTradeToState(current, input);

  try {
    const col = await getPaperPortfoliosCollection();
    const updated = await col.findOneAndUpdate(
      { firebaseUid },
      {
        $set: {
          startingBalanceUsd: nextState.startingBalanceUsd,
          cashBalanceUsd: nextState.cashBalanceUsd,
          realizedPnlUsd: nextState.realizedPnlUsd,
          positions: nextState.positions,
          trades: nextState.trades,
          updatedAt: nextState.updatedAt,
          updatedAtDate: new Date()
        }
      },
      { upsert: true, returnDocument: 'after' }
    );

    return {
      portfolio: updated ? toPaperPortfolioState(updated) : nextState,
      trade
    };
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function resetPaperPortfolioForUser(
  firebaseUid: string
): Promise<PaperPortfolioState> {
  const fresh = createInitialPaperPortfolio(firebaseUid);
  try {
    const col = await getPaperPortfoliosCollection();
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
