'use client';

import { useState, useEffect, useRef } from 'react';
import { findCryptoAsset, isBackpackSupportedSymbol } from '../lib/cryptoAssets';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../context/AuthContext';

export interface BackpackTickerData {
  symbol: string;
  lastPrice: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  quoteVolume24h: number;
  priceChange: number;
  priceChangePercent: number;
  trades: number;
  isLoading: boolean;
  tickDirection: 'up' | 'down' | null;
  isWsConnected: boolean;
  wsMessageCount: number;
  feedSource: 'backpack' | 'binance';
}

export function useBackpackTicker(symbol: string = 'ETH_USDC'): BackpackTickerData {
  const { user } = useAuth();
  const initialAsset = findCryptoAsset(symbol);
  const prevPriceRef = useRef<number>(initialAsset.defaultPrice);
  const lastWsTickAtRef = useRef<number>(0);

  const [data, setData] = useState<BackpackTickerData>({
    symbol: initialAsset.bpSymbol,
    lastPrice: initialAsset.defaultPrice,
    high24h: initialAsset.defaultPrice,
    low24h: initialAsset.defaultPrice,
    volume24h: 0,
    quoteVolume24h: 0,
    priceChange: 0,
    priceChangePercent: 0,
    trades: 0,
    isLoading: true,
    tickDirection: null,
    isWsConnected: false,
    wsMessageCount: 0,
    feedSource: isBackpackSupportedSymbol(initialAsset.bpSymbol) ? 'backpack' : 'binance'
  });

  useEffect(() => {
    let isMounted = true;
    let wsBackpack: WebSocket | null = null;
    let wsBinance: WebSocket | null = null;
    let fallbackInterval: NodeJS.Timeout | null = null;
    let backupTimeout: NodeJS.Timeout | null = null;

    const currentAsset = findCryptoAsset(symbol);
    const nativeBp = isBackpackSupportedSymbol(currentAsset.bpSymbol);
    prevPriceRef.current = currentAsset.defaultPrice;
    lastWsTickAtRef.current = 0;

    // Reset immediately on symbol switch so previous asset stats never bleed through
    setData({
      symbol: currentAsset.bpSymbol,
      lastPrice: currentAsset.defaultPrice,
      high24h: currentAsset.defaultPrice,
      low24h: currentAsset.defaultPrice,
      volume24h: 0,
      quoteVolume24h: 0,
      priceChange: 0,
      priceChangePercent: 0,
      trades: 0,
      isLoading: true,
      tickDirection: null,
      isWsConnected: false,
      wsMessageCount: 0,
      feedSource: nativeBp ? 'backpack' : 'binance'
    });

    function startBinanceWs() {
      if (!isMounted || wsBinance) return;
      try {
        const binancePair = `${currentAsset.unit.toLowerCase()}usdt`;
        wsBinance = new WebSocket(`wss://stream.binance.com:9443/ws/${binancePair}@ticker`);

        wsBinance.onopen = () => {
          if (!isMounted) return;
          setData((prev) => ({
            ...prev,
            isWsConnected: true,
            isLoading: false,
            feedSource: 'binance'
          }));
        };

        wsBinance.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const d = JSON.parse(event.data);
            if (d && d.c) {
              const nextPrice = parseFloat(d.c);
              if (!Number.isFinite(nextPrice) || nextPrice <= 0) return;

              lastWsTickAtRef.current = Date.now();
              let dir: 'up' | 'down' | null = null;
              if (prevPriceRef.current && nextPrice !== prevPriceRef.current) {
                dir = nextPrice > prevPriceRef.current ? 'up' : 'down';
              }
              prevPriceRef.current = nextPrice;

              // Binance 24hr WS field `P` is already percentage points (e.g. "-0.94")
              const pct = parseFloat(d.P) || 0;

              setData((prev) => ({
                ...prev,
                symbol: currentAsset.bpSymbol,
                lastPrice: nextPrice,
                high24h: parseFloat(d.h) || prev.high24h,
                low24h: parseFloat(d.l) || prev.low24h,
                volume24h: parseFloat(d.v) || prev.volume24h,
                quoteVolume24h: parseFloat(d.q) || prev.quoteVolume24h,
                priceChange: parseFloat(d.p) || 0,
                priceChangePercent: pct,
                trades: parseInt(d.n, 10) || prev.trades,
                isLoading: false,
                tickDirection: dir ?? prev.tickDirection,
                isWsConnected: true,
                wsMessageCount: prev.wsMessageCount + 1,
                feedSource: 'binance'
              }));
            }
          } catch {}
        };

        wsBinance.onclose = () => {
          wsBinance = null;
          if (isMounted) {
            setData((prev) => ({ ...prev, isWsConnected: false }));
          }
        };
      } catch {}
    }

    async function fetchInitial(force = false) {
      if (!user) return;
      // Avoid overwriting live WebSocket ticks with REST polling once ticks are flowing
      if (!force && Date.now() - lastWsTickAtRef.current < 4000) return;
      try {
        const res = await authFetch(
          `/api/backpack/ticker?symbol=${encodeURIComponent(currentAsset.bpSymbol)}`
        );
        if (res.ok && isMounted) {
          const json = await res.json();
          const nextPrice = parseFloat(json.lastPrice) || currentAsset.defaultPrice;
          // /api/backpack/ticker already normalizes priceChangePercent to percentage points (e.g. -0.94 -> -0.94%)
          const pct = parseFloat(json.priceChangePercent) || 0;

          setData((prev) => ({
            ...prev,
            symbol: json.symbol || currentAsset.bpSymbol,
            lastPrice: nextPrice,
            high24h: parseFloat(json.high) || nextPrice,
            low24h: parseFloat(json.low) || nextPrice,
            volume24h: parseFloat(json.volume) || 0,
            quoteVolume24h: parseFloat(json.quoteVolume) || 0,
            priceChange: parseFloat(json.priceChange) || 0,
            priceChangePercent: pct,
            trades: parseInt(json.trades, 10) || 0,
            isLoading: false,
            feedSource: json.source === 'binance' ? 'binance' : prev.feedSource
          }));
          prevPriceRef.current = nextPrice;
        }
      } catch {}
    }

    void fetchInitial(true);

    if (nativeBp) {
      try {
        wsBackpack = new WebSocket('wss://ws.backpack.exchange');

        wsBackpack.onopen = () => {
          if (!isMounted) return;
          setData((prev) => ({
            ...prev,
            isWsConnected: true,
            isLoading: false,
            feedSource: 'backpack'
          }));

          wsBackpack?.send(
            JSON.stringify({
              method: 'SUBSCRIBE',
              params: [
                `ticker.${currentAsset.bpSymbol}`,
                `bookTicker.${currentAsset.bpSymbol}`
              ]
            })
          );
        };

        wsBackpack.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const msg = JSON.parse(event.data);

            if (msg.stream === `ticker.${currentAsset.bpSymbol}` && msg.data) {
              const d = msg.data;
              const nextPrice = parseFloat(d.c);
              if (Number.isFinite(nextPrice) && nextPrice > 0) {
                lastWsTickAtRef.current = Date.now();
                let dir: 'up' | 'down' | null = null;
                if (prevPriceRef.current && nextPrice !== prevPriceRef.current) {
                  dir = nextPrice > prevPriceRef.current ? 'up' : 'down';
                }
                prevPriceRef.current = nextPrice;

                const open = parseFloat(d.o) || nextPrice;
                const pct = open > 0 ? ((nextPrice - open) / open) * 100 : 0;

                setData((prev) => ({
                  ...prev,
                  symbol: currentAsset.bpSymbol,
                  lastPrice: nextPrice,
                  high24h: parseFloat(d.h) || prev.high24h,
                  low24h: parseFloat(d.l) || prev.low24h,
                  volume24h: parseFloat(d.v) || prev.volume24h,
                  quoteVolume24h: parseFloat(d.V) || prev.quoteVolume24h,
                  priceChange: nextPrice - open,
                  priceChangePercent: pct,
                  trades: parseInt(d.n, 10) || prev.trades,
                  isLoading: false,
                  tickDirection: dir ?? prev.tickDirection,
                  isWsConnected: true,
                  wsMessageCount: prev.wsMessageCount + 1,
                  feedSource: 'backpack'
                }));
              }
            }

            if (msg.stream === `bookTicker.${currentAsset.bpSymbol}` && msg.data) {
              const d = msg.data;
              const ask = parseFloat(d.a);
              const bid = parseFloat(d.b);
              if (Number.isFinite(ask) && Number.isFinite(bid) && ask > 0 && bid > 0) {
                lastWsTickAtRef.current = Date.now();
                const midPrice = (ask + bid) / 2;
                let dir: 'up' | 'down' | null = null;
                if (prevPriceRef.current && midPrice !== prevPriceRef.current) {
                  dir = midPrice > prevPriceRef.current ? 'up' : 'down';
                }
                prevPriceRef.current = midPrice;

                setData((prev) => ({
                  ...prev,
                  lastPrice: midPrice,
                  tickDirection: dir ?? prev.tickDirection,
                  isWsConnected: true,
                  wsMessageCount: prev.wsMessageCount + 1,
                  feedSource: 'backpack'
                }));
              }
            }
          } catch {}
        };

        wsBackpack.onerror = () => {
          if (isMounted) startBinanceWs();
        };

        wsBackpack.onclose = () => {
          if (isMounted) {
            setData((prev) => ({ ...prev, isWsConnected: false }));
          }
        };

        // Fallback to Binance WS only if Backpack has delivered 0 WS frames after 6s
        backupTimeout = setTimeout(() => {
          if (isMounted && lastWsTickAtRef.current === 0) {
            startBinanceWs();
          }
        }, 6000);
      } catch {
        startBinanceWs();
      }
    } else {
      startBinanceWs();
    }

    fallbackInterval = setInterval(() => void fetchInitial(false), 6000);

    return () => {
      isMounted = false;
      if (backupTimeout) clearTimeout(backupTimeout);
      if (fallbackInterval) clearInterval(fallbackInterval);
      if (wsBackpack) {
        try { wsBackpack.close(); } catch {}
      }
      if (wsBinance) {
        try { wsBinance.close(); } catch {}
      }
    };
  }, [symbol, user]);

  return data;
}
