'use client';

import React, { useMemo, useState } from 'react';
import { Download, RotateCcw, Search, Star, TrendingDown, TrendingUp, X } from 'lucide-react';
import {
  CRYPTO_ASSETS,
  findCryptoAsset,
  formatAssetPrice,
  type CryptoAsset
} from '../../lib/cryptoAssets';
import type { WatchlistPairQuote } from '../../hooks/useProTerminalFeeds';
import {
  computeLivePaperMetrics,
  type PaperPortfolioState
} from '../../hooks/usePaperPortfolio';

interface ProRightSidebarProps {
  activeAsset: CryptoAsset;
  livePrice: number;
  livePctChange: number;
  watchlistQuotes: Record<string, WatchlistPairQuote>;
  paperPortfolio: PaperPortfolioState;
  isPaperBusy: boolean;
  onClosePosition: (symbol: string, markPrice: number) => Promise<{ success: boolean; error?: string }>;
  onResetPaperAccount: () => Promise<boolean>;
  onSelectAsset: (asset: CryptoAsset) => void;
  onToast: (text: string, type: 'success' | 'warn' | 'error' | 'info') => void;
}

const WATCH_CATS = ['All', 'Layer 1', 'Layer 2', 'AI & DeFi'] as const;

function formatUsdSigned(val: number): string {
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return val >= 0 ? `+$${formatted}` : `-$${formatted}`;
}

function formatUsdPlain(val: number): string {
  return `$${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export const ProRightSidebar: React.FC<ProRightSidebarProps> = ({
  activeAsset,
  livePrice,
  livePctChange,
  watchlistQuotes,
  paperPortfolio,
  isPaperBusy,
  onClosePosition,
  onResetPaperAccount,
  onSelectAsset,
  onToast
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<(typeof WATCH_CATS)[number]>('All');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favorites, setFavorites] = useState<Record<string, boolean>>({
    ETH_USDC: true,
    BTC_USDC: true,
    SOL_USDC: true
  });
  const [pnlTab, setPnlTab] = useState<'positions' | 'trades' | 'summary'>('positions');
  const [closingSymbol, setClosingSymbol] = useState<string | null>(null);

  const toggleFavorite = (bpSymbol: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => ({ ...prev, [bpSymbol]: !prev[bpSymbol] }));
  };

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CRYPTO_ASSETS.filter((asset) => {
      if (favoritesOnly && !favorites[asset.bpSymbol]) return false;
      const catMatch =
        category === 'All'
          ? true
          : category === 'AI & DeFi'
          ? asset.category === 'AI' || asset.category === 'DeFi'
          : asset.category === category;
      if (!catMatch) return false;
      if (!q) return true;
      return (
        asset.unit.toLowerCase().includes(q) ||
        asset.name.toLowerCase().includes(q) ||
        asset.bpSymbol.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, category, favoritesOnly, favorites]);

  const livePriceMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const a of CRYPTO_ASSETS) {
      const q = watchlistQuotes[a.bpSymbol];
      const p =
        a.bpSymbol === activeAsset.bpSymbol && livePrice > 0
          ? livePrice
          : q?.lastPrice || a.defaultPrice;
      map[`${a.unit}/USDC`] = p;
      map[a.bpSymbol] = p;
      map[a.unit] = p;
    }
    return map;
  }, [watchlistQuotes, activeAsset.bpSymbol, livePrice]);

  const metrics = useMemo(
    () => computeLivePaperMetrics(paperPortfolio, livePriceMap),
    [paperPortfolio, livePriceMap]
  );

  const deployedPct =
    paperPortfolio.startingBalanceUsd > 0
      ? Math.min(100, Math.round((metrics.totalAllocatedUsd / paperPortfolio.startingBalanceUsd) * 100))
      : 0;

  const handleExportCsv = () => {
    const trades = paperPortfolio.trades || [];
    if (trades.length === 0) {
      onToast('No previous trades to export yet', 'warn');
      return;
    }

    const csvCell = (val: unknown): string => {
      const s = String(val ?? '');
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const header = [
      'Trade ID',
      'Timestamp (ISO)',
      'Local Time',
      'Symbol',
      'Asset',
      'Side',
      'Order Type',
      'Quantity',
      'Execution Price (USD)',
      'Notional (USD)',
      'Realized PnL (USD)',
      'Source',
      'AI Model',
      'Reasoning'
    ].join(',');

    const lines = trades.map((tr) =>
      [
        csvCell(tr.id),
        csvCell(new Date(tr.timestamp).toISOString()),
        csvCell(new Date(tr.timestamp).toLocaleString()),
        csvCell(tr.symbol),
        csvCell(tr.unit),
        csvCell(tr.side),
        csvCell(tr.orderType),
        csvCell(tr.quantity),
        csvCell(tr.price),
        csvCell(tr.notionalUsd),
        csvCell(tr.realizedPnlUsd),
        csvCell(tr.source),
        csvCell(tr.aiModel ?? ''),
        csvCell(tr.reasoning ?? '')
      ].join(',')
    );

    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `atlas-paper-trades-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onToast(`Exported ${trades.length} trade(s) to CSV`, 'success');
  };

  return (
    <aside className="w-full lg:w-[280px] xl:w-[306px] 2xl:w-[328px] lg:h-full min-h-[480px] lg:min-h-0 flex flex-col gap-1.5 shrink-0">
      {/* TOP: Live Markets Watchlist (~46% height) */}
      <div className="flex-[46] min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden">
        <div className="p-2.5 pb-1.5 space-y-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#929AA5] pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search"
              className="w-full text-[12px] h-[28px] pl-8 pr-2.5 bg-[#F5F5F5] rounded-[6px] border border-transparent focus:bg-white focus:border-[#1E2329] focus:outline-none text-[#1E2329] placeholder-[#929AA5]"
            />
          </div>

          <div className="flex items-center gap-2.5 text-[11px] border-b border-[#F0F1F2] pb-1.5 overflow-x-auto scrollbar-none">
            <button
              type="button"
              onClick={() => setFavoritesOnly((prev) => !prev)}
              title="Filter Favorites"
              className={`shrink-0 transition ${
                favoritesOnly ? 'text-[#F0B90B]' : 'text-[#929AA5] hover:text-[#1E2329]'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-[#F0B90B]' : ''}`} />
            </button>
            {WATCH_CATS.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`relative shrink-0 font-medium transition ${
                  category === cat
                    ? 'text-[#1E2329] font-semibold'
                    : 'text-[#707A8A] hover:text-[#1E2329]'
                }`}
              >
                {cat}
              </button>
            ))}
            <span className="ml-auto px-1.5 py-0.5 rounded-[4px] bg-[#F5F5F5] text-[10px] font-semibold text-[#1E2329] shrink-0">
              USDC
            </span>
          </div>
        </div>

        <div className="grid grid-cols-[1.35fr_1fr_0.85fr] px-3 py-1 text-[11px] text-[#707A8A] shrink-0">
          <span>Name</span>
          <span className="text-right">Last Price</span>
          <span className="text-right">24h Chg</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none text-[11.5px] font-mono tabular-nums">
          {filteredAssets.map((asset) => {
            const isActive = asset.bpSymbol === activeAsset.bpSymbol;
            const quote = watchlistQuotes[asset.bpSymbol];
            const price = isActive && livePrice > 0 ? livePrice : quote?.lastPrice ?? asset.defaultPrice;
            const chg = isActive ? livePctChange : quote?.priceChangePercent ?? 0;
            const isPos = chg >= 0;
            const isFav = !!favorites[asset.bpSymbol];
            const shortBadge =
              asset.category === 'Layer 1'
                ? 'L1'
                : asset.category === 'Layer 2'
                ? 'L2'
                : asset.category;

            return (
              <div
                key={asset.bpSymbol}
                role="button"
                tabIndex={0}
                onClick={() => onSelectAsset(asset)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectAsset(asset);
                  }
                }}
                className={`w-full h-[23px] grid grid-cols-[1.35fr_1fr_0.85fr] items-center px-3 text-left cursor-pointer transition ${
                  isActive ? 'bg-[#F5F5F5] font-semibold' : 'hover:bg-[#FAFAFA]'
                }`}
              >
                <span className="flex items-center gap-1.5 min-w-0 font-sans">
                  <button
                    type="button"
                    aria-label={`Toggle favorite ${asset.unit}`}
                    onClick={(e) => toggleFavorite(asset.bpSymbol, e)}
                    className="shrink-0 text-[#B7BDC6] hover:text-[#F0B90B]"
                  >
                    <Star
                      className={`w-3 h-3 ${
                        isFav ? 'fill-[#F0B90B] text-[#F0B90B]' : 'text-[#B7BDC6]'
                      }`}
                    />
                  </button>
                  <span className="truncate text-[11.5px] text-[#1E2329] font-medium">
                    {asset.unit}
                    <span className="text-[#707A8A] font-normal">/USDC</span>
                  </span>
                  <span className="px-1 py-[1px] rounded bg-[#F5F5F5] text-[#707A8A] text-[9px] font-mono shrink-0">
                    {shortBadge}
                  </span>
                </span>
                <span className="text-right text-[#1E2329]">
                  {formatAssetPrice(price, true)}
                </span>
                <span className={`text-right font-medium ${isPos ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                  {isPos ? '+' : ''}
                  {chg.toFixed(2)}%
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* BOTTOM: Paper Portfolio & Live PnL Statement (~54% height) */}
      <div className="flex-[54] min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden">
        {/* Card Header */}
        <div className="h-[36px] px-3 border-b border-[#F0F1F2] bg-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-semibold text-[12.5px] text-[#1E2329] whitespace-nowrap">
              PnL Statement
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#E6F9F1] text-[#03A66D] text-[9px] font-mono font-semibold shrink-0">
              PAPER $100K
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={(paperPortfolio.trades || []).length === 0}
              onClick={handleExportCsv}
              title="Export all previous trades as CSV"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#1E2329] text-[10px] font-mono font-medium transition disabled:opacity-40"
            >
              <Download className="w-2.5 h-2.5" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              disabled={isPaperBusy}
              onClick={async () => {
                const ok = await onResetPaperAccount();
                onToast(
                  ok ? 'Paper portfolio reset to $100,000.00 USD' : 'Failed to reset paper portfolio',
                  ok ? 'info' : 'error'
                );
              }}
              title="Reset paper account to $100,000"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#707A8A] hover:text-[#1E2329] text-[10px] font-mono transition disabled:opacity-50"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Live Account & PnL KPI Strip */}
        <div className="px-3 py-2 bg-[#FAFAFA] border-b border-[#F0F1F2] space-y-1.5 shrink-0">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="text-[9.5px] font-mono uppercase text-[#707A8A]">Paper Cash</div>
              <div className="text-[13.5px] font-bold font-mono text-[#1E2329] tabular-nums leading-tight">
                {formatUsdPlain(paperPortfolio.cashBalanceUsd)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[9.5px] font-mono uppercase text-[#707A8A]">Total Equity</div>
              <div className="text-[13.5px] font-bold font-mono text-[#1E2329] tabular-nums leading-tight">
                {formatUsdPlain(metrics.totalEquityUsd)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[#F0F1F2] text-[10px] font-mono tabular-nums">
            <div>
              <div className="text-[9px] text-[#707A8A]">Realized</div>
              <div
                className={`font-semibold ${
                  paperPortfolio.realizedPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatUsdSigned(paperPortfolio.realizedPnlUsd)}
              </div>
            </div>
            <div>
              <div className="text-[9px] text-[#707A8A]">Unrealized</div>
              <div
                className={`font-semibold ${
                  metrics.totalUnrealizedPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {formatUsdSigned(metrics.totalUnrealizedPnlUsd)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[9px] text-[#707A8A]">Net Return</div>
              <div
                className={`font-bold ${
                  metrics.totalPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                }`}
              >
                {metrics.totalPnlPct >= 0 ? '+' : ''}
                {metrics.totalPnlPct.toFixed(2)}%
              </div>
            </div>
          </div>
        </div>

        {/* Sub-Tabs: Positions | Trade Statement | Metrics */}
        <div className="h-[32px] px-3 border-b border-[#F0F1F2] flex items-center gap-4 text-[11px] shrink-0">
          {(
            [
              { id: 'positions', label: `Positions (${metrics.enrichedPositions.length})` },
              { id: 'trades', label: `Ledger (${paperPortfolio.trades.length})` },
              { id: 'summary', label: 'Analytics' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPnlTab(tab.id)}
              className={`relative h-full flex items-center font-medium transition ${
                pnlTab === tab.id
                  ? 'text-[#1E2329] font-semibold'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              {tab.label}
              {pnlTab === tab.id && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#F0B90B] rounded-full" />
              )}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        {pnlTab === 'positions' ? (
          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none p-2 space-y-1.5 font-mono text-[11px]">
            {metrics.enrichedPositions.length === 0 ? (
              <div className="py-6 px-2 text-center text-[#707A8A] text-[11px] space-y-1">
                <div className="font-sans font-medium text-[#1E2329]">No open paper positions</div>
                <div className="font-sans text-[10.5px]">
                  Ask AI Strategy or place a Spot order to deploy your $100,000 paper balance.
                </div>
              </div>
            ) : (
              metrics.enrichedPositions.map((pos) => {
                const isProfit = pos.unrealizedPnlUsd >= 0;
                const isClosing = closingSymbol === pos.symbol;
                return (
                  <div
                    key={pos.symbol}
                    className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectAsset(findCryptoAsset(pos.symbol))}
                        className="flex items-center gap-1.5 hover:underline text-left"
                      >
                        <span
                          className={`px-1 py-0.5 rounded text-[9px] font-bold ${
                            pos.positionSide === 'LONG'
                              ? 'bg-[#E6F9F1] text-[#03A66D]'
                              : 'bg-[#FDECEF] text-[#F6465D]'
                          }`}
                        >
                          {pos.positionSide}
                        </span>
                        <span className="font-semibold text-[#1E2329]">{pos.symbol}</span>
                        <span className="text-[10px] text-[#707A8A] tabular-nums">
                          {pos.absQuantity} {pos.unit}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isPaperBusy || isClosing}
                        onClick={async () => {
                          setClosingSymbol(pos.symbol);
                          const res = await onClosePosition(pos.symbol, pos.markPrice);
                          setClosingSymbol(null);
                          onToast(
                            res.success
                              ? `Closed ${pos.symbol} at $${formatAssetPrice(pos.markPrice, true)}`
                              : res.error || 'Failed to close position',
                            res.success ? 'success' : 'error'
                          );
                        }}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white hover:bg-[#FDECEF] border border-[#EAECEF] hover:border-[#F6465D]/40 text-[#707A8A] hover:text-[#F6465D] text-[9.5px] font-sans font-semibold transition disabled:opacity-50"
                      >
                        <X className="w-2.5 h-2.5" />
                        <span>{isClosing ? '...' : 'Close'}</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between text-[10px] tabular-nums">
                      <span className="text-[#707A8A]">
                        Entry ${formatAssetPrice(pos.avgEntryPrice, true)} → Mark $
                        {formatAssetPrice(pos.markPrice, true)}
                      </span>
                      <span className={`font-bold ${isProfit ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                        {formatUsdSigned(pos.unrealizedPnlUsd)} ({isProfit ? '+' : ''}
                        {pos.unrealizedPnlPct.toFixed(2)}%)
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : pnlTab === 'trades' ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-2.5 py-1.5 border-b border-[#F0F1F2] bg-[#FAFAFA] flex items-center justify-between text-[10px] font-mono shrink-0">
              <span className="text-[#707A8A]">
                All Executed Trades (<strong className="text-[#1E2329]">{paperPortfolio.trades.length}</strong>)
              </span>
              <button
                type="button"
                disabled={paperPortfolio.trades.length === 0}
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#EAECEF] hover:bg-[#F5F5F5] text-[#1E2329] font-semibold transition disabled:opacity-40"
              >
                <Download className="w-3 h-3 text-[#0ECB81]" />
                <span>Export CSV</span>
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none p-2 space-y-1.5 font-mono text-[10.5px]">
              {paperPortfolio.trades.length === 0 ? (
                <div className="py-6 text-center text-[#707A8A] text-[11px] font-sans">
                  No paper trades recorded yet.
                </div>
              ) : (
                paperPortfolio.trades.map((tr) => {
                  const hasRealized = Math.abs(tr.realizedPnlUsd) > 1e-6;
                  const isPosPnl = tr.realizedPnlUsd >= 0;
                  const timeStr = new Date(tr.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: false
                  });
                  return (
                    <div
                      key={tr.id}
                      className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-1.5 tabular-nums">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`font-bold shrink-0 ${
                              tr.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                            }`}
                          >
                            {tr.side}
                          </span>
                          <span className="font-semibold text-[#1E2329] truncate">
                            {tr.quantity} {tr.symbol}
                          </span>
                          <span className="text-[#707A8A] shrink-0">@ ${formatAssetPrice(tr.price, true)}</span>
                        </div>

                        <span className="px-1 py-0.5 rounded bg-white border border-[#EAECEF] text-[9px] text-[#707A8A] shrink-0">
                          {tr.source === 'AI_AGENT'
                            ? 'AI'
                            : tr.source === 'RULE_TRIGGER'
                            ? 'RULE'
                            : 'SPOT'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-[#707A8A] tabular-nums">
                        <span>
                          {timeStr} • {formatUsdPlain(tr.notionalUsd)}
                        </span>
                        {hasRealized ? (
                          <span
                            className={`font-semibold ${
                              isPosPnl ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                            }`}
                          >
                            PnL {formatUsdSigned(tr.realizedPnlUsd)}
                          </span>
                        ) : (
                          <span className="text-[#929AA5]">Filled</span>
                        )}
                      </div>

                      {tr.reasoning && (
                        <div className="text-[9.5px] font-sans text-[#707A8A] truncate" title={tr.reasoning}>
                          {tr.aiModel ? `${tr.aiModel}: ` : ''}
                          {tr.reasoning}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none p-2.5 space-y-2 font-mono text-[10.5px]">
            <div className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] space-y-1">
              <div className="flex justify-between text-[#707A8A]">
                <span>CAPITAL DEPLOYED</span>
                <span className="font-semibold text-[#1E2329]">{deployedPct}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[#EAECEF] overflow-hidden">
                <div className="h-full bg-[#F0B90B] transition-all" style={{ width: `${deployedPct}%` }} />
              </div>
              <div className="flex justify-between text-[9.5px] text-[#707A8A] tabular-nums">
                <span>Used: {formatUsdPlain(metrics.totalAllocatedUsd)}</span>
                <span>Start: {formatUsdPlain(paperPortfolio.startingBalanceUsd)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 tabular-nums">
              <div className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF]">
                <div className="text-[9px] text-[#707A8A]">NET PNL</div>
                <div
                  className={`font-bold text-[12px] flex items-center gap-1 ${
                    metrics.totalPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {metrics.totalPnlUsd >= 0 ? (
                    <TrendingUp className="w-3 h-3" />
                  ) : (
                    <TrendingDown className="w-3 h-3" />
                  )}
                  {formatUsdSigned(metrics.totalPnlUsd)}
                </div>
              </div>

              <div className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF]">
                <div className="text-[9px] text-[#707A8A]">WIN RATE</div>
                <div className="font-bold text-[12px] text-[#1E2329]">
                  {metrics.winRatePct !== null ? `${metrics.winRatePct.toFixed(1)}%` : '--'}
                </div>
              </div>

              <div className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF]">
                <div className="text-[9px] text-[#707A8A]">TOTAL VOLUME</div>
                <div className="font-bold text-[11.5px] text-[#1E2329]">
                  {formatUsdPlain(metrics.totalVolumeUsd)}
                </div>
              </div>

              <div className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF]">
                <div className="text-[9px] text-[#707A8A]">BEST / WORST</div>
                <div className="font-semibold text-[10.5px]">
                  <span className="text-[#0ECB81]">{formatUsdSigned(metrics.bestTradePnlUsd)}</span>{' '}
                  <span className="text-[#EAECEF]">/</span>{' '}
                  <span className="text-[#F6465D]">{formatUsdSigned(metrics.worstTradePnlUsd)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
