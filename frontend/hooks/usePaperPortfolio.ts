'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { authFetch } from '../lib/authFetch';
import { BACKEND_HTTP_URL } from '../lib/contractAddress';

export interface PaperPosition {
  symbol: string;
  unit: string;
  quantity: number;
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
  firebaseUid?: string;
  startingBalanceUsd: number;
  cashBalanceUsd: number;
  realizedPnlUsd: number;
  positions: Record<string, PaperPosition>;
  trades: PaperTradeRecord[];
  updatedAt: number;
}

export interface EnrichedPaperPosition extends PaperPosition {
  positionSide: 'LONG' | 'SHORT';
  absQuantity: number;
  markPrice: number;
  costBasisUsd: number;
  equityValueUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
}

export interface LivePaperMetrics {
  enrichedPositions: EnrichedPaperPosition[];
  totalUnrealizedPnlUsd: number;
  totalAllocatedUsd: number;
  totalEquityUsd: number;
  totalPnlUsd: number;
  totalPnlPct: number;
  totalVolumeUsd: number;
  closedCount: number;
  winRatePct: number | null;
  bestTradePnlUsd: number;
  worstTradePnlUsd: number;
}

const DEFAULT_PAPER_STATE: PaperPortfolioState = {
  startingBalanceUsd: 100_000,
  cashBalanceUsd: 100_000,
  realizedPnlUsd: 0,
  positions: {},
  trades: [],
  updatedAt: Date.now()
};

export type AiPaperAction = 'BUY' | 'SELL' | 'CANCEL' | 'CANCEL_ALL';

export interface AiAgentOptions {
  action?: AiPaperAction;
  symbol?: string;
  orderMode?: 'MARKET' | 'LIMIT';
  quantity?: number;
  targetPrice?: number;
  triggerType?: 'PRICE_BELOW' | 'PRICE_ABOVE';
  maxBudgetUsd?: number;
  applyOverrides?: boolean;
}

export interface AiPaperTradeResult {
  status: 'executed' | 'rule_armed' | 'parsed' | 'cancelled' | 'error';
  error?: string;
  targetSymbol?: string;
  deactivatedCount?: number;
  cancelledOrdersCount?: number;
  closedPositionsCount?: number;
  rejectedPendingCount?: number;
  intent?: {
    action: AiPaperAction;
    symbol: string;
    orderMode: 'MARKET' | 'LIMIT';
    quantity: number;
    targetPrice: number;
    triggerType: 'PRICE_BELOW' | 'PRICE_ABOVE';
    reasoning: string;
    modelUsed: string;
  };
  trade?: PaperTradeRecord;
}

export function computeLivePaperMetrics(
  portfolio: PaperPortfolioState,
  livePriceMap: Record<string, number>
): LivePaperMetrics {
  const enrichedPositions: EnrichedPaperPosition[] = [];
  let totalUnrealizedPnlUsd = 0;
  let totalAllocatedUsd = 0;
  let positionsEquitySum = 0;

  for (const pos of Object.values(portfolio.positions || {})) {
    const absQty = Math.abs(pos.quantity);
    if (absQty < 1e-8) continue;

    const positionSide: 'LONG' | 'SHORT' = pos.quantity > 0 ? 'LONG' : 'SHORT';
    const bpKey = pos.symbol.replace('/', '_');
    const markPrice =
      livePriceMap[pos.symbol] ||
      livePriceMap[bpKey] ||
      livePriceMap[pos.unit] ||
      pos.avgEntryPrice;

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
      costBasisUsd,
      equityValueUsd,
      unrealizedPnlUsd,
      unrealizedPnlPct
    });
  }

  const totalEquityUsd = portfolio.cashBalanceUsd + positionsEquitySum;
  const totalPnlUsd = totalEquityUsd - portfolio.startingBalanceUsd;
  const totalPnlPct =
    portfolio.startingBalanceUsd > 0
      ? (totalPnlUsd / portfolio.startingBalanceUsd) * 100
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
    enrichedPositions: enrichedPositions.sort((a, b) => b.updatedAt - a.updatedAt),
    totalUnrealizedPnlUsd,
    totalAllocatedUsd,
    totalEquityUsd,
    totalPnlUsd,
    totalPnlPct,
    totalVolumeUsd,
    closedCount,
    winRatePct: closedCount > 0 ? (wins / closedCount) * 100 : null,
    bestTradePnlUsd,
    worstTradePnlUsd
  };
}

export function usePaperPortfolio() {
  const { user } = useAuth();
  const [portfolio, setPortfolio] = useState<PaperPortfolioState>(DEFAULT_PAPER_STATE);
  const [isLoading, setIsLoading] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const refreshPortfolio = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/paper/portfolio`);
      if (res.ok) {
        const json = await res.json();
        if (json?.portfolio) {
          setPortfolio(json.portfolio);
        }
      }
    } catch {
      // Graceful fallback
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setPortfolio(DEFAULT_PAPER_STATE);
      return;
    }
    void refreshPortfolio();

    const handleWsUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<PaperPortfolioState>).detail;
      if (detail && typeof detail.cashBalanceUsd === 'number') {
        setPortfolio(detail);
      }
    };
    window.addEventListener('atlas:paper-portfolio-updated', handleWsUpdate);
    return () => {
      window.removeEventListener('atlas:paper-portfolio-updated', handleWsUpdate);
    };
  }, [user, refreshPortfolio]);

  const executePaperTrade = useCallback(
    async (params: {
      symbol: string;
      side: 'BUY' | 'SELL';
      orderType?: 'MARKET' | 'LIMIT';
      quantity: number;
      price: number;
      source?: 'AI_AGENT' | 'MANUAL' | 'RULE_TRIGGER';
      aiModel?: string;
      reasoning?: string;
    }): Promise<{ success: boolean; error?: string; trade?: PaperTradeRecord }> => {
      setIsBusy(true);
      try {
        const res = await authFetch(`${BACKEND_HTTP_URL}/api/paper/trade`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params)
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return { success: false, error: json.error || 'Failed to execute paper order' };
        }
        if (json.portfolio) setPortfolio(json.portfolio);
        return { success: true, trade: json.trade };
      } catch (err) {
        return { success: false, error: (err as Error).message || 'Network error' };
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  const runAiPaperAgent = useCallback(
    async (params: {
      prompt: string;
      activeSymbol: string;
      marketPrices: Record<string, number>;
      forceExecute?: boolean;
      previewOnly?: boolean;
      options?: AiAgentOptions;
    }): Promise<AiPaperTradeResult> => {
      setIsBusy(true);
      try {
        const res = await authFetch(`${BACKEND_HTTP_URL}/api/ai/paper-trade`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params)
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            status: 'error',
            error: json.error || 'AI trade agent request failed',
            intent: json.intent
          };
        }
        if (json.portfolio) {
          setPortfolio(json.portfolio);
        }
        return {
          status: json.status || (params.previewOnly ? 'parsed' : 'executed'),
          intent: json.intent,
          trade: json.trade,
          targetSymbol: json.targetSymbol,
          deactivatedCount: json.deactivatedCount,
          cancelledOrdersCount: json.cancelledOrdersCount,
          closedPositionsCount: json.closedPositionsCount,
          rejectedPendingCount: json.rejectedPendingCount
        };
      } catch (err) {
        return {
          status: 'error',
          error: (err as Error).message || 'Unable to reach AI agent'
        };
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  const cancelPaperTrades = useCallback(
    async (params: {
      symbol: string | 'ALL';
      marketPrices?: Record<string, number>;
      reason?: string;
    }): Promise<AiPaperTradeResult> => {
      setIsBusy(true);
      try {
        const res = await authFetch(`${BACKEND_HTTP_URL}/api/paper/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params)
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            status: 'error',
            error: json.error || 'Failed to cancel trades'
          };
        }
        if (json.portfolio) setPortfolio(json.portfolio);
        return {
          status: 'cancelled',
          targetSymbol: json.targetSymbol,
          deactivatedCount: Number(json.deactivatedCount ?? 0),
          cancelledOrdersCount: Number(json.cancelledOrdersCount ?? 0),
          closedPositionsCount: Number(json.closedPositionsCount ?? 0),
          rejectedPendingCount: Number(json.rejectedPendingCount ?? 0)
        };
      } catch (err) {
        return {
          status: 'error',
          error: (err as Error).message || 'Network error while cancelling trades'
        };
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  const closePaperPosition = useCallback(
    async (symbol: string, price: number): Promise<{ success: boolean; error?: string }> => {
      setIsBusy(true);
      try {
        const res = await authFetch(`${BACKEND_HTTP_URL}/api/paper/close`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol, price })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return { success: false, error: json.error || 'Failed to close position' };
        }
        if (json.portfolio) setPortfolio(json.portfolio);
        return { success: true };
      } catch (err) {
        return { success: false, error: (err as Error).message || 'Network error' };
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  const resetPaperAccount = useCallback(async (): Promise<boolean> => {
    setIsBusy(true);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/paper/reset`, {
        method: 'POST'
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.portfolio) {
        setPortfolio(json.portfolio);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      setIsBusy(false);
    }
  }, []);

  return {
    portfolio,
    isLoading,
    isBusy,
    refreshPortfolio,
    executePaperTrade,
    runAiPaperAgent,
    cancelPaperTrades,
    closePaperPosition,
    resetPaperAccount
  };
}
