'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { AgentConfig, TradeEventPayload } from '../../../shared/types/agentConfig';
import { CRYPTO_ASSETS, formatAssetPrice, type CryptoAsset } from '../../lib/cryptoAssets';
import type { WatchlistPairQuote } from '../../hooks/useProTerminalFeeds';

type AuditTab = 'ledger' | 'pending' | 'guardrails';
type LedgerFilter = 'ALL' | 'EXECUTED' | 'PENDING' | 'BLOCKED';

interface ProAuditAndStatusProps {
  events: TradeEventPayload[];
  pendingTrades: TradeEventPayload[];
  agentConfig: AgentConfig | null;
  vaultAddress: string;
  currentTotalSpend: number;
  maxTotalCap: number;
  capPercentage: number;
  onApproveTrade: (tradeId: string) => Promise<boolean>;
  onRejectTrade: (tradeId: string) => Promise<boolean>;
  onToast: (text: string, type: 'success' | 'warn' | 'error' | 'info') => void;
  isWsConnected: boolean;
  feedSource: 'backpack' | 'binance';
  watchlistQuotes: Record<string, WatchlistPairQuote>;
  onSelectAsset: (asset: CryptoAsset) => void;
}

const FOOTER_PAIRS = ['ETH_USDC', 'BTC_USDC', 'SOL_USDC', 'RENDER_USDC', 'AVAX_USDC'] as const;

export const ProAuditAndStatus: React.FC<ProAuditAndStatusProps> = ({
  events,
  pendingTrades,
  agentConfig,
  vaultAddress,
  currentTotalSpend,
  maxTotalCap,
  capPercentage,
  onApproveTrade,
  onRejectTrade,
  onToast,
  isWsConnected,
  feedSource,
  watchlistQuotes,
  onSelectAsset
}) => {
  const [auditTab, setAuditTab] = useState<AuditTab>('ledger');
  const [filter, setFilter] = useState<LedgerFilter>('ALL');
  const [collapsed, setCollapsed] = useState(true);

  const visibleEvents = useMemo(() => {
    const base = auditTab === 'pending' ? pendingTrades : events;
    return base.filter((e) => {
      if (filter === 'EXECUTED') return e.status === 'EXECUTED' || e.status === 'APPROVED';
      if (filter === 'PENDING') return e.status === 'PENDING_APPROVAL';
      if (filter === 'BLOCKED') return e.status === 'REJECTED' || e.status === 'KILLED';
      return true;
    });
  }, [events, pendingTrades, auditTab, filter]);

  return (
    <>
      {/* Collapsible Execution Audit Strip */}
      <section className="mx-1.5 mb-1 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden shrink-0">
        <div className="px-3 py-1 border-b border-[#F0F1F2] bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => {
                setAuditTab('ledger');
                setCollapsed(false);
              }}
              className={`px-2.5 py-0.5 rounded-[4px] font-medium text-[11px] transition ${
                auditTab === 'ledger' && !collapsed
                  ? 'bg-[#1E2329] text-white'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              Execution Ledger ({events.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setAuditTab('pending');
                setCollapsed(false);
              }}
              className={`px-2.5 py-0.5 rounded-[4px] font-medium text-[11px] flex items-center space-x-1 transition ${
                auditTab === 'pending' && !collapsed
                  ? 'bg-[#1E2329] text-white'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              <span>Pending Approvals</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-white text-[9px] font-mono font-bold ${
                  pendingTrades.length > 0 ? 'bg-[#F6465D] animate-pulse' : 'bg-[#929AA5]'
                }`}
              >
                {pendingTrades.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAuditTab('guardrails');
                setCollapsed(false);
              }}
              className={`px-2.5 py-0.5 rounded-[4px] font-medium text-[11px] transition ${
                auditTab === 'guardrails' && !collapsed
                  ? 'bg-[#1E2329] text-white'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              Vault Guardrails &amp; Hard Caps
            </button>
          </div>

          <div className="flex items-center space-x-2">
            {auditTab !== 'guardrails' && !collapsed && (
              <div className="flex items-center space-x-1 text-[10px]">
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: 'EXECUTED', label: 'Executed' },
                    { id: 'PENDING', label: 'Pending' },
                    { id: 'BLOCKED', label: 'Blocked' }
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`px-2 py-0.5 rounded transition ${
                      filter === f.id
                        ? 'bg-[#F5F5F5] text-[#1E2329] font-medium'
                        : 'hover:bg-[#FAFAFA] text-[#707A8A]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand audit panel' : 'Collapse audit panel'}
              className="p-0.5 rounded hover:bg-[#F5F5F5] text-[#707A8A]"
            >
              {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {!collapsed && (
          auditTab === 'guardrails' ? (
            <div className="p-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[11px]">
              <div className="bg-[#FAFAFA] p-2 rounded-[6px] border border-[#EAECEF]">
                <div className="text-[10px] text-[#707A8A]">STRATEGY</div>
                <div className="font-bold text-[#1E2329] mt-0.5 truncate">
                  {agentConfig?.name || 'ETH Momentum Guard'}
                </div>
              </div>
              <div className="bg-[#FAFAFA] p-2 rounded-[6px] border border-[#EAECEF]">
                <div className="text-[10px] text-[#707A8A]">ESCROW UTILIZATION</div>
                <div className="font-bold text-[#0ECB81] mt-0.5">
                  {currentTotalSpend.toFixed(2)} / {maxTotalCap.toFixed(1)} ETH ({capPercentage}%)
                </div>
              </div>
              <div className="bg-[#FAFAFA] p-2 rounded-[6px] border border-[#EAECEF]">
                <div className="text-[10px] text-[#707A8A]">SINGLE CAP / GATE</div>
                <div className="font-bold text-[#C2410C] mt-0.5">
                  Max {agentConfig?.spendingCap?.maxPerTradeSpend ?? 1.5} ETH • Gate &gt;{' '}
                  {agentConfig?.approvalThreshold?.thresholdAmount ?? 0.5} ETH
                </div>
              </div>
              <div className="bg-[#FAFAFA] p-2 rounded-[6px] border border-[#EAECEF]">
                <div className="text-[10px] text-[#707A8A]">VAULT CONTRACT</div>
                <div className="font-semibold text-[#1E2329] mt-0.5 truncate" title={vaultAddress}>
                  {vaultAddress.slice(0, 8)}...{vaultAddress.slice(-6)}
                </div>
              </div>
            </div>
          ) : visibleEvents.length === 0 ? (
            <div className="py-3 text-center font-mono text-[11px] text-[#707A8A]">
              No execution records logged yet. Place an order or run a simulation above.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[88px]">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-[#FAFAFA] text-[#707A8A] text-[10px] uppercase border-b border-[#F0F1F2] sticky top-0">
                  <tr>
                    <th className="py-1 px-3">Timestamp</th>
                    <th className="py-1 px-2">Trade ID</th>
                    <th className="py-1 px-2">Side</th>
                    <th className="py-1 px-2">Amount</th>
                    <th className="py-1 px-2">Price</th>
                    <th className="py-1 px-2">Status</th>
                    <th className="py-1 px-3 text-right">On-Chain Audit / Tx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F2] text-[#1E2329]">
                  {visibleEvents.map((e, i) => {
                    const isPending = e.status === 'PENDING_APPROVAL';
                    const isRejected = e.status === 'REJECTED' || e.status === 'KILLED';
                    const unitLabel = e.asset?.split('/')[0] || 'ETH';
                    return (
                      <tr
                        key={`${e.tradeId}-${i}`}
                        className={isPending ? 'bg-[#FFFDF7] hover:bg-amber-50/50' : 'hover:bg-[#FAFAFA]'}
                      >
                        <td className="py-1 px-3 text-[#707A8A]">
                          {new Date(e.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            hour12: false
                          })}
                        </td>
                        <td className="py-1 px-2 font-semibold text-[#1E2329]">#{e.tradeId}</td>
                        <td
                          className={`py-1 px-2 font-bold ${
                            e.action === 'SELL' ? 'text-[#F6465D]' : 'text-[#0ECB81]'
                          }`}
                        >
                          {e.action}
                        </td>
                        <td className="py-1 px-2">{e.amount} {unitLabel}</td>
                        <td className="py-1 px-2">${formatAssetPrice(e.price, true)}</td>
                        <td className="py-1 px-2">
                          {isPending ? (
                            <span className="px-1.5 py-0.5 rounded bg-[#FFF7ED] text-[#C2410C] font-semibold text-[10px] border border-[#FDBA74]">
                              PENDING_APPROVAL
                            </span>
                          ) : isRejected ? (
                            <span className="px-1.5 py-0.5 rounded bg-[#FDECEF] text-[#F6465D] font-semibold text-[10px]">
                              {e.status}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-[#E6F9F1] text-[#03A66D] font-semibold text-[10px]">
                              {e.status}
                            </span>
                          )}
                        </td>
                        <td className="py-1 px-3 text-right">
                          {isPending ? (
                            <div className="inline-flex items-center space-x-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await onApproveTrade(e.tradeId);
                                  onToast(
                                    ok ? `Approved #${e.tradeId}` : 'Failed to approve',
                                    ok ? 'success' : 'error'
                                  );
                                }}
                                className="px-2 py-0.5 rounded bg-[#0ECB81] hover:bg-[#0BB574] text-white text-[10px] font-bold font-sans"
                              >
                                Approve &amp; Execute
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await onRejectTrade(e.tradeId);
                                  onToast(
                                    ok ? `Rejected #${e.tradeId}` : 'Failed to reject',
                                    ok ? 'warn' : 'error'
                                  );
                                }}
                                className="px-2 py-0.5 rounded bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#474D57] text-[10px] font-sans"
                              >
                                Reject
                              </button>
                            </div>
                          ) : e.reason ? (
                            <span className="text-[#707A8A] text-[10px]">{e.reason}</span>
                          ) : e.txHash ? (
                            <span className="text-[#707A8A] text-[10px]">
                              {e.txHash.slice(0, 8)}...{e.txHash.slice(-4)}
                            </span>
                          ) : (
                            <span className="text-[#0ECB81] text-[10px]">Vault Verified</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      {/* Bottom Live Connection & Ticker Footer */}
      <footer className="h-[26px] bg-white border-t border-[#EAECEF] px-3 flex items-center justify-between text-[10.5px] font-mono text-[#707A8A] shrink-0 select-none">
        <div className="flex items-center space-x-3 overflow-x-auto scrollbar-none">
          <div className="flex items-center space-x-1.5 shrink-0">
            <span className="flex items-end gap-[1.5px] h-2.5">
              <span className={`w-[2px] h-1 rounded-xs ${isWsConnected ? 'bg-[#0ECB81]' : 'bg-amber-400'}`} />
              <span className={`w-[2px] h-1.5 rounded-xs ${isWsConnected ? 'bg-[#0ECB81]' : 'bg-amber-400'}`} />
              <span className={`w-[2px] h-2.5 rounded-xs ${isWsConnected ? 'bg-[#0ECB81]' : 'bg-amber-400 animate-pulse'}`} />
            </span>
            <span className={isWsConnected ? 'text-[#0ECB81] font-medium' : 'text-amber-600 font-medium'}>
              {isWsConnected ? 'Stable connection' : 'Syncing feed...'}
            </span>
            <span className="text-[#929AA5] hidden sm:inline">
              ({feedSource === 'backpack' ? 'Backpack WS' : 'Binance Spot WS'})
            </span>
          </div>

          <span className="text-[#EAECEF]">|</span>

          <div className="flex items-center space-x-4 shrink-0 tabular-nums">
            {FOOTER_PAIRS.map((sym) => {
              const q = watchlistQuotes[sym];
              const asset = CRYPTO_ASSETS.find((a) => a.bpSymbol === sym);
              const price = q?.lastPrice ?? asset?.defaultPrice ?? 0;
              const chg = q?.priceChangePercent ?? 0;
              const isPos = chg >= 0;
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    if (asset) onSelectAsset(asset);
                  }}
                  className="hover:text-[#1E2329] transition shrink-0 flex items-center gap-1"
                >
                  <span className="text-[#1E2329] font-medium">{sym.replace('_', '/')}</span>
                  <span className={isPos ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                    {isPos ? '+' : ''}
                    {chg.toFixed(2)}%
                  </span>
                  <span className="text-[#707A8A]">{formatAssetPrice(price, true)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="hidden lg:flex items-center space-x-2.5 shrink-0 text-[10px]">
          <span className="text-[#707A8A]">Anvil / EVM Escrow</span>
          <span className="text-[#EAECEF]">•</span>
          <span className="text-[#0ECB81] font-medium">Hard Caps Active</span>
          <span className="text-[#EAECEF]">•</span>
          <span className="font-semibold text-[#1E2329]">Atlas Protocol</span>
        </div>
      </footer>
    </>
  );
};
