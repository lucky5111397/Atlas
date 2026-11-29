'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrderBookEntry } from '../../shared/types/agentConfig';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../context/AuthContext';
import {
  CRYPTO_ASSETS,
  findCryptoAsset,
  getBackpackFeedSymbol,
  isBackpackSupportedSymbol
} from '../lib/cryptoAssets';
import {
  mergeDepthSide,
  normalizeSnapshotSide,
  parseBackpackTickerFrame,
  patchLatestCandle,
  type ChartTf,
  type LiveCandleBar
} from '../lib/backpackStreams';
import type { LiveTradePrint } from './useProTerminalFeeds';

export interface MarketScreenerQuote {
  bpSymbol: string;
  feedSymbol: string;
  marketType: 'SPOT' | 'PERP';
  lastPrice: number;
  priceChange: number;
  priceChangePercent: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  quoteVolume24h: number;
  trades: number;
  source: 'backpack' | 'binance';
  tickDirection: 'up' | 'down' | null;
  lastTickAt: number;
}

function buildInitialQuotes(): Record<string, MarketScreenerQuote> {
  const initial: Record<string, MarketScreenerQuote> = {};
  for (const a of CRYPTO_ASSETS) {
    const feedSymbol = getBackpackFeedSymbol(a);
    initial[a.bpSymbol] = {
      bpSymbol: a.bpSymbol,
      feedSymbol,
      marketType: feedSymbol.endsWith('_PERP') ? 'PERP' : 'SPOT',
      lastPrice: a.defaultPrice,
      priceChange: 0,
      priceChangePercent: 0,
      high24h: a.defaultPrice,
      low24h: a.defaultPrice,
      volume24h: 0,
      quoteVolume24h: 0,
      trades: 0,
      source: 'backpack',
      tickDirection: null,
      lastTickAt: 0
    };
  }
  return initial;
}

/**
 * Real-time Backpack Exchange market screener + selected-pair chart & Level 2 order book hook.
 */
export function useMarketsFeed(selectedBpSymbol: string | null, timeframe: ChartTf) {
  const { user } = useAuth();

  const [quotesByBp, setQuotesByBp] = useState<Record<string, MarketScreenerQuote>>(buildInitialQuotes);
  const quotesRef = useRef(quotesByBp);
  quotesRef.current = quotesByBp;

  const [isLoadingTickers, setIsLoadingTickers] = useState<boolean>(true);
  const [screenerWsConnected, setScreenerWsConnected] = useState<boolean>(false);
  const [screenerTicks, setScreenerTicks] = useState<number>(0);

  // Selected currency Workspace state (Chart + Order Book + Live Trades)
  const [bids, setBids] = useState<OrderBookEntry[]>([]);
  const [asks, setAsks] = useState<OrderBookEntry[]>([]);
  const [recentTrades, setRecentTrades] = useState<LiveTradePrint[]>([]);
  const [candles, setCandles] = useState<LiveCandleBar[]>([]);
  const [activeLastPrice, setActiveLastPrice] = useState<number>(0);
  const [activeTickDir, setActiveTickDir] = useState<'up' | 'down' | null>(null);
  const [isLoadingDepth, setIsLoadingDepth] = useState<boolean>(false);
  const [isLoadingCandles, setIsLoadingCandles] = useState<boolean>(false);
  const [isPairWsConnected, setIsPairWsConnected] = useState<boolean>(false);
  const [pairWsTicks, setPairWsTicks] = useState<number>(0);
  const [activeFeedSource, setActiveFeedSource] = useState<'backpack' | 'binance'>('backpack');

  const lastActiveWsAtRef = useRef<number>(0);
  const prevActivePriceRef = useRef<number>(0);

  const fetchAllTickers = useCallback(async () => {
    if (!user) return;
    try {
      const res = await authFetch('/api/backpack/tickers');
      if (!res.ok) return;
      const json = await res.json();
      const rows = json?.tickers as
        | Record<
            string,
            {
              bpSymbol: string;
              feedSymbol?: string;
              marketType?: 'SPOT' | 'PERP';
              lastPrice: number;
              priceChange?: number;
              priceChangePercent: number;
              high24h: number;
              low24h: number;
              volume24h: number;
              quoteVolume24h: number;
              trades: number;
              source: 'backpack' | 'binance';
            }
          >
        | undefined;
      if (!rows) return;

      const now = Date.now();
      setQuotesByBp((prev) => {
        const next = { ...prev };
        for (const [bp, row] of Object.entries(rows)) {
          if (!Number.isFinite(row.lastPrice) || row.lastPrice <= 0) continue;
          const prevRow = prev[bp];
          // Avoid stepping backward if WS has updated this coin within the last 2s
          if (prevRow && prevRow.lastTickAt > now - 2000 && prevRow.lastPrice > 0) {
            next[bp] = {
              ...prevRow,
              quoteVolume24h: row.quoteVolume24h || prevRow.quoteVolume24h,
              volume24h: row.volume24h || prevRow.volume24h,
              high24h: Math.max(prevRow.high24h, row.high24h),
              low24h: prevRow.low24h > 0 ? Math.min(prevRow.low24h, row.low24h) : row.low24h,
              trades: Math.max(prevRow.trades, row.trades)
            };
            continue;
          }
          const dir: 'up' | 'down' | null =
            prevRow && prevRow.lastTickAt > 0 && row.lastPrice !== prevRow.lastPrice
              ? row.lastPrice > prevRow.lastPrice
                ? 'up'
                : 'down'
              : prevRow?.tickDirection ?? null;

          next[bp] = {
            bpSymbol: bp,
            feedSymbol: row.feedSymbol || prevRow?.feedSymbol || bp,
            marketType: row.marketType || prevRow?.marketType || 'SPOT',
            lastPrice: row.lastPrice,
            priceChange: row.priceChange ?? prevRow?.priceChange ?? 0,
            priceChangePercent: row.priceChangePercent,
            high24h: row.high24h || row.lastPrice,
            low24h: row.low24h || row.lastPrice,
            volume24h: row.volume24h || 0,
            quoteVolume24h: row.quoteVolume24h || 0,
            trades: row.trades || 0,
            source: row.source || 'backpack',
            tickDirection: dir,
            lastTickAt: dir ? now : prevRow?.lastTickAt || now
          };
        }
        return next;
      });
    } catch {
      // Handled gracefully with previous values & live WS
    } finally {
      setIsLoadingTickers(false);
    }
  }, [user]);

  // 1. Live Multi-Asset Backpack Screener Stream (REST snapshot + wss://ws.backpack.exchange all pairs)
  useEffect(() => {
    let isMounted = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: NodeJS.Timeout | null = null;

    const feedToBp = new Map<string, string>();
    const streamParams: string[] = [];
    for (const a of CRYPTO_ASSETS) {
      const feed = getBackpackFeedSymbol(a);
      feedToBp.set(feed, a.bpSymbol);
      streamParams.push(`ticker.${feed}`);
    }

    void fetchAllTickers();

    function connectScreenerWs() {
      if (!isMounted) return;
      try {
        ws = new WebSocket('wss://ws.backpack.exchange');
        ws.onopen = () => {
          if (!isMounted) return;
          setScreenerWsConnected(true);
          ws?.send(
            JSON.stringify({
              method: 'SUBSCRIBE',
              params: streamParams
            })
          );
        };

        ws.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const msg = JSON.parse(event.data);
            const stream = typeof msg.stream === 'string' ? msg.stream : '';
            if (!stream.startsWith('ticker.') || !msg.data) return;

            const feedSym = stream.slice('ticker.'.length);
            const bpSymbol = feedToBp.get(feedSym);
            if (!bpSymbol) return;

            const parsed = parseBackpackTickerFrame(msg.data);
            if (!parsed) return;

            const now = Date.now();
            setScreenerTicks((c) => c + 1);
            setIsLoadingTickers(false);
            setQuotesByBp((prev) => {
              const cur = prev[bpSymbol];
              if (!cur) return prev;
              const dir: 'up' | 'down' | null =
                parsed.lastPrice !== cur.lastPrice
                  ? parsed.lastPrice > cur.lastPrice
                    ? 'up'
                    : 'down'
                  : cur.tickDirection;
              return {
                ...prev,
                [bpSymbol]: {
                  ...cur,
                  lastPrice: parsed.lastPrice,
                  priceChange: parsed.priceChange ?? cur.priceChange,
                  priceChangePercent: parsed.priceChangePercent ?? cur.priceChangePercent,
                  high24h: parsed.high24h ?? cur.high24h,
                  low24h: parsed.low24h ?? cur.low24h,
                  volume24h: parsed.volume24h ?? cur.volume24h,
                  quoteVolume24h: parsed.quoteVolume24h ?? cur.quoteVolume24h,
                  trades: parsed.trades ?? cur.trades,
                  source: 'backpack',
                  tickDirection: dir,
                  lastTickAt: now
                }
              };
            });
          } catch {}
        };

        ws.onerror = () => {
          if (isMounted) setScreenerWsConnected(false);
        };

        ws.onclose = () => {
          if (!isMounted) return;
          setScreenerWsConnected(false);
          reconnectTimer = setTimeout(() => {
            if (isMounted) connectScreenerWs();
          }, 3000);
        };
      } catch {
        setScreenerWsConnected(false);
      }
    }

    connectScreenerWs();
    const restTimer = setInterval(() => void fetchAllTickers(), 5000);

    return () => {
      isMounted = false;
      clearInterval(restTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        try {
          ws.close();
        } catch {}
      }
    };
  }, [fetchAllTickers]);

  // 2. Active Selected Currency Real-Time Order Book & Live Trades (Backpack Exchange)
  useEffect(() => {
    if (!selectedBpSymbol) {
      setBids([]);
      setAsks([]);
      setRecentTrades([]);
      setCandles([]);
      setIsPairWsConnected(false);
      setIsLoadingDepth(false);
      setIsLoadingCandles(false);
      return;
    }

    let isMounted = true;
    let wsBp: WebSocket | null = null;
    let wsBin: WebSocket | null = null;
    let backupTimer: NodeJS.Timeout | null = null;

    const currentAsset = findCryptoAsset(selectedBpSymbol);
    const feedSymbol = getBackpackFeedSymbol(currentAsset);
    const nativeBp = isBackpackSupportedSymbol(feedSymbol);
    const seededQuote = quotesRef.current[currentAsset.bpSymbol];
    const startPrice = seededQuote?.lastPrice || currentAsset.defaultPrice;

    lastActiveWsAtRef.current = 0;
    prevActivePriceRef.current = startPrice;
    setActiveLastPrice(startPrice);
    setActiveTickDir(null);
    setActiveFeedSource(nativeBp ? 'backpack' : 'binance');
    setBids([]);
    setAsks([]);
    setRecentTrades([]);
    setIsLoadingDepth(true);
    setIsPairWsConnected(false);
    setPairWsTicks(0);

    async function fetchPairSnapshot(force = false) {
      if (!user) return;
      if (!force && Date.now() - lastActiveWsAtRef.current < 4500) return;

      try {
        const depthRes = await authFetch(
          `/api/backpack/depth?symbol=${encodeURIComponent(currentAsset.bpSymbol)}`
        );
        if (depthRes.ok && isMounted) {
          const json = await depthRes.json();
          if (Array.isArray(json.asks) && Array.isArray(json.bids)) {
            const parsedAsks = normalizeSnapshotSide(json.asks, true);
            const parsedBids = normalizeSnapshotSide(json.bids, false);
            setAsks(parsedAsks);
            setBids(parsedBids);
            if (json.source === 'binance') setActiveFeedSource('binance');
            if (parsedAsks[0]?.price && parsedBids[0]?.price && prevActivePriceRef.current <= 0) {
              const mid = (parsedAsks[0].price + parsedBids[0].price) / 2;
              prevActivePriceRef.current = mid;
              setActiveLastPrice(mid);
            }
          }
        }
      } catch {} finally {
        if (isMounted) setIsLoadingDepth(false);
      }

      try {
        const tradesRes = await authFetch(
          `/api/backpack/trades?symbol=${encodeURIComponent(currentAsset.bpSymbol)}&limit=35`
        );
        if (tradesRes.ok && isMounted) {
          const json = await tradesRes.json();
          if (Array.isArray(json)) {
            setRecentTrades(
              json
                .map((t: Record<string, unknown>) => ({
                  id: (t.id as string | number) ?? `${Date.now()}-${Math.random()}`,
                  price: parseFloat(String(t.price)),
                  quantity: parseFloat(String(t.quantity)),
                  side: t.isBuyerMaker ? ('SELL' as const) : ('BUY' as const),
                  timestamp: Number(t.timestamp) || Date.now()
                }))
                .filter((t) => Number.isFinite(t.price) && Number.isFinite(t.quantity))
                .sort((a, b) => b.timestamp - a.timestamp)
            );
          }
        }
      } catch {}
    }

    function startBinanceBackup() {
      if (!isMounted || wsBin) return;
      try {
        const base = currentAsset.unit.toLowerCase();
        wsBin = new WebSocket(
          `wss://stream.binance.com:9443/ws/${base}usdt@depth20@100ms/${base}usdt@trade`
        );
        wsBin.onopen = () => {
          if (!isMounted) return;
          setIsPairWsConnected(true);
          setActiveFeedSource('binance');
        };
        wsBin.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const d = JSON.parse(event.data);
            if (Array.isArray(d.bids) && Array.isArray(d.asks)) {
              lastActiveWsAtRef.current = Date.now();
              setBids(normalizeSnapshotSide(d.bids, false));
              setAsks(normalizeSnapshotSide(d.asks, true));
              setIsLoadingDepth(false);
              setIsPairWsConnected(true);
              setPairWsTicks((c) => c + 1);
            }
            if (d.e === 'trade') {
              const p = parseFloat(d.p);
              const q = parseFloat(d.q);
              if (Number.isFinite(p) && Number.isFinite(q)) {
                lastActiveWsAtRef.current = Date.now();
                const dir: 'up' | 'down' | null =
                  p !== prevActivePriceRef.current
                    ? p > prevActivePriceRef.current
                      ? 'up'
                      : 'down'
                    : null;
                prevActivePriceRef.current = p;
                if (dir) setActiveTickDir(dir);
                setActiveLastPrice(p);
                setPairWsTicks((c) => c + 1);
                setRecentTrades((prev) => [
                  {
                    id: d.t || `${Date.now()}-${Math.random()}`,
                    price: p,
                    quantity: q,
                    side: d.m ? 'SELL' : 'BUY',
                    timestamp: d.T || Date.now()
                  },
                  ...prev.slice(0, 49)
                ]);
                setCandles((prev) => patchLatestCandle(prev, p, q));
              }
            }
          } catch {}
        };
        wsBin.onclose = () => {
          wsBin = null;
          if (isMounted) setIsPairWsConnected(false);
        };
      } catch {}
    }

    void fetchPairSnapshot(true);

    if (nativeBp) {
      try {
        wsBp = new WebSocket('wss://ws.backpack.exchange');
        wsBp.onopen = () => {
          if (!isMounted) return;
          setIsPairWsConnected(true);
          setActiveFeedSource('backpack');
          wsBp?.send(
            JSON.stringify({
              method: 'SUBSCRIBE',
              params: [
                `depth.${feedSymbol}`,
                `trade.${feedSymbol}`,
                `bookTicker.${feedSymbol}`
              ]
            })
          );
        };

        wsBp.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.stream === `depth.${feedSymbol}` && msg.data) {
              const asksDelta = msg.data.a || [];
              const bidsDelta = msg.data.b || [];
              lastActiveWsAtRef.current = Date.now();
              if (asksDelta.length > 0) {
                setAsks((prev) => mergeDepthSide(prev, asksDelta, true));
              }
              if (bidsDelta.length > 0) {
                setBids((prev) => mergeDepthSide(prev, bidsDelta, false));
              }
              setIsLoadingDepth(false);
              setIsPairWsConnected(true);
              setActiveFeedSource('backpack');
              setPairWsTicks((c) => c + 1);
            }

            if (msg.stream === `bookTicker.${feedSymbol}` && msg.data) {
              const ask = parseFloat(msg.data.a);
              const bid = parseFloat(msg.data.b);
              if (Number.isFinite(ask) && Number.isFinite(bid) && ask > 0 && bid > 0) {
                lastActiveWsAtRef.current = Date.now();
                const mid = (ask + bid) / 2;
                const dir: 'up' | 'down' | null =
                  mid !== prevActivePriceRef.current
                    ? mid > prevActivePriceRef.current
                      ? 'up'
                      : 'down'
                    : null;
                prevActivePriceRef.current = mid;
                if (dir) setActiveTickDir(dir);
                setActiveLastPrice(mid);
                setPairWsTicks((c) => c + 1);
                setCandles((prev) => patchLatestCandle(prev, mid, 0));
              }
            }

            if (msg.stream === `trade.${feedSymbol}` && msg.data) {
              const t = msg.data;
              const p = parseFloat(t.p || t.price);
              const q = parseFloat(t.q || t.quantity);
              if (Number.isFinite(p) && Number.isFinite(q)) {
                lastActiveWsAtRef.current = Date.now();
                const dir: 'up' | 'down' | null =
                  p !== prevActivePriceRef.current
                    ? p > prevActivePriceRef.current
                      ? 'up'
                      : 'down'
                    : null;
                prevActivePriceRef.current = p;
                if (dir) setActiveTickDir(dir);
                setActiveLastPrice(p);
                setPairWsTicks((c) => c + 1);
                setRecentTrades((prev) => [
                  {
                    id: t.t || t.id || `${Date.now()}-${Math.random()}`,
                    price: p,
                    quantity: q,
                    side: t.m || t.isBuyerMaker ? 'SELL' : 'BUY',
                    timestamp: t.T || t.timestamp || Date.now()
                  },
                  ...prev.slice(0, 49)
                ]);
                setCandles((prev) => patchLatestCandle(prev, p, q));
              }
            }
          } catch {}
        };

        wsBp.onerror = () => {
          if (isMounted) startBinanceBackup();
        };

        wsBp.onclose = () => {
          if (isMounted) setIsPairWsConnected(false);
        };

        backupTimer = setTimeout(() => {
          if (isMounted && lastActiveWsAtRef.current === 0) {
            startBinanceBackup();
          }
        }, 6000);
      } catch {
        startBinanceBackup();
      }
    } else {
      startBinanceBackup();
    }

    const pollTimer = setInterval(() => void fetchPairSnapshot(false), 6000);

    return () => {
      isMounted = false;
      clearInterval(pollTimer);
      if (backupTimer) clearTimeout(backupTimer);
      if (wsBp) {
        try {
          wsBp.close();
        } catch {}
      }
      if (wsBin) {
        try {
          wsBin.close();
        } catch {}
      }
    };
  }, [selectedBpSymbol, user]);

  // 3. Historical Klines for Selected Currency
  useEffect(() => {
    if (!selectedBpSymbol || !user) return;
    let isMounted = true;
    setIsLoadingCandles(true);
    setCandles([]);

    async function loadKlines() {
      let loaded: LiveCandleBar[] = [];
      try {
        const res = await authFetch(
          `/api/backpack/klines?symbol=${encodeURIComponent(selectedBpSymbol!)}&interval=${encodeURIComponent(timeframe)}`
        );
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json?.candles)) {
            loaded = json.candles;
          }
        }
      } catch {}

      if (isMounted) {
        setCandles(loaded);
        setIsLoadingCandles(false);
      }
    }

    void loadKlines();
    return () => {
      isMounted = false;
    };
  }, [selectedBpSymbol, timeframe, user]);

  return {
    quotesByBp,
    isLoadingTickers,
    screenerWsConnected,
    screenerTicks,
    bids,
    asks,
    recentTrades,
    candles,
    activeLastPrice,
    activeTickDir,
    isLoadingDepth,
    isLoadingCandles,
    isPairWsConnected,
    pairWsTicks,
    activeFeedSource,
    refreshTickers: fetchAllTickers
  };
}
