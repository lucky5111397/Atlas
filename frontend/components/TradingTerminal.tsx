'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Zap } from 'lucide-react';
import { useContractEvents } from '../hooks/useContractEvents';
import { useWallet } from '../hooks/useWallet';
import { useBackpackTicker } from '../hooks/useBackpackTicker';
import { useAuth } from '../context/AuthContext';
import {
  useProTerminalFeeds,
  type ChartTf
} from '../hooks/useProTerminalFeeds';
import {
  computeLivePaperMetrics,
  usePaperPortfolio
} from '../hooks/usePaperPortfolio';
import {
  CRYPTO_ASSETS,
  DEFAULT_CRYPTO_ASSET,
  findCryptoAsset,
  formatAssetPrice,
  isBackpackSupportedSymbol,
  type CryptoAsset
} from '../lib/cryptoAssets';
import { AtlasBrandIcon } from './AtlasBrandIcon';
import { ApprovalModal } from './ApprovalModal';
import { RuleBuilder } from './RuleBuilder';
import { ProOrderBookColumn } from './pro-terminal/ProOrderBookColumn';
import { ProTerminalChart } from './pro-terminal/ProTerminalChart';
import { ProTradeDock } from './pro-terminal/ProTradeDock';
import { ProRightSidebar } from './pro-terminal/ProRightSidebar';
import { ProAuditAndStatus } from './pro-terminal/ProAuditAndStatus';

const formatPrice = (val: number) => `$${formatAssetPrice(val, true)}`;

const formatQuoteVol = (vol: number) => {
  if (vol >= 1e9) return `$${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `$${(vol / 1e6).toFixed(2)}M`;
  if (vol >= 1e3) return `$${(vol / 1e3).toFixed(1)}K`;
  return `$${vol.toFixed(0)}`;
};

export const TradingTerminal: React.FC = () => {
  const { user, profile } = useAuth();
  const wallet = useWallet();
  const paper = usePaperPortfolio();

  const {
    events,
    pendingTrades,
    agentConfig,
    killSwitchActive,
    actionError,
    refreshStatus,
    approveTrade,
    rejectTrade,
    toggleKillSwitch
  } = useContractEvents();

  const [tvSymbol, setTvSymbol] = useState(DEFAULT_CRYPTO_ASSET.tvSymbol);
  const [timeframe, setTimeframe] = useState<ChartTf>('1d');
  const [externalPriceInput, setExternalPriceInput] = useState('');
  const [isTogglingKill, setIsTogglingKill] = useState(false);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: 'success' | 'warn' | 'error' | 'info';
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rawSym = new URLSearchParams(window.location.search).get('symbol');
    if (rawSym) {
      setTvSymbol(findCryptoAsset(rawSym).tvSymbol);
    }
  }, []);

  const currentAsset = useMemo(() => findCryptoAsset(tvSymbol), [tvSymbol]);
  const selectedBpSymbol = currentAsset.bpSymbol;
  const assetUnit = currentAsset.unit;

  const backpack = useBackpackTicker(selectedBpSymbol);
  const feeds = useProTerminalFeeds(selectedBpSymbol, timeframe);

  const showToast = (text: string, type: 'success' | 'warn' | 'error' | 'info' = 'info') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleSelectAsset = (asset: CryptoAsset) => {
    setTvSymbol(asset.tvSymbol);
    setExternalPriceInput('');
  };

  const handleSelectPrice = (price: number) => {
    setExternalPriceInput(formatAssetPrice(price));
  };

  const watchQuote = feeds.watchlistQuotes[selectedBpSymbol];
  const hasLiveTickerData =
    backpack.wsMessageCount > 0 || backpack.trades > 0 || backpack.volume24h > 0;
  const displayPrice = hasLiveTickerData
    ? backpack.lastPrice
    : feeds.wsTicks > 0 || !feeds.isLoadingDepth
    ? feeds.lastPrice
    : watchQuote?.lastPrice || currentAsset.defaultPrice;
  const pctChange = hasLiveTickerData
    ? backpack.priceChangePercent
    : watchQuote?.priceChangePercent ?? 0;
  const isPositive = pctChange >= 0;
  const feedSource: 'backpack' | 'binance' = isBackpackSupportedSymbol(selectedBpSymbol)
    ? backpack.feedSource
    : 'binance';

  const vaultAddress =
    agentConfig?.vaultAddress || '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9';

  const executedTrades = useMemo(
    () => events.filter((e) => e.status === 'EXECUTED' || e.status === 'APPROVED'),
    [events]
  );
  const totalVolumeEth = useMemo(
    () => executedTrades.reduce((acc, curr) => acc + curr.amount, 0),
    [executedTrades]
  );
  const maxTotalCap = agentConfig?.spendingCap?.maxTotalSpend ?? 5.0;
  const currentTotalSpend = Math.min(totalVolumeEth, maxTotalCap);
  const capPercentage = Math.min(100, Math.round((currentTotalSpend / maxTotalCap) * 100));
  const approvalThreshold = agentConfig?.approvalThreshold?.thresholdAmount ?? 0.5;

  const livePriceMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const a of CRYPTO_ASSETS) {
      const q = feeds.watchlistQuotes[a.bpSymbol];
      const p =
        a.bpSymbol === selectedBpSymbol && displayPrice > 0
          ? displayPrice
          : q?.lastPrice || a.defaultPrice;
      map[`${a.unit}/USDC`] = p;
      map[a.bpSymbol] = p;
      map[a.unit] = p;
    }
    return map;
  }, [feeds.watchlistQuotes, selectedBpSymbol, displayPrice]);

  const paperMetrics = useMemo(
    () => computeLivePaperMetrics(paper.portfolio, livePriceMap),
    [paper.portfolio, livePriceMap]
  );

  // Reflect every manual or AI paper trade onto live market price, chart candles & order book
  const seenPaperTradeIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const trades = paper.portfolio.trades || [];
    if (seenPaperTradeIdsRef.current === null) {
      seenPaperTradeIdsRef.current = new Set(trades.map((t) => t.id));
      return;
    }
    const newTrades = trades.filter((t) => !seenPaperTradeIdsRef.current!.has(t.id));
    if (newTrades.length === 0) return;
    for (const tr of [...newTrades].reverse()) {
      seenPaperTradeIdsRef.current.add(tr.id);
      feeds.applyTradeImpact({
        symbol: tr.symbol,
        side: tr.side,
        quantity: tr.quantity,
        notionalUsd: tr.notionalUsd,
        price: tr.price
      });
    }
  }, [paper.portfolio.trades, feeds.applyTradeImpact]);

  const bestAsk = feeds.asks[0]?.price || displayPrice;
  const bestBid = feeds.bids[0]?.price || displayPrice;
  const isLiveWs = backpack.isWsConnected || feeds.isWsConnected;
  const totalTicks = backpack.wsMessageCount + feeds.wsTicks;

  const userLabel =
    profile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'Signed in (Google)';
  const walletLabel = wallet.address
    ? `${wallet.address.slice(0, 6)}...${wallet.address.slice(-4)}`
    : `${vaultAddress.slice(0, 6)}...${vaultAddress.slice(-4)}`;

  const handleKillSwitch = async () => {
    if (isTogglingKill) return;
    setIsTogglingKill(true);
    const nextActive = !killSwitchActive;
    try {
      const result = await toggleKillSwitch(nextActive, livePriceMap);
      if (result.ok) {
        await Promise.all([refreshStatus(), paper.refreshPortfolio()]);
        if (result.active) {
          showToast(
            `KILL SWITCH ON: closed ${result.closedPositionsCount ?? 0} trade(s), cancelled ${
              result.cancelledOrdersCount ?? 0
            } order(s), halted ${result.deactivatedCount ?? 0} rule(s)`,
            'error'
          );
        } else {
          showToast('KILL SWITCH OFF: Manual Spot & AI trading resumed', 'success');
        }
      } else {
        showToast(result.error || actionError || 'Failed to toggle kill switch', 'error');
      }
    } finally {
      setIsTogglingKill(false);
    }
  };

  const handleClosePositionFromChart = async (symbol: string, price: number) => {
    const res = await paper.closePaperPosition(symbol, price);
    if (res.success) {
      await refreshStatus();
      showToast(`Closed ${symbol} paper position @ $${formatAssetPrice(price, true)}`, 'success');
    } else {
      showToast(res.error || `Failed to close ${symbol}`, 'error');
    }
    return res;
  };

  return (
    <div className="flex flex-col min-h-dvh lg:h-dvh lg:overflow-hidden text-[12px] antialiased select-none bg-[#F5F5F5] text-[#1E2329]">
      {/* Top Global Header */}
      <header className="h-[44px] bg-white border-b border-[#EAECEF] px-3 sm:px-4 flex items-center justify-between z-30 shrink-0">
        <div className="flex items-center space-x-5">
          <Link href="/" className="flex items-center space-x-2">
            <AtlasBrandIcon sizeClass="w-6 h-6" />
            <div className="flex items-center space-x-1.5">
              <span className="font-bold text-[15px] tracking-tight text-[#1E2329]">ATLAS</span>
              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold bg-[#F5F5F5] text-[#707A8A]">
                PROTOCOL
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center space-x-1">
            <Link
              href="/markets"
              className="px-3 py-1 rounded-[6px] text-[12px] font-medium text-[#707A8A] hover:text-[#1E2329] transition-colors"
            >
              Markets
            </Link>
            <Link
              href="/terminal"
              className="px-3 py-1 rounded-[6px] text-[12px] font-semibold bg-[#1E2329] text-white"
            >
              Terminal
            </Link>
            <Link
              href="/vault"
              className="px-3 py-1 rounded-[6px] text-[12px] font-medium text-[#707A8A] hover:text-[#1E2329] transition-colors"
            >
              Escrow Vault
            </Link>
            <Link
              href="/mcp"
              className="px-3 py-1 rounded-[6px] text-[12px] font-medium text-[#707A8A] hover:text-[#1E2329] transition-colors"
            >
              MCP
            </Link>
            <Link
              href="/how-it-works"
              className="px-3 py-1 rounded-[6px] text-[12px] font-medium text-[#707A8A] hover:text-[#1E2329] transition-colors"
            >
              How it Works
            </Link>
          </nav>
        </div>

        <div className="flex items-center space-x-2">
          {/* Live Paper Balance & PnL Badge */}
          <div className="hidden lg:flex items-center space-x-2 px-2.5 py-1 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] font-mono text-[11px] tabular-nums">
            <span className="text-[#707A8A]">Paper Cash:</span>
            <span className="font-bold text-[#1E2329]">
              ${paper.portfolio.cashBalanceUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="text-[#EAECEF]">|</span>
            <span
              className={`font-bold ${
                paperMetrics.totalPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {paperMetrics.totalPnlUsd >= 0 ? '+' : '-'}$
              {Math.abs(paperMetrics.totalPnlUsd).toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
              })}
            </span>
          </div>

          <div className="hidden sm:flex items-center space-x-1.5 px-2.5 py-1 rounded-[6px] bg-[#F5F5F5] text-[#1E2329] text-[11px]">
            <svg className="w-3.5 h-3.5 text-[#707A8A]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
              />
            </svg>
            <span className="max-w-[120px] truncate">{userLabel}</span>
          </div>

          <button
            type="button"
            onClick={wallet.openWalletModal}
            className="hidden xl:flex px-2.5 py-1 rounded-[6px] bg-[#F5F5F5] hover:bg-[#EAECEF] font-mono text-[11px] text-[#1E2329] items-center space-x-1.5 transition"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#0ECB81]" />
            <span>{walletLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsRulesModalOpen(true)}
            className="px-2.5 py-1 rounded-[6px] border border-[#EAECEF] bg-white hover:bg-[#FAFAFA] font-medium text-[11px] flex items-center space-x-1 text-[#1E2329]"
          >
            <svg className="w-3.5 h-3.5 text-[#707A8A]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
              />
            </svg>
            <span className="hidden sm:inline">Strategy Rules</span>
          </button>

          <button
            type="button"
            onClick={() => void handleKillSwitch()}
            disabled={isTogglingKill}
            title={
              killSwitchActive
                ? 'Kill Switch is ON (click to resume trading)'
                : 'Engage Kill Switch: cancels ALL AI & manual spot trades and halts trading'
            }
            className={`px-3 py-1 rounded-[6px] font-bold font-mono text-[11px] flex items-center space-x-1.5 transition-colors disabled:opacity-60 ${
              killSwitchActive
                ? 'bg-[#F6465D] text-white hover:bg-[#E03B52] shadow-sm'
                : 'bg-[#FDECEF] text-[#F6465D] hover:bg-rose-100'
            }`}
          >
            {killSwitchActive ? (
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            ) : (
              <svg className="w-3 h-3 text-[#F6465D]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  d="M18.364 5.636a9 9 0 010 12.728m0 0l-2.829-2.829m2.829 2.829L21 21M15.536 8.464a5 5 0 010 7.072m0 0l-2.829-2.829m-4.243 2.829a4.978 4.978 0 01-1.414-2.83m-1.414 5.658a9 9 0 01-2.167-9.238m7.824-2.167a1 1 0 111.414 1.414"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2.5"
                />
              </svg>
            )}
            <span>
              {isTogglingKill
                ? 'UPDATING...'
                : killSwitchActive
                ? 'KILL SWITCH ON • RESUME'
                : 'KILL SWITCH'}
            </span>
          </button>
        </div>
      </header>

      {/* Ticker Telemetry Strip */}
      <section className="h-[44px] bg-white border-b border-[#EAECEF] px-3 sm:px-4 flex items-center justify-between shrink-0 overflow-x-auto">
        <div className="flex items-center space-x-5 min-w-max">
          <div className="flex items-center space-x-2">
            <div className="w-6 h-6 rounded-full bg-[#1E2329] text-white flex items-center justify-center font-bold text-[10px] font-mono">
              {assetUnit.slice(0, 2)}
            </div>
            <div>
              <div className="flex items-center space-x-1.5">
                <select
                  aria-label="Select trading pair"
                  value={tvSymbol}
                  onChange={(e) => handleSelectAsset(findCryptoAsset(e.target.value))}
                  className="font-bold text-[14px] leading-tight text-[#1E2329] bg-transparent cursor-pointer focus:outline-none"
                >
                  {CRYPTO_ASSETS.map((a) => (
                    <option key={a.tvSymbol} value={a.tvSymbol} className="bg-white text-[#1E2329]">
                      {a.unit}/USDC
                    </option>
                  ))}
                </select>
                <span className="text-[10px] text-[#707A8A] bg-[#F5F5F5] px-1.5 py-0.5 rounded">
                  {currentAsset.name} · {currentAsset.badge}
                </span>
              </div>
              <div className="text-[9.5px] font-mono text-[#707A8A] flex items-center space-x-1">
                <span>
                  {feedSource === 'backpack' ? 'wss://ws.backpack.exchange' : 'wss://stream.binance.com'}
                </span>
                <span>•</span>
                <span className="text-[#0ECB81]">
                  {feedSource === 'backpack'
                    ? isLiveWs
                      ? 'BACKPACK WS LIVE'
                      : 'BACKPACK REST LIVE'
                    : 'BINANCE SPOT LIVE'}
                </span>
                {totalTicks > 0 && <span className="text-[#929AA5]">({totalTicks} ticks)</span>}
              </div>
            </div>
          </div>

          <div className="border-l border-[#EAECEF] pl-4">
            <div className="text-[10px] font-medium text-[#707A8A]">
              {assetUnit} Mark Price
            </div>
            <div className="flex items-center space-x-2 tabular-nums">
              <span
                className={`text-[15px] font-bold font-mono leading-tight ${
                  backpack.tickDirection === 'down' ? 'text-[#F6465D]' : 'text-[#0ECB81]'
                }`}
              >
                {formatPrice(displayPrice)}
              </span>
              <span
                className={`text-[10.5px] font-mono px-1.5 py-0.5 rounded font-medium ${
                  isPositive ? 'bg-[#E6F9F1] text-[#03A66D]' : 'bg-[#FDECEF] text-[#F6465D]'
                }`}
              >
                {isPositive ? '+' : ''}
                {pctChange.toFixed(2)}%
              </span>
            </div>
          </div>

          <div className="hidden lg:flex items-center space-x-4 border-l border-[#EAECEF] pl-4 text-[#707A8A] tabular-nums">
            <div>
              <div className="text-[10px]">24h High</div>
              <div className="font-mono text-[11px] font-medium text-[#1E2329]">
                {formatPrice(backpack.high24h)}
              </div>
            </div>
            <div>
              <div className="text-[10px]">24h Low</div>
              <div className="font-mono text-[11px] font-medium text-[#1E2329]">
                {formatPrice(backpack.low24h)}
              </div>
            </div>
            <div>
              <div className="text-[10px]">24h Vol ({assetUnit})</div>
              <div className="font-mono text-[11px] font-medium text-[#1E2329]">
                {backpack.volume24h >= 1000
                  ? `${(backpack.volume24h / 1000).toFixed(1)}K ${assetUnit}`
                  : `${backpack.volume24h.toFixed(1)} ${assetUnit}`}
              </div>
            </div>
            <div>
              <div className="text-[10px]">24h Vol (USDC)</div>
              <div className="font-mono text-[11px] font-medium text-[#1E2329]">
                {formatQuoteVol(backpack.quoteVolume24h)}
              </div>
            </div>
            <div>
              <div className="text-[10px]">24h Trades</div>
              <div className="font-mono text-[11px] font-medium text-[#1E2329]">
                {backpack.trades.toLocaleString()}
              </div>
            </div>
          </div>
        </div>

        <div className="hidden xl:flex items-center space-x-2 min-w-max pl-4">
          <div className="px-2 py-0.5 rounded-full bg-[#E6F9F1] text-[10px] font-mono text-[#03A66D] font-semibold flex items-center space-x-1">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0ECB81]" />
            <span>PAPER MODE • $100K</span>
          </div>
          <div className="px-2 py-0.5 rounded-full bg-[#F5F5F5] text-[10px] font-mono text-[#1E2329]">
            Escrow: {currentTotalSpend.toFixed(2)} / {maxTotalCap.toFixed(1)} ETH ({capPercentage}%)
          </div>
        </div>
      </section>

      {/* Toast Feedback */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className="fixed top-12 right-4 z-50 px-3.5 py-2 rounded-[8px] shadow-lg border border-[#EAECEF] bg-white font-mono text-[11px] flex items-center gap-2 text-[#1E2329]"
          >
            <Zap className="w-3.5 h-3.5 text-[#0ECB81]" />
            <span>{toastMessage.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Three-Column Pro Workspace */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden p-1.5 gap-1.5">
        {/* LEFT: Order Book Column */}
        <ProOrderBookColumn
          asks={feeds.asks}
          bids={feeds.bids}
          localAsks={[]}
          localBids={[]}
          lastPrice={displayPrice}
          tickDirection={backpack.tickDirection}
          isLoading={feeds.isLoadingDepth}
          isWsConnected={isLiveWs}
          feedSource={feedSource}
          assetUnit={assetUnit}
          onSelectPrice={handleSelectPrice}
        />

        {/* CENTER: Chart + Spot & AI Paper Order Dock */}
        <section className="flex-1 flex flex-col gap-1.5 min-w-0 min-h-0">
          <ProTerminalChart
            currentAsset={currentAsset}
            candles={feeds.candles}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            isLoadingCandles={feeds.isLoadingCandles}
            bids={feeds.bids}
            asks={feeds.asks}
            lastPrice={displayPrice}
            feedSource={feedSource}
            agentConfig={agentConfig}
            paperPortfolio={paper.portfolio}
            onClosePosition={handleClosePositionFromChart}
            onOpenRulesModal={() => setIsRulesModalOpen(true)}
          />

          <ProTradeDock
            selectedBpSymbol={selectedBpSymbol}
            assetUnit={assetUnit}
            lastPrice={displayPrice}
            bestAsk={bestAsk}
            bestBid={bestBid}
            externalPriceInput={externalPriceInput}
            watchlistQuotes={feeds.watchlistQuotes}
            paperPortfolio={paper.portfolio}
            isPaperBusy={paper.isBusy}
            killSwitchActive={killSwitchActive}
            onExecutePaperTrade={paper.executePaperTrade}
            onRunAiPaperAgent={paper.runAiPaperAgent}
            onCancelPaperTrades={paper.cancelPaperTrades}
            agentConfig={agentConfig}
            onSelectAsset={handleSelectAsset}
            onOpenRulesModal={() => setIsRulesModalOpen(true)}
            onOrderSuccess={() => {
              void refreshStatus();
              void paper.refreshPortfolio();
            }}
            onStrategySaved={() => {
              void refreshStatus();
            }}
            onToast={showToast}
          />
        </section>

        {/* RIGHT: Watchlist + Paper PnL Statement */}
        <ProRightSidebar
          activeAsset={currentAsset}
          livePrice={displayPrice}
          livePctChange={pctChange}
          watchlistQuotes={feeds.watchlistQuotes}
          paperPortfolio={paper.portfolio}
          isPaperBusy={paper.isBusy}
          onClosePosition={paper.closePaperPosition}
          onResetPaperAccount={paper.resetPaperAccount}
          onSelectAsset={handleSelectAsset}
          onToast={showToast}
        />
      </main>

      {/* Bottom Audit Strip + Status Footer */}
      <ProAuditAndStatus
        events={events}
        pendingTrades={pendingTrades}
        onApproveTrade={approveTrade}
        onRejectTrade={rejectTrade}
        onToast={showToast}
        isWsConnected={isLiveWs}
        feedSource={feedSource}
        watchlistQuotes={feeds.watchlistQuotes}
        onSelectAsset={handleSelectAsset}
      />

      {/* Modals */}
      <ApprovalModal
        pendingTrades={pendingTrades}
        approvalThreshold={approvalThreshold}
        onApprove={approveTrade}
        onReject={rejectTrade}
      />

      <AnimatePresence>
        {isRulesModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsRulesModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/35 backdrop-blur-sm overflow-y-auto"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="border border-[#EAECEF] p-6 max-w-5xl w-full max-h-[90vh] overflow-y-auto my-auto shadow-2xl space-y-4 relative bg-white rounded-xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[#EAECEF]">
                <div className="flex items-center gap-3">
                  <div className="px-2.5 py-1 rounded bg-[#E6F9F1] text-[#03A66D] font-mono text-xs font-bold">
                    STRATEGY STUDIO • LIVE EVM COMPILER
                  </div>
                  <h2 className="text-sm font-bold text-[#1E2329] font-mono hidden sm:inline">
                    Agent Strategy Rules &amp; Escrow Caps
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setIsRulesModalOpen(false)}
                  className="text-[#707A8A] hover:text-[#1E2329] px-2.5 py-1 rounded border border-[#EAECEF] bg-[#FAFAFA] font-mono text-xs font-bold"
                >
                  ESC ✕
                </button>
              </div>

              <RuleBuilder
                initialConfig={agentConfig || undefined}
                currentPrice={displayPrice}
                onClose={() => setIsRulesModalOpen(false)}
                onSaveSuccess={() => {
                  void refreshStatus();
                  showToast('Strategy saved and compiled', 'success');
                }}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
