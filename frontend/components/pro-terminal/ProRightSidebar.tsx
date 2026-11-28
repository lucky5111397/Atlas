'use client';

import React, { useMemo, useState } from 'react';
import { MoreHorizontal, Search, Star } from 'lucide-react';
import { CRYPTO_ASSETS, formatAssetPrice, type CryptoAsset } from '../../lib/cryptoAssets';
import type { LiveTradePrint, WatchlistPairQuote, WorkingOrderItem } from '../../hooks/useProTerminalFeeds';

interface ProRightSidebarProps {
  activeAsset: CryptoAsset;
  livePrice: number;
  livePctChange: number;
  watchlistQuotes: Record<string, WatchlistPairQuote>;
  trades: LiveTradePrint[];
  openOrders: WorkingOrderItem[];
  cancellingOrderId: string | null;
  feedSource: 'backpack' | 'binance';
  onCancelOrder: (orderId: string) => Promise<boolean>;
  onSelectAsset: (asset: CryptoAsset) => void;
  onSelectPrice: (price: number) => void;
}

const WATCH_CATS = ['All', 'Layer 1', 'Layer 2', 'AI & DeFi'] as const;

export const ProRightSidebar: React.FC<ProRightSidebarProps> = ({
  activeAsset,
  livePrice,
  livePctChange,
  watchlistQuotes,
  trades,
  openOrders,
  cancellingOrderId,
  feedSource,
  onCancelOrder,
  onSelectAsset,
  onSelectPrice
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<(typeof WATCH_CATS)[number]>('All');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favorites, setFavorites] = useState<Record<string, boolean>>({
    ETH_USDC: true,
    BTC_USDC: true,
    SOL_USDC: true
  });
  const [bottomTab, setBottomTab] = useState<'tape' | 'orders'>('tape');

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

  const qtyDecimals = activeAsset.defaultPrice >= 100 ? 3 : activeAsset.defaultPrice >= 1 ? 2 : 1;

  return (
    <aside className="w-full lg:w-[272px] xl:w-[296px] 2xl:w-[320px] lg:h-full min-h-[460px] lg:min-h-0 flex flex-col gap-1.5 shrink-0">
      {/* TOP: Live Markets Watchlist (~52% height) */}
      <div className="flex-[52] min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden">
        <div className="p-2.5 pb-1.5 space-y-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#929AA5] pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search"
              className="w-full text-[12px] h-[30px] pl-8 pr-2.5 bg-[#F5F5F5] rounded-[6px] border border-transparent focus:bg-white focus:border-[#1E2329] focus:outline-none text-[#1E2329] placeholder-[#929AA5]"
            />
          </div>

          <div className="flex items-center gap-3 text-[11.5px] border-b border-[#F0F1F2] pb-1.5 overflow-x-auto scrollbar-none">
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
                className={`w-full h-[24px] grid grid-cols-[1.35fr_1fr_0.85fr] items-center px-3 text-left cursor-pointer transition ${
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

      {/* BOTTOM: Market Trades / Open Orders (~48% height) */}
      <div className="flex-[48] min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden">
        <div className="h-[38px] px-3 border-b border-[#F0F1F2] bg-white flex items-center justify-between shrink-0">
          <div className="flex items-center h-full gap-4">
            <button
              type="button"
              onClick={() => setBottomTab('tape')}
              className={`relative h-full flex items-center font-medium text-[12px] transition ${
                bottomTab === 'tape'
                  ? 'text-[#1E2329] font-semibold'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              Market Trades
              {bottomTab === 'tape' && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#F0B90B] rounded-full" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('orders')}
              className={`relative h-full flex items-center font-medium text-[12px] transition ${
                bottomTab === 'orders'
                  ? 'text-[#1E2329] font-semibold'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              My Orders ({openOrders.length})
              {bottomTab === 'orders' && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#F0B90B] rounded-full" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className="w-1.5 h-1.5 rounded-full bg-[#0ECB81]"
              title={feedSource === 'backpack' ? 'Backpack Live Tape' : 'Binance Live Tape'}
            />
            <MoreHorizontal className="w-4 h-4 text-[#707A8A]" />
          </div>
        </div>

        {bottomTab === 'tape' ? (
          <>
            <div className="grid grid-cols-3 px-3 py-1.5 text-[11px] text-[#707A8A] shrink-0">
              <span>Price (USDC)</span>
              <span className="text-right">Amount ({activeAsset.unit})</span>
              <span className="text-right">Time</span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none text-[11.5px] font-mono tabular-nums">
              {trades.length === 0 ? (
                <div className="py-8 text-center text-[#707A8A] text-[11px]">
                  Listening for live trades...
                </div>
              ) : (
                trades.map((t, idx) => {
                  const timeStr = new Date(t.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: false
                  });
                  return (
                    <button
                      key={`${t.id}-${idx}`}
                      type="button"
                      onClick={() => onSelectPrice(t.price)}
                      className="w-full h-[20px] grid grid-cols-3 items-center px-3 hover:bg-[#FAFAFA] text-left cursor-pointer leading-none"
                    >
                      <span className={t.side === 'BUY' ? 'text-[#0ECB81] font-medium' : 'text-[#F6465D] font-medium'}>
                        {formatAssetPrice(t.price, true)}
                      </span>
                      <span className="text-right text-[#1E2329]">{t.quantity.toFixed(qtyDecimals)}</span>
                      <span className="text-right text-[#707A8A]">{timeStr}</span>
                    </button>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5 font-mono text-[11px]">
            {openOrders.length === 0 ? (
              <div className="py-8 text-center text-[#707A8A] text-[11px]">
                No working open orders in engine
              </div>
            ) : (
              openOrders.map((ord) => (
                <div
                  key={ord.id}
                  className="p-2 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`font-bold text-[10px] ${
                          ord.side === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                        }`}
                      >
                        {ord.side}
                      </span>
                      <span className="font-semibold text-[#1E2329]">
                        ${formatAssetPrice(ord.price, true)}
                      </span>
                      <span className="text-[10px] text-[#707A8A]">{ord.symbol}</span>
                    </div>
                    <div className="text-[10px] text-[#707A8A]">
                      {ord.remainingQuantity}/{ord.quantity} {ord.symbol?.split('/')[0] || 'ETH'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={cancellingOrderId === ord.id}
                    onClick={() => void onCancelOrder(ord.id)}
                    className="px-2 py-0.5 rounded-[4px] bg-[#FDECEF] hover:bg-rose-100 text-[#F6465D] text-[10px] font-semibold disabled:opacity-50"
                  >
                    {cancellingOrderId === ord.id ? '...' : 'Cancel'}
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
