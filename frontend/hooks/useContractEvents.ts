'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { BACKEND_WS_URL, BACKEND_HTTP_URL } from '../lib/contractAddress';
import { authFetch } from '../lib/authFetch';
import { useAuth } from '../context/AuthContext';
import type { TradeEventPayload, AgentConfig } from '../../shared/types/agentConfig';

export interface KillSwitchToggleResult {
  ok: boolean;
  active: boolean;
  deactivatedCount?: number;
  cancelledOrdersCount?: number;
  closedPositionsCount?: number;
  rejectedPendingCount?: number;
  error?: string;
}

export interface ContractEventsState {
  events: TradeEventPayload[];
  pendingTrades: TradeEventPayload[];
  currentPrice: number;
  priceSource: 'live' | 'mock';
  isConnected: boolean;
  agentConfig: AgentConfig | null;
  killSwitchActive: boolean;
  actionError: string | null;
  clearActionError: () => void;
  refreshStatus: () => Promise<void>;
  approveTrade: (tradeId: string) => Promise<boolean>;
  rejectTrade: (tradeId: string) => Promise<boolean>;
  triggerKillSwitch: () => Promise<boolean>;
  toggleKillSwitch: (
    nextActive?: boolean,
    marketPrices?: Record<string, number>
  ) => Promise<KillSwitchToggleResult>;
  nudgePrice: (delta: number) => Promise<boolean>;
  simulateTrade: (params: { amount: number; price: number; status?: string; reason?: string }) => Promise<boolean>;
}

export function useContractEvents(): ContractEventsState {
  const { user, getIdToken } = useAuth();
  const [events, setEvents] = useState<TradeEventPayload[]>([]);
  const [currentPrice, setCurrentPrice] = useState<number>(3045.0);
  const [priceSource, setPriceSource] = useState<'live' | 'mock'>('live');
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [agentConfig, setAgentConfig] = useState<AgentConfig | null>(null);
  const [killSwitchActive, setKillSwitchActive] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Derive pending approvals
  const pendingTrades = events.filter((e) => e.status === 'PENDING_APPROVAL');

  const clearActionError = useCallback(() => {
    setActionError(null);
  }, []);

  const fetchInitialStatus = useCallback(async () => {
    if (!user) return;
    try {
      const [res, eventsRes] = await Promise.all([
        authFetch(`${BACKEND_HTTP_URL}/api/status`),
        authFetch(`${BACKEND_HTTP_URL}/api/events`)
      ]);

      if (res.ok) {
        const data = await res.json();
        if (data.currentPrice) setCurrentPrice(data.currentPrice);
        if (data.config) setAgentConfig(data.config);
        if (typeof data.killSwitchActive === 'boolean') {
          setKillSwitchActive(data.killSwitchActive);
        }
      }
      if (eventsRes.ok) {
        const data = await eventsRes.json();
        if (Array.isArray(data.events)) setEvents(data.events);
      }
    } catch {
      // Handled gracefully
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setEvents([]);
      setAgentConfig(null);
      setKillSwitchActive(false);
      setIsConnected(false);
      setActionError(null);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let isMounted = true;
    void fetchInitialStatus();

    let reconnectTimer: NodeJS.Timeout;

    async function connect() {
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
            if (msg.type === 'AUTH_OK') {
              setIsConnected(true);
            } else if (msg.type === 'PRICE_TICK') {
              setCurrentPrice(msg.data.price);
              setPriceSource(msg.data.source);
            } else if (msg.type === 'TRADE_EVENT') {
              setEvents((prev) => [msg.data, ...prev.filter((e) => e.tradeId !== msg.data.tradeId)]);
            } else if (msg.type === 'EVENT_HISTORY') {
              setEvents(Array.isArray(msg.data) ? msg.data : []);
            } else if (msg.type === 'CONFIG_UPDATED') {
              setAgentConfig(msg.data);
            } else if (msg.type === 'KILL_SWITCH_STATE') {
              setKillSwitchActive(Boolean(msg.data?.active));
            } else if (msg.type === 'PAPER_PORTFOLIO_UPDATED' && typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('atlas:paper-portfolio-updated', { detail: msg.data })
              );
            }
          } catch (err) {
            console.error('Error parsing WS message:', err);
          }
        };

        ws.onclose = (ev) => {
          if (!isMounted) return;
          setIsConnected(false);
          if (ev.code !== 4001) {
            reconnectTimer = setTimeout(() => void connect(), 3000);
          }
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        if (isMounted) {
          reconnectTimer = setTimeout(() => void connect(), 3000);
        }
      }
    }

    void connect();

    return () => {
      isMounted = false;
      clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [user, getIdToken, fetchInitialStatus]);

  const approveTrade = async (tradeId: string): Promise<boolean> => {
    setActionError(null);
    const existing = events.find((e) => e.tradeId === tradeId);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/trade/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tradeId })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(json.error || 'Failed to persist trade approval. Please retry.');
        return false;
      }
      const approvedEvent: TradeEventPayload = json.event || {
        tradeId,
        timestamp: Date.now(),
        status: 'APPROVED',
        asset: existing?.asset || 'ETH/USDC',
        action: existing?.action || 'BUY',
        amount: existing?.amount || 0.8,
        price: existing?.price || currentPrice,
        txHash: json.txHash
      };
      setEvents((prev) => [approvedEvent, ...prev.filter((e) => e.tradeId !== tradeId)]);
      return true;
    } catch {
      setActionError('Unable to reach server to approve trade. Please retry.');
      return false;
    }
  };

  const rejectTrade = async (tradeId: string): Promise<boolean> => {
    setActionError(null);
    const existing = events.find((e) => e.tradeId === tradeId);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/trade/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tradeId, reason: 'Manually rejected by owner' })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(json.error || 'Failed to persist trade rejection. Please retry.');
        return false;
      }
      const rejectedEvent: TradeEventPayload = json.event || {
        tradeId,
        timestamp: Date.now(),
        status: 'REJECTED',
        asset: existing?.asset || 'ETH/USDC',
        action: existing?.action || 'BUY',
        amount: existing?.amount || 0.8,
        price: existing?.price || currentPrice,
        reason: 'Manually rejected by owner'
      };
      setEvents((prev) => [rejectedEvent, ...prev.filter((e) => e.tradeId !== tradeId)]);
      return true;
    } catch {
      setActionError('Unable to reach server to reject trade. Please retry.');
      return false;
    }
  };

  const toggleKillSwitch = async (
    nextActive = !killSwitchActive,
    marketPrices?: Record<string, number>
  ): Promise<KillSwitchToggleResult> => {
    setActionError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/kill-switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          active: nextActive,
          ...(marketPrices ? { marketPrices } : {})
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = json.error || 'Failed to persist kill switch state. Please retry.';
        setActionError(errMsg);
        return { ok: false, active: killSwitchActive, error: errMsg };
      }
      const resultingActive = typeof json.active === 'boolean' ? json.active : nextActive;
      setKillSwitchActive(resultingActive);
      if (resultingActive) {
        setAgentConfig((prev) => (prev ? { ...prev, active: false } : prev));
      }
      if (json.portfolio && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('atlas:paper-portfolio-updated', { detail: json.portfolio })
        );
      }
      if (json.event) {
        setEvents((prev) => [json.event, ...prev.filter((e) => e.tradeId !== json.event.tradeId)]);
      }
      return {
        ok: true,
        active: resultingActive,
        deactivatedCount: Number(json.deactivatedCount ?? 0),
        cancelledOrdersCount: Number(json.cancelledOrdersCount ?? 0),
        closedPositionsCount: Number(json.closedPositionsCount ?? 0),
        rejectedPendingCount: Number(json.rejectedPendingCount ?? 0)
      };
    } catch {
      const errMsg = 'Unable to reach server for kill switch. Please retry.';
      setActionError(errMsg);
      return { ok: false, active: killSwitchActive, error: errMsg };
    }
  };

  const triggerKillSwitch = async (): Promise<boolean> => {
    const res = await toggleKillSwitch(true);
    return res.ok;
  };

  const nudgePrice = async (delta: number): Promise<boolean> => {
    setActionError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/price/nudge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delta })
      });
      if (!res.ok) {
        setActionError('Failed to update price feed. Please retry.');
        return false;
      }
      return true;
    } catch {
      setActionError('Unable to reach server to nudge price.');
      return false;
    }
  };

  const simulateTrade = async (params: {
    amount: number;
    price: number;
    status?: string;
    reason?: string;
  }): Promise<boolean> => {
    setActionError(null);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/simulate-trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(json.error || 'Failed to save trade record. Please retry.');
        return false;
      }
      if (json.event) {
        setEvents((prev) => [json.event, ...prev.filter((e) => e.tradeId !== json.event.tradeId)]);
      }
      return true;
    } catch {
      setActionError('Unable to reach server to save trade record. Please retry.');
      return false;
    }
  };

  return {
    events,
    pendingTrades,
    currentPrice,
    priceSource,
    isConnected,
    agentConfig,
    killSwitchActive,
    actionError,
    clearActionError,
    refreshStatus: fetchInitialStatus,
    approveTrade,
    rejectTrade,
    triggerKillSwitch,
    toggleKillSwitch,
    nudgePrice,
    simulateTrade
  };
}
