'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { BACKEND_HTTP_URL, BACKEND_WS_URL } from '../lib/contractAddress';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../context/AuthContext';
import type { OrderBookData } from '../../shared/types/agentConfig';

export interface PlaceOrderParams {
  symbol?: string;
  side: 'BUY' | 'SELL';
  type?: 'LIMIT' | 'MARKET';
  price?: number;
  quantity: number;
}

export function useOrderBook() {
  const { user, getIdToken } = useAuth();
  const [data, setData] = useState<OrderBookData>({
    bids: [],
    asks: [],
    lastPrice: 3045.0,
    timestamp: Date.now()
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchBook = useCallback(async () => {
    if (!user) return;
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/orderbook`);
      if (res.ok) {
        const json = await res.json();
        if (json.bids && json.asks) {
          setData(json);
          setIsLoading(false);
        }
      }
    } catch {
      // Graceful fallback
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setData({
        bids: [],
        asks: [],
        lastPrice: 3045.0,
        timestamp: Date.now()
      });
      setIsLoading(true);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let isMounted = true;
    void fetchBook();

    let reconnectTimer: NodeJS.Timeout;

    async function connectWs() {
      if (!isMounted || !user) return;
      try {
        const token = await getIdToken();
        if (!token || !isMounted) return;

        const ws = new WebSocket(BACKEND_WS_URL);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(JSON.stringify({ type: 'AUTH', token }));
        };

        ws.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'ORDERBOOK_UPDATE' && msg.data) {
              setData(msg.data);
              setIsLoading(false);
            }
          } catch {
            // Ignore malformed WS
          }
        };

        ws.onclose = (ev) => {
          if (isMounted && ev.code !== 4001) {
            reconnectTimer = setTimeout(() => void connectWs(), 3000);
          }
        };
      } catch {
        if (isMounted) {
          reconnectTimer = setTimeout(() => void connectWs(), 3000);
        }
      }
    }

    void connectWs();

    const interval = setInterval(() => void fetchBook(), 2500);

    return () => {
      isMounted = false;
      clearTimeout(reconnectTimer);
      clearInterval(interval);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [user, getIdToken, fetchBook]);

  const placeOrder = async (params: PlaceOrderParams): Promise<{ success: boolean; error?: string }> => {
    setIsSubmitting(true);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/orderbook/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        if (json.depth) setData(json.depth);
        return { success: true };
      }
      return { success: false, error: json.error || 'Failed to persist order. Please retry.' };
    } catch (err) {
      return { success: false, error: (err as Error).message || 'Failed to reach server. Please retry.' };
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    ...data,
    isLoading,
    isSubmitting,
    placeOrder,
    refreshBook: fetchBook
  };
}
