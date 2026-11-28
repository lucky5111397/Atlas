'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrderBookEntry } from '../../shared/types/agentConfig';
import { BACKEND_HTTP_URL } from '../lib/contractAddress';
import { authFetch } from '../lib/authFetch';
import { CRYPTO_ASSETS, findCryptoAsset, isBackpackSupportedSymbol } from '../lib/cryptoAssets';
import { useAuth } from '../context/AuthContext';

export interface LiveTradePrint {
  id: number | string;
  price: number;
  quantity: number;
  side: 'BUY' | 'SELL';
  timestamp: number;
}

export interface WorkingOrderItem {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'MARKET';
  price: number;
  quantity: number;
  filledQuantity: number;
  remainingQuantity: number;
  status: string;
  timestamp: number;
}

export interface WatchlistPairQuote {
  bpSymbol: string;
  lastPrice: number;
  priceChangePercent: number;
}

export interface LiveCandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type ChartTf = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

function mergeDepthSide(
  current: OrderBookEntry[],
  deltas: [string, string][],
  isAsk: boolean
): OrderBookEntry[] {
  const map = new Map<number, number>();
  for (const row of current) {
    map.set(row.price, row.amount);
  }
  for (const [pStr, qStr] of deltas) {
    const price = parseFloat(pStr);
    const amount = parseFloat(qStr);
    if (!Number.isFinite(price)) continue;
    if (!Number.isFinite(amount) || amount <= 0.0000001) {
      map.delete(price);
    } else {
      map.set(price, amount);
    }
  }
  const merged: OrderBookEntry[] = [];
  map.forEach((amount, price) => {
    merged.push({ price, amount, total: price * amount });
  });
  merged.sort((a, b) => (isAsk ? a.price - b.price : b.price - a.price));
  return merged.slice(0, 60);
}

function normalizeSnapshotSide(arr: [string, string][], isAsk: boolean): OrderBookEntry[] {
  return arr
    .map(([p, q]) => {
      const price = parseFloat(p);
      const amount = parseFloat(q);
      return { price, amount, total: price * amount };
    })
    .filter((r) => Number.isFinite(r.price) && Number.isFinite(r.amount) && r.amount > 0)
    .sort((a, b) => (isAsk ? a.price - b.price : b.price - a.price))
    .slice(0, 60);
}

function patchLatestCandle(prev: LiveCandleBar[], tradePrice: number, tradeQty: number): LiveCandleBar[] {
  if (prev.length === 0) return prev;
  const copy = [...prev];
  const last = copy[copy.length - 1];
  copy[copy.length - 1] = {
    ...last,
    close: tradePrice,
    high: Math.max(last.high, tradePrice),
    low: Math.min(last.low, tradePrice),
    volume: last.volume + tradeQty
  };
  return copy;
}

export function useProTerminalFeeds(selectedPair: string, timeframe: ChartTf) {
  const { user } = useAuth();
  const initialAsset = findCryptoAsset(selectedPair);

  const [bids, setBids] = useState<OrderBookEntry[]>([]);
  const [asks, setAsks] = useState<OrderBookEntry[]>([]);
  const [lastPrice, setLastPrice] = useState<number>(initialAsset.defaultPrice);
  const [trades, setTrades] = useState<LiveTradePrint[]>([]);
  const [candles, setCandles] = useState<LiveCandleBar[]>([]);
  const [isLoadingDepth, setIsLoadingDepth] = useState<boolean>(true);
  const [isLoadingCandles, setIsLoadingCandles] = useState<boolean>(true);
  const [isWsConnected, setIsWsConnected] = useState<boolean>(false);
  const [wsTicks, setWsTicks] = useState<number>(0);

  const [openOrders, setOpenOrders] = useState<WorkingOrderItem[]>([]);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);

  const [watchlistQuotes, setWatchlistQuotes] = useState<Record<string, WatchlistPairQuote>>(() => {
    const seeded: Record<string, WatchlistPairQuote> = {};
    for (const a of CRYPTO_ASSETS) {
      seeded[a.bpSymbol] = {
        bpSymbol: a.bpSymbol,
        lastPrice: a.defaultPrice,
        priceChangePercent: 0
      };
    }
    return seeded;
  });

  const watchlistQuotesRef = useRef(watchlistQuotes);
  watchlistQuotesRef.current = watchlistQuotes;
  const lastWsDataAtRef = useRef<number>(0);

  // 1. Live multi-pair quotes via authenticated Next server proxy (avoids browser CORS 403 on CloudFront)
  useEffect(() => {
    if (!user) return;
    let isMounted = true;

    async function loadWatchlist() {
      try {
        const res = await authFetch('/api/backpack/tickers');
        if (!res.ok || !isMounted) return;
        const json = await res.json();
        const rows = json?.tickers as Record<string, WatchlistPairQuote> | undefined;
        if (rows && Object.keys(rows).length > 0 && isMounted) {
          setWatchlistQuotes((prev) => ({ ...prev, ...rows }));
        }
      } catch {}
    }

    void loadWatchlist();
    const timer = setInterval(() => void loadWatchlist(), 7000);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [user]);

  // 2. Active Pair Depth + Trades REST + WebSocket streams
  useEffect(() => {
    let isMounted = true;
    let wsBackpack: WebSocket | null = null;
    let wsBinance: WebSocket | null = null;
    let backupTimeout: NodeJS.Timeout | null = null;

    const currentAsset = findCryptoAsset(selectedPair);
    const nativeBp = isBackpackSupportedSymbol(currentAsset.bpSymbol);
    lastWsDataAtRef.current = 0;

    // Immediately reset stale depth/trades and seed price from current watchlist quote
    const seededQuote = watchlistQuotesRef.current[currentAsset.bpSymbol];
    setAsks([]);
    setBids([]);
    setTrades([]);
    setLastPrice(seededQuote?.lastPrice || currentAsset.defaultPrice);
    setIsLoadingDepth(true);
    setIsWsConnected(false);
    setWsTicks(0);

    async function fetchPairSnapshot(force = false) {
      if (!user) return;
      // Do not overwrite live delta-merged orderbook/trades while WS is actively streaming
      if (!force && Date.now() - lastWsDataAtRef.current < 4500) return;

      try {
        let depthRes = await authFetch(`/api/backpack/depth?symbol=${encodeURIComponent(selectedPair)}`);
        if (!depthRes.ok) {
          depthRes = await authFetch(
            `${BACKEND_HTTP_URL}/api/backpack/depth?symbol=${encodeURIComponent(selectedPair)}`
          );
        }
        if (depthRes.ok && isMounted) {
          const json = await depthRes.json();
          if (Array.isArray(json.asks) && Array.isArray(json.bids)) {
            const parsedAsks = normalizeSnapshotSide(json.asks, true);
            const parsedBids = normalizeSnapshotSide(json.bids, false);
            setAsks(parsedAsks);
            setBids(parsedBids);
            if (parsedAsks[0]?.price && parsedBids[0]?.price) {
              setLastPrice((parsedAsks[0].price + parsedBids[0].price) / 2);
            } else if (parsedAsks[0]?.price) {
              setLastPrice(parsedAsks[0].price);
            }
          }
        }
      } catch {
        // Silent
      } finally {
        if (isMounted) setIsLoadingDepth(false);
      }

      try {
        let tradesRes = await authFetch(
          `/api/backpack/trades?symbol=${encodeURIComponent(selectedPair)}&limit=30`
        );
        if (!tradesRes.ok) {
          tradesRes = await authFetch(
            `${BACKEND_HTTP_URL}/api/backpack/trades?symbol=${encodeURIComponent(selectedPair)}&limit=30`
          );
        }
        if (tradesRes.ok && isMounted) {
          const json = await tradesRes.json();
          if (Array.isArray(json)) {
            setTrades(
              json
                .map((t: Record<string, unknown>) => ({
                  id: (t.id as string | number) ?? `${Date.now()}-${Math.random()}`,
                  price: parseFloat(String(t.price)),
                  quantity: parseFloat(String(t.quantity)),
                  side: t.isBuyerMaker ? ('SELL' as const) : ('BUY' as const),
                  timestamp: Number(t.timestamp) || Date.now()
                }))
                .filter((t) => Number.isFinite(t.price) && Number.isFinite(t.quantity))
            );
          }
        }
      } catch {
        // Silent
      }
    }

    function startBinanceWs() {
      if (!isMounted || wsBinance) return;
      try {
        const base = currentAsset.unit.toLowerCase();
        wsBinance = new WebSocket(
          `wss://stream.binance.com:9443/ws/${base}usdt@depth20@100ms/${base}usdt@trade`
        );
        wsBinance.onopen = () => {
          if (isMounted) setIsWsConnected(true);
        };
        wsBinance.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const d = JSON.parse(event.data);
            if (Array.isArray(d.bids) && Array.isArray(d.asks)) {
              lastWsDataAtRef.current = Date.now();
              const parsedBids = normalizeSnapshotSide(d.bids, false);
              const parsedAsks = normalizeSnapshotSide(d.asks, true);
              setBids(parsedBids);
              setAsks(parsedAsks);
              if (parsedAsks[0]?.price && parsedBids[0]?.price) {
                setLastPrice((parsedAsks[0].price + parsedBids[0].price) / 2);
              }
              setIsLoadingDepth(false);
              setIsWsConnected(true);
              setWsTicks((c) => c + 1);
            }

            if (d.e === 'trade') {
              const p = parseFloat(d.p);
              const q = parseFloat(d.q);
              if (Number.isFinite(p) && Number.isFinite(q)) {
                lastWsDataAtRef.current = Date.now();
                const trade: LiveTradePrint = {
                  id: d.t || `${Date.now()}-${Math.random()}`,
                  price: p,
                  quantity: q,
                  side: d.m ? 'SELL' : 'BUY',
                  timestamp: d.T || Date.now()
                };
                setTrades((prev) => [trade, ...prev.slice(0, 49)]);
                setLastPrice(p);
                setWsTicks((c) => c + 1);
                setCandles((prev) => patchLatestCandle(prev, p, q));
              }
            }
          } catch {}
        };
        wsBinance.onclose = () => {
          wsBinance = null;
          if (isMounted) setIsWsConnected(false);
        };
      } catch {}
    }

    void fetchPairSnapshot(true);

    if (nativeBp) {
      try {
        wsBackpack = new WebSocket('wss://ws.backpack.exchange');
        wsBackpack.onopen = () => {
          if (!isMounted) return;
          setIsWsConnected(true);
          wsBackpack?.send(
            JSON.stringify({
              method: 'SUBSCRIBE',
              params: [`depth.${selectedPair}`, `trade.${selectedPair}`]
            })
          );
        };
        wsBackpack.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.stream === `depth.${selectedPair}` && msg.data) {
              const asksDelta = msg.data.a || [];
              const bidsDelta = msg.data.b || [];
              lastWsDataAtRef.current = Date.now();
              if (asksDelta.length > 0) {
                setAsks((prev) => mergeDepthSide(prev, asksDelta, true));
              }
              if (bidsDelta.length > 0) {
                setBids((prev) => mergeDepthSide(prev, bidsDelta, false));
              }
              setIsLoadingDepth(false);
              setIsWsConnected(true);
              setWsTicks((c) => c + 1);
            }

            if (msg.stream === `trade.${selectedPair}` && msg.data) {
              const t = msg.data;
              const tradePrice = parseFloat(t.p || t.price);
              const tradeQty = parseFloat(t.q || t.quantity);
              if (Number.isFinite(tradePrice) && Number.isFinite(tradeQty)) {
                lastWsDataAtRef.current = Date.now();
                const trade: LiveTradePrint = {
                  id: t.t || t.id || `${Date.now()}-${Math.random()}`,
                  price: tradePrice,
                  quantity: tradeQty,
                  side: t.m || t.isBuyerMaker ? 'SELL' : 'BUY',
                  timestamp: t.T || t.timestamp || Date.now()
                };
                setTrades((prev) => [trade, ...prev.slice(0, 49)]);
                setLastPrice(tradePrice);
                setWsTicks((c) => c + 1);
                setCandles((prev) => patchLatestCandle(prev, tradePrice, tradeQty));
              }
            }
          } catch {}
        };
        wsBackpack.onerror = () => {
          if (isMounted) startBinanceWs();
        };
        wsBackpack.onclose = () => {
          if (isMounted) setIsWsConnected(false);
        };

        backupTimeout = setTimeout(() => {
          if (isMounted && lastWsDataAtRef.current === 0) {
            startBinanceWs();
          }
        }, 6000);
      } catch {
        startBinanceWs();
      }
    } else {
      startBinanceWs();
    }

    const pollTimer = setInterval(() => void fetchPairSnapshot(false), 6000);

    return () => {
      isMounted = false;
      clearInterval(pollTimer);
      if (backupTimeout) clearTimeout(backupTimeout);
      if (wsBackpack) {
        try { wsBackpack.close(); } catch {}
      }
      if (wsBinance) {
        try { wsBinance.close(); } catch {}
      }
    };
  }, [selectedPair, user]);

  // 3. Historical Klines via authenticated Next proxy (zero CloudFront CORS / range errors)
  useEffect(() => {
    if (!user) return;
    let isMounted = true;
    setIsLoadingCandles(true);
    setCandles([]);

    async function loadKlines() {
      let loaded: LiveCandleBar[] = [];
      try {
        const res = await authFetch(
          `/api/backpack/klines?symbol=${encodeURIComponent(selectedPair)}&interval=${encodeURIComponent(timeframe)}`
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
  }, [selectedPair, timeframe, user]);

  // 4. Open working orders from matching engine
  const fetchOpenOrders = useCallback(async () => {
    if (!user) return;
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/orderbook/orders`);
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.orders)) {
          setOpenOrders(json.orders);
        }
      }
    } catch {}
  }, [user]);

  useEffect(() => {
    void fetchOpenOrders();
    const t = setInterval(() => void fetchOpenOrders(), 3000);
    return () => clearInterval(t);
  }, [fetchOpenOrders]);

  const cancelOrder = useCallback(async (orderId: string): Promise<boolean> => {
    setCancellingOrderId(orderId);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/orderbook/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId })
      });
      if (res.ok) {
        setOpenOrders((prev) => prev.filter((o) => o.id !== orderId));
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      setCancellingOrderId(null);
    }
  }, []);

  return {
    bids,
    asks,
    lastPrice,
    trades,
    candles,
    isLoadingDepth,
    isLoadingCandles,
    isWsConnected,
    wsTicks,
    watchlistQuotes,
    openOrders,
    cancellingOrderId,
    refreshOpenOrders: fetchOpenOrders,
    cancelOrder
  };
}
