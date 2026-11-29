'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react';
import type { OrderBookEntry } from '../../../shared/types/agentConfig';
import type { LiveTradePrint } from '../../hooks/useProTerminalFeeds';
import { formatAssetPrice } from '../../lib/cryptoAssets';

type VenueTab = 'exchange' | 'atlas';
type ViewMode = 'both' | 'bids' | 'asks';
type PanelMode = 'book' | 'trades';

interface ProOrderBookColumnProps {
  asks: OrderBookEntry[];
  bids: OrderBookEntry[];
  localAsks: OrderBookEntry[];
  localBids: OrderBookEntry[];
  lastPrice: number;
  tickDirection: 'up' | 'down' | null;
  isLoading: boolean;
  isWsConnected: boolean;
  feedSource: 'backpack' | 'binance';
  assetUnit: string;
  onSelectPrice?: (price: number) => void;
  recentTrades?: LiveTradePrint[];
  showAtlasVenue?: boolean;
  className?: string;
}

function getPrecisionOptions(price: number): number[] {
  if (price < 0.2) return [0.00001, 0.0001, 0.0005, 0.001];
  if (price < 1) return [0.0001, 0.0005, 0.001, 0.005];
  if (price < 20) return [0.001, 0.01, 0.05, 0.1];
  if (price < 500) return [0.01, 0.1, 0.5, 1];
  if (price < 10000) return [0.01, 0.1, 1, 5];
  return [0.1, 1, 5, 10];
}

function getDefaultPrecision(price: number): number {
  if (price < 0.15) return 0.00001;
  if (price < 1) return 0.0001;
  if (price < 20) return 0.01;
  if (price < 10000) return 0.01;
  return 0.1;
}

function stepDecimals(step: number): number {
  if (step >= 1) return 2;
  return Math.min(6, Math.max(2, Math.ceil(-Math.log10(step))));
}

function formatOrderBookTotal(total: number): string {
  if (!Number.isFinite(total)) return '0.00';
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(2)}M`;
  if (total >= 1_000) return `${(total / 1_000).toFixed(2)}K`;
  return total.toFixed(4);
}

function formatLadderPrice(price: number, decimals: number): string {
  if (price >= 1000) {
    return price.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }
  return price.toFixed(decimals);
}

export const ProOrderBookColumn: React.FC<ProOrderBookColumnProps> = ({
  asks,
  bids,
  localAsks,
  localBids,
  lastPrice,
  tickDirection,
  isLoading,
  isWsConnected,
  feedSource,
  assetUnit,
  onSelectPrice,
  recentTrades,
  showAtlasVenue = true,
  className
}) => {
  const [venue, setVenue] = useState<VenueTab>('exchange');
  const [panelMode, setPanelMode] = useState<PanelMode>('book');
  const [viewMode, setViewMode] = useState<ViewMode>('both');
  const [showBookMeta, setShowBookMeta] = useState(false);

  const precisionOptions = useMemo(() => getPrecisionOptions(lastPrice || 100), [lastPrice]);
  const [precision, setPrecision] = useState<number>(() => getDefaultPrecision(lastPrice || 100));

  useEffect(() => {
    setPrecision(getDefaultPrecision(lastPrice || 100));
  }, [assetUnit]);

  const activePrecision = precisionOptions.includes(precision)
    ? precision
    : precisionOptions[0];
  const rowDecimals = stepDecimals(activePrecision);

  const rawAsks = venue === 'atlas' ? localAsks : asks;
  const rawBids = venue === 'atlas' ? localBids : bids;

  const aggregate = (levels: OrderBookEntry[], prec: number, isAsk: boolean): OrderBookEntry[] => {
    if (levels.length === 0) return [];
    const dec = stepDecimals(prec);
    const map = new Map<number, { amount: number; total: number }>();

    for (const lvl of levels) {
      if (!Number.isFinite(lvl.price) || !Number.isFinite(lvl.amount) || lvl.amount <= 0) continue;
      const bucketed = Number(
        (
          (isAsk
            ? Math.ceil((lvl.price - 1e-12) / prec)
            : Math.floor((lvl.price + 1e-12) / prec)) * prec
        ).toFixed(dec)
      );
      const existing = map.get(bucketed) || { amount: 0, total: 0 };
      existing.amount += lvl.amount;
      existing.total += lvl.amount * lvl.price;
      map.set(bucketed, existing);
    }

    const arr = Array.from(map.entries()).map(([price, val]) => ({
      price,
      amount: val.amount,
      total: val.total
    }));
    arr.sort((a, b) => (isAsk ? a.price - b.price : b.price - a.price));
    return arr;
  };

  const activeAsks = useMemo(() => aggregate(rawAsks, activePrecision, true), [rawAsks, activePrecision]);
  const activeBids = useMemo(() => aggregate(rawBids, activePrecision, false), [rawBids, activePrecision]);

  const askCount = viewMode === 'asks' ? 38 : 19;
  const bidCount = viewMode === 'bids' ? 38 : 19;

  const visibleAsks = useMemo(() => activeAsks.slice(0, askCount).reverse(), [activeAsks, askCount]);
  const visibleBids = useMemo(() => activeBids.slice(0, bidCount), [activeBids, bidCount]);

  const maxBookTotal = useMemo(() => {
    const askMax = visibleAsks.length ? Math.max(...visibleAsks.map((a) => a.total)) : 0;
    const bidMax = visibleBids.length ? Math.max(...visibleBids.map((b) => b.total)) : 0;
    return Math.max(askMax, bidMax, 1);
  }, [visibleAsks, visibleBids]);

  const totalBidVol = useMemo(() => activeBids.reduce((s, b) => s + b.amount, 0), [activeBids]);
  const totalAskVol = useMemo(() => activeAsks.reduce((s, a) => s + a.amount, 0), [activeAsks]);
  const bidsPct = useMemo(() => {
    const sum = totalBidVol + totalAskVol;
    return sum > 0 ? Math.round((totalBidVol / sum) * 100) : 50;
  }, [totalBidVol, totalAskVol]);

  const spread = useMemo(() => {
    if (activeAsks[0] && activeBids[0]) {
      const diff = Math.max(0, activeAsks[0].price - activeBids[0].price);
      const pct = activeBids[0].price > 0 ? (diff / activeBids[0].price) * 100 : 0;
      return { diff: formatAssetPrice(diff), pct: pct.toFixed(3) };
    }
    return { diff: '0.00', pct: '0.000' };
  }, [activeAsks, activeBids]);

  const centerPrice = useMemo(() => {
    if (venue === 'atlas' && activeAsks[0] && activeBids[0]) {
      return (activeAsks[0].price + activeBids[0].price) / 2;
    }
    return lastPrice;
  }, [venue, activeAsks, activeBids, lastPrice]);

  const qtyDecimals = centerPrice >= 100 ? 3 : centerPrice >= 1 ? 2 : 1;

  return (
    <aside
      className={
        className ||
        'w-full lg:w-[272px] xl:w-[296px] 2xl:w-[316px] lg:h-full min-h-[420px] lg:min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden shrink-0'
      }
    >
      {/* Header Row */}
      <div className="h-[40px] px-3 border-b border-[#F0F1F2] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {recentTrades ? (
            <div className="flex items-center gap-3 text-[12px]">
              <button
                type="button"
                onClick={() => setPanelMode('book')}
                className={`font-semibold tracking-[-0.01em] transition whitespace-nowrap ${
                  panelMode === 'book' ? 'text-[#1E2329]' : 'text-[#707A8A] hover:text-[#1E2329]'
                }`}
              >
                Order Book
              </button>
              <button
                type="button"
                onClick={() => setPanelMode('trades')}
                className={`font-semibold tracking-[-0.01em] transition whitespace-nowrap ${
                  panelMode === 'trades' ? 'text-[#1E2329]' : 'text-[#707A8A] hover:text-[#1E2329]'
                }`}
              >
                Trades
              </button>
            </div>
          ) : (
            <h2 className="font-semibold text-[14px] text-[#1E2329] tracking-[-0.01em] whitespace-nowrap">
              Order Book
            </h2>
          )}
          <span
            title={isWsConnected ? 'Live WebSocket Stream Active' : 'REST Polling Sync'}
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              isWsConnected ? 'bg-[#0ECB81]' : 'bg-amber-400 animate-pulse'
            }`}
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {showAtlasVenue ? (
            <div className="flex items-center bg-[#F5F5F5] p-0.5 rounded-[5px] text-[10px]">
              {(
                [
                  { id: 'exchange', label: feedSource === 'backpack' ? 'Live' : 'Spot' },
                  { id: 'atlas', label: 'Atlas' }
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setVenue(item.id)}
                  className={`px-1.5 py-0.5 rounded-[4px] font-medium transition ${
                    venue === item.id
                      ? 'bg-white text-[#1E2329] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#707A8A] hover:text-[#1E2329]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="px-2 py-0.5 rounded-[4px] bg-[#E6F9F1] text-[#03A66D] text-[10px] font-mono font-semibold whitespace-nowrap">
              {feedSource === 'backpack' ? 'BACKPACK L2' : 'SPOT L2'}
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowBookMeta((prev) => !prev)}
            title="Book telemetry & spread"
            aria-label="Toggle order book details"
            className={`p-1 rounded transition ${
              showBookMeta ? 'bg-[#F5F5F5] text-[#1E2329]' : 'text-[#707A8A] hover:text-[#1E2329] hover:bg-[#F5F5F5]'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Optional compact telemetry popover strip when ... is toggled */}
      {showBookMeta && (
        <div className="px-3 py-1.5 bg-[#FAFAFA] border-b border-[#F0F1F2] flex items-center justify-between text-[10px] font-mono text-[#707A8A] shrink-0">
          <span>
            {venue === 'atlas'
              ? 'Atlas Matching Book'
              : feedSource === 'backpack'
              ? 'Backpack WS Live'
              : 'Binance Spot WS'}
          </span>
          <span>
            Spread <strong className="text-[#1E2329]">${spread.diff}</strong> ({spread.pct}%)
          </span>
        </div>
      )}

      {recentTrades && panelMode === 'trades' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="grid grid-cols-3 px-3 py-1.5 text-[11px] text-[#707A8A] border-b border-[#F0F1F2] shrink-0">
            <span className="text-left">Price (USDC)</span>
            <span className="text-right">Amount ({assetUnit})</span>
            <span className="text-right">Time</span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none tabular-nums">
            {recentTrades.length === 0 ? (
              <div className="py-12 text-center font-mono text-[11px] text-[#707A8A]">
                Waiting for live trades...
              </div>
            ) : (
              recentTrades.map((tr) => (
                <button
                  type="button"
                  key={String(tr.id)}
                  onClick={() => onSelectPrice?.(tr.price)}
                  className="w-full h-[22px] grid grid-cols-3 items-center px-3 hover:bg-[#FAFAFA] text-[11.5px] font-mono leading-none transition-colors cursor-pointer"
                >
                  <span
                    className={`text-left font-medium ${
                      tr.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                    }`}
                  >
                    {formatAssetPrice(tr.price, true)}
                  </span>
                  <span className="text-right text-[#1E2329]">
                    {tr.quantity >= 100
                      ? tr.quantity.toFixed(1)
                      : tr.quantity >= 1
                      ? tr.quantity.toFixed(2)
                      : tr.quantity.toFixed(4)}
                  </span>
                  <span className="text-right text-[#707A8A] text-[10.5px]">
                    {new Date(tr.timestamp).toLocaleTimeString([], {
                      hour12: false,
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit'
                    })}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Mode Switch Icons & Tick Grouping Dropdown */}
          <div className="px-3 py-1.5 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-1.5">
              {/* Combined Asks & Bids */}
              <button
                type="button"
                onClick={() => setViewMode('both')}
                title="Show Asks & Bids"
                aria-label="Show Asks and Bids"
                className={`p-1 rounded transition ${
                  viewMode === 'both' ? 'bg-[#F5F5F5] opacity-100' : 'opacity-55 hover:opacity-90'
                }`}
              >
                <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                  <rect x="2" y="2" width="5" height="5" rx="0.5" fill="#F6465D" />
                  <rect x="2" y="9" width="5" height="5" rx="0.5" fill="#0ECB81" />
                  <rect x="9" y="2" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="5.5" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="9" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="12.5" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                </svg>
              </button>

              {/* Bids Only */}
              <button
                type="button"
                onClick={() => setViewMode('bids')}
                title="Show Buy Orders Only"
                aria-label="Show Bids Only"
                className={`p-1 rounded transition ${
                  viewMode === 'bids' ? 'bg-[#F5F5F5] opacity-100' : 'opacity-55 hover:opacity-90'
                }`}
              >
                <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                  <rect x="2" y="2" width="5" height="12" rx="0.5" fill="#0ECB81" />
                  <rect x="9" y="2" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="5.5" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="9" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="12.5" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                </svg>
              </button>

              {/* Asks Only */}
              <button
                type="button"
                onClick={() => setViewMode('asks')}
                title="Show Sell Orders Only"
                aria-label="Show Asks Only"
                className={`p-1 rounded transition ${
                  viewMode === 'asks' ? 'bg-[#F5F5F5] opacity-100' : 'opacity-55 hover:opacity-90'
                }`}
              >
                <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                  <rect x="2" y="2" width="5" height="12" rx="0.5" fill="#F6465D" />
                  <rect x="9" y="2" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="5.5" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="9" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                  <rect x="9" y="12.5" width="5" height="2" rx="0.5" fill="#B7BDC6" />
                </svg>
              </button>
            </div>

            {/* Precision Selector */}
            <div className="relative flex items-center">
              <select
                aria-label="Order book tick grouping"
                value={activePrecision}
                onChange={(e) => setPrecision(Number(e.target.value))}
                className="appearance-none bg-transparent hover:bg-[#F5F5F5] rounded px-1.5 pr-4 py-0.5 text-[11px] font-medium text-[#1E2329] tabular-nums focus:outline-none cursor-pointer"
              >
                {precisionOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3 h-3 text-[#707A8A] pointer-events-none absolute right-0.5" />
            </div>
          </div>

          {/* Column Headers */}
          <div className="grid grid-cols-3 px-3 pb-1 text-[11px] text-[#707A8A] font-normal shrink-0">
            <span className="text-left">Price (USDC)</span>
            <span className="text-right">Amount ({assetUnit})</span>
            <span className="text-right">Total</span>
          </div>

          {/* Book Ladder Content */}
          {isLoading && activeBids.length === 0 && activeAsks.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-xs font-mono text-[#707A8A] gap-2">
              <Activity className="w-4 h-4 text-[#0ECB81] animate-spin" />
              <span>Streaming Order Book...</span>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* Asks Ladder */}
              {(viewMode === 'both' || viewMode === 'asks') && (
                <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none flex flex-col tabular-nums">
                  <div className="mt-auto">
                    {visibleAsks.map((ask) => {
                      const pct = Math.min(100, Math.max(3, Math.round((ask.total / maxBookTotal) * 100)));
                      return (
                        <button
                          type="button"
                          key={`ask-${ask.price}`}
                          onClick={() => onSelectPrice?.(ask.price)}
                          className="relative w-full h-[20px] grid grid-cols-3 items-center px-3 hover:bg-[#FAFAFA] cursor-pointer text-[11.5px] font-mono leading-none transition-colors"
                        >
                          <span
                            aria-hidden="true"
                            className="absolute inset-y-[0.5px] right-0 bg-[#F6465D]/[0.12] pointer-events-none transition-[width] duration-150"
                            style={{ width: `${pct}%` }}
                          />
                          <span className="relative z-10 text-[#F6465D] font-medium text-left">
                            {formatLadderPrice(ask.price, rowDecimals)}
                          </span>
                          <span className="relative z-10 text-[#1E2329] text-right">
                            {ask.amount.toFixed(qtyDecimals)}
                          </span>
                          <span className="relative z-10 text-[#1E2329] text-right">
                            {formatOrderBookTotal(ask.total)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Center Last Price Strip */}
              <button
                type="button"
                onClick={() => onSelectPrice?.(centerPrice)}
                title={`Spread $${spread.diff} (${spread.pct}%)`}
                className="w-full px-3 py-2 bg-white hover:bg-[#FAFAFA] transition flex items-center justify-between text-left shrink-0 cursor-pointer"
              >
                <div className="flex items-baseline gap-1.5 tabular-nums">
                  <span
                    className={`text-[18px] font-bold tracking-tight leading-none ${
                      tickDirection === 'down' ? 'text-[#F6465D]' : 'text-[#0ECB81]'
                    }`}
                  >
                    {formatAssetPrice(centerPrice, true)}
                    <span className="text-[14px] ml-0.5">{tickDirection === 'down' ? '↓' : '↑'}</span>
                  </span>
                  <span className="text-[11px] text-[#707A8A] font-normal">
                    ${formatAssetPrice(centerPrice, true)}
                  </span>
                </div>
                <ChevronRight className="w-3.5 h-3.5 text-[#707A8A] shrink-0" />
              </button>

              {/* Bids Ladder */}
              {(viewMode === 'both' || viewMode === 'bids') && (
                <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none flex flex-col justify-start tabular-nums">
                  {visibleBids.map((bid) => {
                    const pct = Math.min(100, Math.max(3, Math.round((bid.total / maxBookTotal) * 100)));
                    return (
                      <button
                        type="button"
                        key={`bid-${bid.price}`}
                        onClick={() => onSelectPrice?.(bid.price)}
                        className="relative w-full h-[20px] grid grid-cols-3 items-center px-3 hover:bg-[#FAFAFA] cursor-pointer text-[11.5px] font-mono leading-none transition-colors"
                      >
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-[0.5px] right-0 bg-[#0ECB81]/[0.12] pointer-events-none transition-[width] duration-150"
                          style={{ width: `${pct}%` }}
                        />
                        <span className="relative z-10 text-[#0ECB81] font-medium text-left">
                          {formatLadderPrice(bid.price, rowDecimals)}
                        </span>
                        <span className="relative z-10 text-[#1E2329] text-right">
                          {bid.amount.toFixed(qtyDecimals)}
                        </span>
                        <span className="relative z-10 text-[#1E2329] text-right">
                          {formatOrderBookTotal(bid.total)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Slim Bottom Book Pressure Ratio */}
          <div className="px-3 py-1.5 border-t border-[#F0F1F2] bg-white flex items-center gap-2 text-[10px] font-mono tabular-nums shrink-0">
            <span className="text-[#0ECB81] font-medium whitespace-nowrap">B {bidsPct}%</span>
            <div className="flex-1 h-[3px] rounded-full overflow-hidden flex bg-[#F6465D]/20">
              <div className="h-full bg-[#0ECB81] transition-all duration-300" style={{ width: `${bidsPct}%` }} />
              <div className="h-full bg-[#F6465D] transition-all duration-300" style={{ width: `${100 - bidsPct}%` }} />
            </div>
            <span className="text-[#F6465D] font-medium whitespace-nowrap">{100 - bidsPct}% S</span>
          </div>
        </>
      )}
    </aside>
  );
};
