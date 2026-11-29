'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OrderBookEntry } from '../../shared/types/agentConfig';
import { BACKEND_HTTP_URL } from '../lib/contractAddress';
import { authFetch } from '../lib/authFetch';
import {
  CRYPTO_ASSETS,
  findCryptoAsset,
  getBackpackFeedSymbol,
  isBackpackSupportedSymbol
} from '../lib/cryptoAssets';
import {
  mergeDepthSide,
  normalizeSnapshotSide,
  patchLatestCandle,
  type ChartTf,
  type LiveCandleBar
} from '../lib/backpackStreams';
import { useAuth } from '../context/AuthContext';

export type { ChartTf, LiveCandleBar };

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
  const tradeImpactByPairRef = useRef<Record<string, { shiftPct: number; updatedAt: number }>>({});

  const getActiveImpactShiftPct = useCallback((bpSymbol: string): number => {
    const entry = tradeImpactByPairRef.current[bpSymbol];
    if (!entry) return 0;
    const elapsedMs = Math.max(0, Date.now() - entry.updatedAt);
    const decayed = entry.shiftPct * Math.exp(-elapsedMs / 180_000);
    if (Math.abs(decayed) < 1e-6) {
      delete tradeImpactByPairRef.current[bpSymbol];
      return 0;
    }
    return decayed;
  }, []);

  const selectedPairRef = useRef(selectedPair);
  selectedPairRef.current = selectedPair;
  const lastPriceRef = useRef(lastPrice);
  lastPriceRef.current = lastPrice;

  const applyTradeImpact = useCallback(
    (params: {
      symbol: string;
      side: 'BUY' | 'SELL';
      quantity: number;
      notionalUsd: number;
      price?: number;
    }) => {
      const asset = findCryptoAsset(params.symbol);
      const bpSymbol = asset.bpSymbol;
      const notional = Math.max(10, Number(params.notionalUsd) || 0);
      // Larger manual or AI orders produce stronger directional market & order-book impact
      const magnitude = Math.min(0.025, Math.max(0.0008, notional / 1_800_000));
      const signedDelta = params.side === 'BUY' ? magnitude : -magnitude;
      const currentShift = getActiveImpactShiftPct(bpSymbol);
      const nextShift = Math.max(-0.08, Math.min(0.08, currentShift + signedDelta));
      tradeImpactByPairRef.current[bpSymbol] = {
        shiftPct: nextShift,
        updatedAt: Date.now()
      };

      // Update watchlist quote cleanly
      setWatchlistQuotes((prev) => {
        const existing = prev[bpSymbol];
        const base = existing?.lastPrice || asset.defaultPrice;
        const nextQuotePrice = Math.max(1e-6, base * (1 + signedDelta));
        return {
          ...prev,
          [bpSymbol]: {
            bpSymbol,
            lastPrice: nextQuotePrice,
            priceChangePercent: (existing?.priceChangePercent ?? 0) + signedDelta * 100
          }
        };
      });

      const activeBp = findCryptoAsset(selectedPairRef.current).bpSymbol;
      if (bpSymbol === activeBp) {
        const basePrice = params.price && params.price > 0 ? params.price : lastPriceRef.current;
        const impactedPrice = Math.max(1e-6, basePrice * (1 + signedDelta));
        setLastPrice(impactedPrice);

        setAsks((prevAsks) =>
          prevAsks.map((lvl, idx) => {
            const shiftedPrice = Math.max(1e-6, lvl.price * (1 + signedDelta));
            const consumed =
              params.side === 'BUY' && idx === 0
                ? Math.max(0.01, lvl.amount - Math.min(lvl.amount * 0.65, params.quantity))
                : lvl.amount;
            return {
              price: shiftedPrice,
              amount: consumed,
              total: shiftedPrice * consumed
            };
          })
        );

        setBids((prevBids) =>
          prevBids.map((lvl, idx) => {
            const shiftedPrice = Math.max(1e-6, lvl.price * (1 + signedDelta));
            const consumed =
              params.side === 'SELL' && idx === 0
                ? Math.max(0.01, lvl.amount - Math.min(lvl.amount * 0.65, params.quantity))
                : lvl.amount;
            return {
              price: shiftedPrice,
              amount: consumed,
              total: shiftedPrice * consumed
            };
          })
        );

        setCandles((prev) => patchLatestCandle(prev, impactedPrice, params.quantity));
        setTrades((prev) => [
          {
            id: `impact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            price: impactedPrice,
            quantity: params.quantity,
            side: params.side,
            timestamp: Date.now()
          },
          ...prev.slice(0, 49)
        ]);
      }
    },
    [getActiveImpactShiftPct]
  );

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
          const adjusted: Record<string, WatchlistPairQuote> = {};
          for (const [bp, row] of Object.entries(rows)) {
            const shift = getActiveImpactShiftPct(bp);
            adjusted[bp] = {
              ...row,
              lastPrice: shift !== 0 ? row.lastPrice * (1 + shift) : row.lastPrice,
              priceChangePercent: row.priceChangePercent + shift * 100
            };
          }
          setWatchlistQuotes((prev) => ({ ...prev, ...adjusted }));
        }
      } catch {}
    }

    void loadWatchlist();
    const timer = setInterval(() => void loadWatchlist(), 7000);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [user, getActiveImpactShiftPct]);

  // 2. Active Pair Depth + Trades REST + WebSocket streams
  useEffect(() => {
    let isMounted = true;
    let wsBackpack: WebSocket | null = null;
    let wsBinance: WebSocket | null = null;
    let backupTimeout: NodeJS.Timeout | null = null;

    const currentAsset = findCryptoAsset(selectedPair);
    const feedSymbol = getBackpackFeedSymbol(currentAsset);
    const nativeBp = isBackpackSupportedSymbol(feedSymbol);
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
              const rawP = parseFloat(d.p);
              const q = parseFloat(d.q);
              if (Number.isFinite(rawP) && Number.isFinite(q)) {
                const shift = getActiveImpactShiftPct(currentAsset.bpSymbol);
                const p = shift !== 0 ? rawP * (1 + shift) : rawP;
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
              params: [`depth.${feedSymbol}`, `trade.${feedSymbol}`]
            })
          );
        };
        wsBackpack.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.stream === `depth.${feedSymbol}` && msg.data) {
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

            if (msg.stream === `trade.${feedSymbol}` && msg.data) {
              const t = msg.data;
              const rawPrice = parseFloat(t.p || t.price);
              const tradeQty = parseFloat(t.q || t.quantity);
              if (Number.isFinite(rawPrice) && Number.isFinite(tradeQty)) {
                const shift = getActiveImpactShiftPct(currentAsset.bpSymbol);
                const tradePrice = shift !== 0 ? rawPrice * (1 + shift) : rawPrice;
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
    cancelOrder,
    applyTradeImpact
  };
}
