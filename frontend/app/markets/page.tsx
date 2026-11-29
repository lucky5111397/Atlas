'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDownUp,
  ArrowUpRight,
  BarChart3,
  Layers,
  RefreshCw,
  Search,
  Star,
  TrendingDown,
  TrendingUp,
  X
} from 'lucide-react';
import { motion } from 'framer-motion';
import {
  CRYPTO_ASSETS,
  findCryptoAsset,
  formatAssetPrice,
  formatCompactUsd,
  getAssetMarketSlug,
  getBackpackFeedSymbol,
  type CryptoAsset
} from '../../lib/cryptoAssets';
import { useMarketsFeed } from '../../hooks/useMarketsFeed';

type LayerFilter = 'ALL' | 'WATCHLIST' | 'L1' | 'L2' | 'DEFI_AI';
type SortField = 'default' | 'price' | 'change' | 'volume' | 'trades';
type SortDir = 'asc' | 'desc';

interface MarketGroupSpec {
  id: 'L1' | 'L2' | 'DEFI_AI';
  title: string;
  accentWord: string;
  subtitle: string;
  badgeText: string;
  badgeClass: string;
  assets: CryptoAsset[];
}

const WATCHLIST_STORAGE_KEY = 'atlas:markets:watchlist';

function getCategoryShortBadge(category: CryptoAsset['category']): {
  label: string;
  className: string;
} {
  if (category === 'Layer 1') {
    return {
      label: 'L1',
      className: 'bg-[#EFF5EE] text-[#2D6A36] border-[#6EA274]/40'
    };
  }
  if (category === 'Layer 2') {
    return {
      label: 'L2',
      className: 'bg-orange-50 text-[#c24127] border-orange-200/80'
    };
  }
  return {
    label: category.toUpperCase(),
    className: 'bg-stone-100 text-stone-700 border-stone-200'
  };
}

export default function MarketsPage() {
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [layerFilter, setLayerFilter] = useState<LayerFilter>('ALL');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('default');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [tickNow, setTickNow] = useState<number>(0);
  const [watchlist, setWatchlist] = useState<string[]>(['BTC_USDC', 'ETH_USDC', 'SOL_USDC']);
  const [hoveredBp, setHoveredBp] = useState<string | null>(null);

  // Hydrate watchlist & handle legacy ?symbol= redirect
  useEffect(() => {
    setTickNow(Date.now());
    if (typeof window === 'undefined') return;

    try {
      const saved = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setWatchlist(parsed.filter((v): v is string => typeof v === 'string'));
        }
      }
    } catch {
      // Ignore storage read errors
    }

    const rawSym = new URLSearchParams(window.location.search).get('symbol');
    if (rawSym) {
      const target = findCryptoAsset(rawSym);
      router.replace(`/markets/${getAssetMarketSlug(target)}`);
    }
  }, [router]);

  // Press "/" anywhere outside inputs to focus market search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Periodic pulse timer so directional tick highlights fade smoothly after 1.3s
  useEffect(() => {
    const t = setInterval(() => setTickNow(Date.now()), 650);
    return () => clearInterval(t);
  }, []);

  const feed = useMarketsFeed(null, '1h');

  const navigateToAsset = (asset: CryptoAsset) => {
    router.push(`/markets/${getAssetMarketSlug(asset)}`);
  };

  const toggleWatchlist = (bpSymbol: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setWatchlist((prev) => {
      const next = prev.includes(bpSymbol)
        ? prev.filter((item) => item !== bpSymbol)
        : [...prev, bpSymbol];
      try {
        window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const counts = useMemo(() => {
    const l1 = CRYPTO_ASSETS.filter((a) => a.category === 'Layer 1').length;
    const l2 = CRYPTO_ASSETS.filter((a) => a.category === 'Layer 2').length;
    const other = CRYPTO_ASSETS.filter((a) => a.category === 'AI' || a.category === 'DeFi').length;
    const watch = CRYPTO_ASSETS.filter((a) => watchlist.includes(a.bpSymbol)).length;
    return { l1, l2, other, watch };
  }, [watchlist]);

  const sortAssets = useMemo(() => {
    return (assets: CryptoAsset[]) => {
      if (sortField === 'default') return assets;
      const mult = sortDir === 'desc' ? -1 : 1;
      return [...assets].sort((a, b) => {
        const qa = feed.quotesByBp[a.bpSymbol];
        const qb = feed.quotesByBp[b.bpSymbol];
        const va =
          sortField === 'price'
            ? qa?.lastPrice ?? a.defaultPrice
            : sortField === 'change'
            ? qa?.priceChangePercent ?? 0
            : sortField === 'volume'
            ? qa?.quoteVolume24h ?? 0
            : qa?.trades ?? 0;
        const vb =
          sortField === 'price'
            ? qb?.lastPrice ?? b.defaultPrice
            : sortField === 'change'
            ? qb?.priceChangePercent ?? 0
            : sortField === 'volume'
            ? qb?.quoteVolume24h ?? 0
            : qb?.trades ?? 0;
        return (va - vb) * mult;
      });
    };
  }, [sortField, sortDir, feed.quotesByBp]);

  const visibleGroups: MarketGroupSpec[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchesSearchAndWatchlist = (a: CryptoAsset) => {
      if (layerFilter === 'WATCHLIST' && !watchlist.includes(a.bpSymbol)) {
        return false;
      }
      if (!q) return true;
      const feedSym = getBackpackFeedSymbol(a).toLowerCase();
      return (
        a.name.toLowerCase().includes(q) ||
        a.unit.toLowerCase().includes(q) ||
        a.bpSymbol.toLowerCase().includes(q) ||
        feedSym.includes(q) ||
        a.category.toLowerCase().includes(q)
      );
    };

    const rawGroups: MarketGroupSpec[] = [
      {
        id: 'L1',
        title: 'Layer 1',
        accentWord: 'Networks',
        subtitle: 'Sovereign base-layer settlement chains with live spot & perpetual pricing',
        badgeText: 'L1',
        badgeClass: 'bg-[#EFF5EE] text-[#2D6A36] border-[#6EA274]/40',
        assets: sortAssets(
          CRYPTO_ASSETS.filter(
            (a) => a.category === 'Layer 1' && matchesSearchAndWatchlist(a)
          )
        )
      },
      {
        id: 'L2',
        title: 'Layer 2',
        accentWord: 'Scaling',
        subtitle: 'Optimistic, ZK-rollup & modular L2 tokens streaming real-time depth',
        badgeText: 'L2',
        badgeClass: 'bg-orange-50 text-[#c24127] border-orange-200/80',
        assets: sortAssets(
          CRYPTO_ASSETS.filter(
            (a) => a.category === 'Layer 2' && matchesSearchAndWatchlist(a)
          )
        )
      },
      {
        id: 'DEFI_AI',
        title: 'DeFi & AI',
        accentWord: 'Protocols',
        subtitle: 'Decentralized liquidity venues, oracles & compute infrastructure',
        badgeText: 'DEFI / AI',
        badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
        assets: sortAssets(
          CRYPTO_ASSETS.filter(
            (a) =>
              (a.category === 'AI' || a.category === 'DeFi') &&
              matchesSearchAndWatchlist(a)
          )
        )
      }
    ];

    return rawGroups.filter((group) => {
      if (layerFilter !== 'ALL' && layerFilter !== 'WATCHLIST' && group.id !== layerFilter) {
        return false;
      }
      return group.assets.length > 0;
    });
  }, [layerFilter, search, sortAssets, watchlist]);

  const filterTabs: { id: LayerFilter; label: string; count: number }[] = [
    { id: 'ALL', label: 'All Markets', count: CRYPTO_ASSETS.length },
    { id: 'WATCHLIST', label: 'Watchlist', count: counts.watch },
    { id: 'L1', label: 'Layer 1', count: counts.l1 },
    { id: 'L2', label: 'Layer 2', count: counts.l2 },
    { id: 'DEFI_AI', label: 'DeFi & AI', count: counts.other }
  ];

  return (
    <div className="space-y-6 font-sans">
      {/* Interactive Toolbar: Category Pills, Sort Controls, Search & Live Pulse */}
      <section className="rounded-2xl bg-[#fffdf9] border border-[#e4ddd0] p-3.5 sm:p-4 shadow-sm flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        {/* Animated Category Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 xl:pb-0">
          {filterTabs.map((tab) => {
            const isActive = layerFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLayerFilter(tab.id)}
                className={`relative px-3.5 py-2 rounded-xl text-[13px] font-medium tracking-[-0.01em] shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-white'
                    : 'text-stone-600 hover:text-stone-950 hover:bg-[#f3ede3]/70'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="markets-active-tab"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-[#1c1917] shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  {tab.id === 'WATCHLIST' && (
                    <Star
                      className={`w-3.5 h-3.5 ${
                        isActive ? 'fill-amber-300 text-amber-300' : 'text-amber-500'
                      }`}
                    />
                  )}
                  <span>{tab.label}</span>
                  <span
                    className={`text-[11px] tabular-nums px-1.5 py-0.5 rounded-full ${
                      isActive
                        ? 'bg-white/15 text-stone-200'
                        : 'bg-[#f3ede3] text-stone-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Sort Controls, Live Search & Refresh */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          {/* Interactive Sort Pills */}
          <div className="flex items-center gap-1 bg-[#faf6ef] border border-[#e4ddd0] rounded-xl p-1 text-xs">
            <span className="px-2 text-stone-400 flex items-center gap-1 font-medium">
              <ArrowDownUp className="w-3.5 h-3.5" />
              <span>Sort</span>
            </span>
            {(
              [
                { id: 'default', label: 'Layer' },
                { id: 'price', label: 'Price' },
                { id: 'change', label: '24h %' },
                { id: 'volume', label: 'Volume' }
              ] as const
            ).map((s) => {
              const isSortActive = sortField === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleSort(s.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                    isSortActive
                      ? 'bg-[#1c1917] text-white shadow-sm'
                      : 'text-stone-600 hover:text-stone-950 hover:bg-white'
                  }`}
                >
                  {s.label}
                  {isSortActive && s.id !== 'default'
                    ? sortDir === 'desc'
                      ? ' ↓'
                      : ' ↑'
                    : ''}
                </button>
              );
            })}
          </div>

          {/* Search Input with '/' shortcut hint & clear button */}
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search coin or pair... (/)"
              className="w-full pl-9 pr-8 py-2 bg-[#faf6ef] border border-[#e4ddd0] rounded-xl text-stone-900 text-[13px] font-medium outline-none focus:bg-white focus:border-[#d95338] transition placeholder:text-stone-400 placeholder:font-normal"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-stone-200/80 hover:bg-stone-300 text-stone-600 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Compact Live Pulse & Sync Trigger */}
          <button
            type="button"
            onClick={() => void feed.refreshTickers()}
            title="Refresh live tickers"
            className="inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#faf6ef] hover:bg-[#f3ede3] border border-[#e4ddd0] text-xs font-medium text-stone-700 transition cursor-pointer shrink-0"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                feed.screenerWsConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400 animate-pulse'
              }`}
            />
            <span>{feed.screenerWsConnected ? 'Live' : 'Syncing'}</span>
            <RefreshCw className={`w-3.5 h-3.5 text-stone-500 ${feed.isLoadingTickers ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </section>

      {/* Market Groups */}
      {visibleGroups.length === 0 ? (
        <div className="rounded-2xl bg-[#fffdf9] border border-[#e4ddd0] p-12 text-center space-y-3 shadow-sm">
          <p className="text-sm font-medium text-stone-700">
            {layerFilter === 'WATCHLIST' && watchlist.length === 0
              ? 'Your watchlist is empty. Star any cryptocurrency to pin it here.'
              : `No cryptocurrencies matched "${search}".`}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setLayerFilter('ALL');
            }}
            className="cohere-btn-outline text-xs cursor-pointer"
          >
            Show All Markets
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleGroups.map((group) => (
            <section
              key={group.id}
              className="rounded-2xl bg-[#fffdf9] overflow-hidden shadow-sm border border-[#e4ddd0]"
            >
              {/* Group Header with Editorial Typography */}
              <div className="px-5 py-4 bg-[#faf6ef]/90 border-b border-[#e4ddd0] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-white border border-[#e4ddd0] flex items-center justify-center text-stone-700 shrink-0 shadow-[0_2px_6px_rgba(20,24,20,0.03)]">
                    <Layers className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg sm:text-xl font-semibold tracking-[-0.02em] text-stone-900">
                        {group.title}{' '}
                        <span
                          className="italic font-semibold text-[#4E584C]"
                          style={{ fontFamily: 'var(--font-playfair), Georgia, serif' }}
                        >
                          {group.accentWord}
                        </span>
                      </h2>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold tracking-tight ${group.badgeClass}`}
                      >
                        {group.badgeText} · {group.assets.length}
                      </span>
                    </div>
                    <p className="text-xs text-stone-500 mt-0.5">{group.subtitle}</p>
                  </div>
                </div>

                <span className="text-xs text-stone-500 font-medium hidden sm:inline-flex items-center gap-1.5">
                  Select a coin to open Chart &amp; Order Book →
                </span>
              </div>

              {/* Market Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-[#faf6ef]/60 border-b border-[#e4ddd0] text-stone-500 text-[11px] font-medium uppercase tracking-[0.06em]">
                    <tr>
                      <th className="py-3 pl-5 pr-2 w-10" aria-label="Watchlist" />
                      <th className="py-3 px-3 font-medium">Asset</th>
                      <th className="py-3 px-5 font-medium text-right">Price (USDC)</th>
                      <th className="py-3 px-5 font-medium text-right">24h Change</th>
                      <th className="py-3 px-5 font-medium hidden md:table-cell">24h Range</th>
                      <th className="py-3 px-5 font-medium text-right hidden sm:table-cell">
                        24h Volume
                      </th>
                      <th className="py-3 px-5 font-medium text-right hidden lg:table-cell">
                        Trades
                      </th>
                      <th className="py-3 px-5 font-medium text-right">Action</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-[#e4ddd0]/70">
                    {group.assets.map((asset) => {
                      const q = feed.quotesByBp[asset.bpSymbol];
                      const price = q?.lastPrice || asset.defaultPrice;
                      const chg = q?.priceChangePercent ?? 0;
                      const low24h = q?.low24h || price;
                      const high24h = q?.high24h || price;
                      const quoteVol = q?.quoteVolume24h || 0;
                      const trades = q?.trades || 0;
                      const isPositive = chg >= 0;
                      const isFreshTick = Boolean(
                        q && q.lastTickAt > 0 && tickNow > 0 && tickNow - q.lastTickAt < 1400
                      );
                      const tickDir = q?.tickDirection;
                      const catBadge = getCategoryShortBadge(asset.category);
                      const rangeSpan = Math.max(price * 0.0001, high24h - low24h);
                      const rangePct = Math.min(
                        100,
                        Math.max(4, ((price - low24h) / rangeSpan) * 100)
                      );
                      const feedSym = q?.feedSymbol || getBackpackFeedSymbol(asset);
                      const marketSlug = getAssetMarketSlug(asset);
                      const marketHref = `/markets/${marketSlug}`;
                      const isStarred = watchlist.includes(asset.bpSymbol);
                      const isHovered = hoveredBp === asset.bpSymbol;

                      return (
                        <tr
                          key={asset.bpSymbol}
                          onClick={() => navigateToAsset(asset)}
                          onMouseEnter={() => setHoveredBp(asset.bpSymbol)}
                          onMouseLeave={() => setHoveredBp((cur) => (cur === asset.bpSymbol ? null : cur))}
                          className="transition-all duration-150 cursor-pointer group hover:bg-[#faf6ef]"
                        >
                          {/* Interactive Star Watchlist Toggle */}
                          <td className="py-3.5 pl-5 pr-2">
                            <button
                              type="button"
                              onClick={(e) => toggleWatchlist(asset.bpSymbol, e)}
                              aria-label={
                                isStarred
                                  ? `Remove ${asset.name} from watchlist`
                                  : `Add ${asset.name} to watchlist`
                              }
                              className="p-1.5 rounded-lg hover:bg-[#f3ede3] transition cursor-pointer"
                            >
                              <Star
                                className={`w-3.5 h-3.5 transition-transform ${
                                  isStarred
                                    ? 'fill-amber-400 text-amber-500 scale-110'
                                    : 'text-stone-300 group-hover:text-stone-400'
                                }`}
                              />
                            </button>
                          </td>

                          {/* Asset Identity */}
                          <td className="py-3.5 px-3">
                            <Link
                              href={marketHref}
                              onClick={(e) => e.stopPropagation()}
                              className="flex items-center gap-3"
                            >
                              <div
                                className={`w-9 h-9 rounded-xl border flex items-center justify-center font-semibold text-xs shrink-0 transition-all duration-150 ${
                                  isHovered
                                    ? 'bg-[#1c1917] text-white border-[#1c1917] scale-105 shadow-sm'
                                    : 'bg-[#f3ede3] border-[#e4ddd0] text-stone-900'
                                }`}
                              >
                                {asset.unit.slice(0, 4)}
                              </div>

                              <div className="min-w-0">
                                <div className="font-semibold text-stone-900 tracking-[-0.015em] flex flex-wrap items-center gap-1.5">
                                  <span className="text-[14.5px] group-hover:text-[#c24127] transition-colors">
                                    {asset.name}
                                  </span>
                                  <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-[#f3ede3] text-stone-700 border border-[#e4ddd0]">
                                    {asset.unit}/USDC
                                  </span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded-md border font-semibold ${catBadge.className}`}
                                  >
                                    {catBadge.label}
                                  </span>
                                </div>
                                <div className="text-[11px] text-stone-500 mt-0.5 flex items-center gap-1.5">
                                  <span>{feedSym}</span>
                                  {q?.source === 'backpack' && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                                  )}
                                </div>
                              </div>
                            </Link>
                          </td>

                          {/* Real-Time Streaming Price */}
                          <td className="py-3.5 px-5 text-right tabular-nums">
                            <div
                              className={`inline-flex items-center justify-end gap-1 px-2.5 py-1 rounded-lg font-semibold text-[14.5px] tracking-[-0.01em] transition-colors duration-300 ${
                                isFreshTick && tickDir === 'up'
                                  ? 'bg-emerald-100/80 text-emerald-700'
                                  : isFreshTick && tickDir === 'down'
                                  ? 'bg-rose-100/80 text-rose-700'
                                  : 'text-stone-900'
                              }`}
                            >
                              {tickDir === 'up' && (
                                <span className="text-[10px] text-emerald-600">▲</span>
                              )}
                              {tickDir === 'down' && (
                                <span className="text-[10px] text-rose-600">▼</span>
                              )}
                              <span>${formatAssetPrice(price, true)}</span>
                            </div>
                          </td>

                          {/* 24h Percentage Change */}
                          <td className="py-3.5 px-5 text-right tabular-nums">
                            <span
                              className={`inline-flex items-center justify-end gap-1 px-2.5 py-1 rounded-lg font-semibold text-xs ${
                                isPositive
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-600'
                              }`}
                            >
                              {isPositive ? (
                                <TrendingUp className="w-3.5 h-3.5" />
                              ) : (
                                <TrendingDown className="w-3.5 h-3.5" />
                              )}
                              {isPositive ? '+' : ''}
                              {chg.toFixed(2)}%
                            </span>
                          </td>

                          {/* 24h Low / High Range */}
                          <td className="py-3.5 px-5 hidden md:table-cell tabular-nums">
                            <div className="space-y-1.5 w-44">
                              <div className="flex justify-between text-[11px] text-stone-500 font-medium">
                                <span>${formatAssetPrice(low24h, true)}</span>
                                <span>${formatAssetPrice(high24h, true)}</span>
                              </div>
                              <div className="w-full bg-[#f3ede3] h-1.5 rounded-full overflow-hidden border border-[#e4ddd0]">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${
                                    isPositive ? 'bg-emerald-500' : 'bg-[#d95338]'
                                  }`}
                                  style={{ width: `${rangePct}%` }}
                                />
                              </div>
                            </div>
                          </td>

                          {/* 24h Quote Volume */}
                          <td className="py-3.5 px-5 text-right hidden sm:table-cell text-[13px] text-stone-900 font-medium tabular-nums">
                            {quoteVol > 0 ? formatCompactUsd(quoteVol) : '—'}
                          </td>

                          {/* 24h Trades */}
                          <td className="py-3.5 px-5 text-right hidden lg:table-cell text-[13px] text-stone-500 tabular-nums">
                            {trades > 0 ? trades.toLocaleString() : '—'}
                          </td>

                          {/* Action Buttons */}
                          <td className="py-3.5 px-5 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Link
                                href={marketHref}
                                onClick={(e) => e.stopPropagation()}
                                className="px-3 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition bg-white border border-stone-300 text-stone-800 group-hover:bg-[#1c1917] group-hover:text-white group-hover:border-[#1c1917]"
                              >
                                <BarChart3 className="w-3.5 h-3.5" />
                                <span>Chart &amp; Book</span>
                              </Link>

                              <Link
                                href={`/terminal?symbol=${encodeURIComponent(asset.bpSymbol)}`}
                                onClick={(e) => e.stopPropagation()}
                                className="cohere-btn-outline !py-1.5 !px-2.5 text-xs font-medium"
                                title={`Trade ${asset.unit}/USDC on Terminal`}
                              >
                                <span>Trade</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
