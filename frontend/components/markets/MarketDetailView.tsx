'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, TrendingDown, TrendingUp } from 'lucide-react';
import {
  CRYPTO_ASSETS,
  findCryptoAssetBySlug,
  formatAssetPrice,
  getAssetMarketSlug,
  getBackpackFeedSymbol
} from '../../lib/cryptoAssets';
import type { ChartTf } from '../../lib/backpackStreams';
import { useMarketsFeed, type MarketScreenerQuote } from '../../hooks/useMarketsFeed';
import { ProTerminalChart } from '../pro-terminal/ProTerminalChart';
import { ProOrderBookColumn } from '../pro-terminal/ProOrderBookColumn';

interface MarketDetailViewProps {
  slug: string;
}

export const MarketDetailView: React.FC<MarketDetailViewProps> = ({ slug }) => {
  const decodedSlug = useMemo(() => {
    try {
      return decodeURIComponent(slug);
    } catch {
      return slug;
    }
  }, [slug]);

  const asset = useMemo(() => findCryptoAssetBySlug(decodedSlug), [decodedSlug]);
  const [timeframe, setTimeframe] = useState<ChartTf>('1h');
  const [selectedBookPrice, setSelectedBookPrice] = useState<number | null>(null);

  const feed = useMarketsFeed(asset ? asset.bpSymbol : null, timeframe);

  const selectedQuote: MarketScreenerQuote | null = useMemo(() => {
    if (!asset) return null;
    return feed.quotesByBp[asset.bpSymbol] || null;
  }, [asset, feed.quotesByBp]);

  if (!asset) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <div className="cohere-card-console max-w-lg w-full p-8 text-center space-y-4 shadow-sm">
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            No market found for &ldquo;{decodedSlug}&rdquo;
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 leading-relaxed">
            Pick a supported market below or return to the Markets list.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {CRYPTO_ASSETS.slice(0, 6).map((item) => (
              <Link
                key={item.bpSymbol}
                href={`/markets/${getAssetMarketSlug(item)}`}
                className="px-3 py-1.5 rounded-full bg-[#faf6ef] hover:bg-[#f3ede3] border border-stone-200 text-xs font-medium text-stone-800 transition"
              >
                {item.name} ({item.unit})
              </Link>
            ))}
          </div>
          <div className="pt-2">
            <Link href="/markets" className="cohere-btn-primary text-xs">
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Markets</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const activeMarkPrice =
    feed.activeLastPrice > 0
      ? feed.activeLastPrice
      : selectedQuote?.lastPrice || asset.defaultPrice;
  const pctChange = selectedQuote?.priceChangePercent ?? 0;
  const isPositive = pctChange >= 0;
  const feedSym = getBackpackFeedSymbol(asset);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden font-sans">
      {/* Compact Single-Line Header Strip */}
      <div className="shrink-0 bg-white rounded-xl border border-[#EAECEF] px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-3 shadow-[0_2px_10px_rgba(20,24,20,0.03)]">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <Link
            href="/markets"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#faf6ef] hover:bg-[#f3ede3] border border-stone-200 text-xs font-medium text-stone-700 hover:text-stone-950 transition shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Markets</span>
          </Link>

          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#1E2329] text-white font-semibold text-[11px] flex items-center justify-center shrink-0">
              {asset.unit.slice(0, 3)}
            </div>
            <div className="flex items-baseline gap-2 min-w-0">
              <h1 className="text-sm sm:text-base font-semibold tracking-tight text-[#1E2329] truncate">
                {asset.name}
              </h1>
              <span className="text-xs text-[#707A8A] font-medium shrink-0">
                {asset.unit}/USDC
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 pl-1 sm:pl-3 sm:border-l sm:border-[#EAECEF] tabular-nums">
            <span
              className={`text-sm sm:text-base font-semibold transition-colors ${
                feed.activeTickDir === 'down'
                  ? 'text-[#F6465D]'
                  : feed.activeTickDir === 'up'
                  ? 'text-[#0ECB81]'
                  : 'text-[#1E2329]'
              }`}
            >
              ${formatAssetPrice(activeMarkPrice, true)}
            </span>
            <span
              className={`text-xs font-medium inline-flex items-center gap-1 ${
                isPositive ? 'text-[#03A66D]' : 'text-[#F6465D]'
              }`}
            >
              {isPositive ? (
                <TrendingUp className="w-3 h-3" />
              ) : (
                <TrendingDown className="w-3 h-3" />
              )}
              {isPositive ? '+' : ''}
              {pctChange.toFixed(2)}%
            </span>
            <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] text-[#707A8A]">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  feed.isPairWsConnected ? 'bg-[#0ECB81]' : 'bg-amber-400 animate-pulse'
                }`}
              />
              <span>
                {feed.activeFeedSource === 'backpack' ? 'Backpack' : 'Spot'} · {feedSym}
              </span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {selectedBookPrice !== null && (
            <Link
              href={`/terminal?symbol=${encodeURIComponent(asset.bpSymbol)}`}
              className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-lg bg-[#FFF7ED] border border-[#FED7AA] text-[#C24127] text-xs font-medium hover:bg-[#FFEDD5] transition tabular-nums"
            >
              Order @ ${formatAssetPrice(selectedBookPrice, true)} ↗
            </Link>
          )}
          <Link
            href={`/terminal?symbol=${encodeURIComponent(asset.bpSymbol)}`}
            className="px-3 py-1.5 rounded-lg bg-[#1E2329] hover:bg-stone-800 text-white text-xs font-medium inline-flex items-center gap-1 transition"
          >
            <span>Trade {asset.unit}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Full-Height Non-Scrollable Chart + Order Book Split */}
      <div className="flex-1 min-h-0 grid grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,260px)] lg:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_350px] xl:grid-cols-[minmax(0,1fr)_380px] gap-2 overflow-hidden">
        <div className="min-w-0 min-h-0 h-full flex flex-col overflow-hidden">
          <ProTerminalChart
            currentAsset={asset}
            candles={feed.candles}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            isLoadingCandles={feed.isLoadingCandles}
            bids={feed.bids}
            asks={feed.asks}
            lastPrice={activeMarkPrice}
            feedSource={feed.activeFeedSource}
            showAgentControls={false}
            className="flex-1 min-h-0 h-full bg-white rounded-xl border border-[#EAECEF] flex flex-col overflow-hidden"
            headerRightSlot={
              <div className="hidden sm:flex items-center gap-2 text-[11px]">
                <span className="px-2 py-0.5 rounded bg-[#F5F5F5] text-[#1E2329] font-medium">
                  TradingView · {feedSym}
                </span>
              </div>
            }
          />
        </div>

        <div className="min-h-0 h-full flex flex-col overflow-hidden">
          <ProOrderBookColumn
            asks={feed.asks}
            bids={feed.bids}
            localAsks={[]}
            localBids={[]}
            lastPrice={activeMarkPrice}
            tickDirection={feed.activeTickDir ?? selectedQuote?.tickDirection ?? null}
            isLoading={feed.isLoadingDepth}
            isWsConnected={feed.isPairWsConnected}
            feedSource={feed.activeFeedSource}
            assetUnit={asset.unit}
            onSelectPrice={(p) => setSelectedBookPrice(p)}
            recentTrades={feed.recentTrades}
            showAtlasVenue={false}
            className="w-full h-full min-h-0 bg-white rounded-xl border border-[#EAECEF] flex flex-col overflow-hidden"
          />
        </div>
      </div>
    </div>
  );
};
