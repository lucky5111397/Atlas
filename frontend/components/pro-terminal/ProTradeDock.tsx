'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Shield, ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react';
import type { AgentConfig } from '../../../shared/types/agentConfig';
import type { PlaceOrderParams } from '../../hooks/useOrderBook';
import { formatAssetPrice } from '../../lib/cryptoAssets';

type DockMode = 'manual' | 'strategy' | 'simulation' | 'guardrails';
type OrderMode = 'LIMIT' | 'MARKET';

interface ProTradeDockProps {
  selectedBpSymbol: string;
  assetUnit: string;
  lastPrice: number;
  bestAsk: number;
  bestBid: number;
  externalPriceInput: string;
  onPlaceOrder: (params: PlaceOrderParams) => Promise<{ success: boolean; error?: string }>;
  isSubmitting: boolean;
  agentConfig: AgentConfig | null;
  currentTotalSpend: number;
  maxTotalCap: number;
  capPercentage: number;
  vaultAddress: string;
  onOpenRulesModal: () => void;
  onOrderSuccess: () => void;
  onNudgePrice: (delta: number) => Promise<boolean>;
  onSimulateTrade: (params: { amount: number; price: number; status?: string; reason?: string }) => Promise<boolean>;
  onToast: (text: string, type: 'success' | 'warn' | 'error' | 'info') => void;
}

export const ProTradeDock: React.FC<ProTradeDockProps> = ({
  selectedBpSymbol,
  assetUnit,
  lastPrice,
  bestAsk,
  bestBid,
  externalPriceInput,
  onPlaceOrder,
  isSubmitting,
  agentConfig,
  currentTotalSpend,
  maxTotalCap,
  capPercentage,
  vaultAddress,
  onOpenRulesModal,
  onOrderSuccess,
  onNudgePrice,
  onSimulateTrade,
  onToast
}) => {
  const [dockMode, setDockMode] = useState<DockMode>('manual');
  const [orderType, setOrderType] = useState<OrderMode>('LIMIT');
  const [copiedVault, setCopiedVault] = useState(false);

  const [buyPrice, setBuyPrice] = useState('');
  const [buyQty, setBuyQty] = useState('0.40');
  const [buyTpSl, setBuyTpSl] = useState(true);

  const [sellPrice, setSellPrice] = useState('');
  const [sellQty, setSellQty] = useState('0.40');
  const [sellTpSl, setSellTpSl] = useState(true);

  const userEditedPriceRef = useRef<boolean>(false);

  useEffect(() => {
    userEditedPriceRef.current = false;
    if (lastPrice > 0) {
      const formatted = formatAssetPrice(lastPrice);
      setBuyPrice(formatted);
      setSellPrice(formatted);
    }
  }, [selectedBpSymbol]);

  useEffect(() => {
    if (!userEditedPriceRef.current && lastPrice > 0) {
      const formatted = formatAssetPrice(lastPrice);
      setBuyPrice(formatted);
      setSellPrice(formatted);
    }
  }, [lastPrice]);

  useEffect(() => {
    if (externalPriceInput) {
      userEditedPriceRef.current = true;
      setBuyPrice(externalPriceInput);
      setSellPrice(externalPriceInput);
      setOrderType('LIMIT');
    }
  }, [externalPriceInput]);

  const approvalThreshold = agentConfig?.approvalThreshold?.thresholdAmount ?? 0.5;
  const escrowRemaining = Math.max(0, maxTotalCap - currentTotalSpend);

  const effectiveBuyPrice =
    orderType === 'LIMIT' ? parseFloat(buyPrice) || lastPrice : bestAsk || lastPrice;
  const effectiveSellPrice =
    orderType === 'LIMIT' ? parseFloat(sellPrice) || lastPrice : bestBid || lastPrice;

  const buyVal = effectiveBuyPrice * (parseFloat(buyQty) || 0);
  const sellVal = effectiveSellPrice * (parseFloat(sellQty) || 0);

  const handleSideSubmit = async (side: 'BUY' | 'SELL') => {
    const qty = parseFloat(side === 'BUY' ? buyQty : sellQty);
    const price = side === 'BUY' ? effectiveBuyPrice : effectiveSellPrice;
    if (isNaN(qty) || qty <= 0) {
      onToast(`Enter a valid ${assetUnit} quantity`, 'error');
      return;
    }

    const res = await onPlaceOrder({
      side,
      type: orderType,
      price: orderType === 'LIMIT' ? price : undefined,
      quantity: qty
    });

    if (res.success) {
      onOrderSuccess();
      onToast(`${side} ${qty} ${assetUnit} submitted to matching engine`, 'success');
    } else {
      onToast(res.error || 'Failed to place order', 'error');
    }
  };

  return (
    <div className="flex-[42] min-h-[250px] lg:min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden">
      {/* Top Spot / Strategy / Simulation / Guardrails Tab Bar */}
      <div className="h-[38px] px-3 border-b border-[#F0F1F2] bg-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center h-full gap-5">
          {(
            [
              { id: 'manual', label: 'Spot' },
              { id: 'strategy', label: 'AI Strategy' },
              { id: 'simulation', label: 'Simulation' },
              { id: 'guardrails', label: 'Guardrails' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDockMode(tab.id)}
              className={`relative h-full flex items-center font-medium text-[12px] transition ${
                dockMode === tab.id
                  ? 'text-[#1E2329] font-semibold'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              {tab.label}
              {dockMode === tab.id && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#F0B90B] rounded-full" />
              )}
            </button>
          ))}
        </div>

        <div className="hidden md:flex items-center gap-2 text-[10.5px] font-mono text-[#707A8A]">
          <span className="px-1.5 py-0.5 rounded bg-[#E6F9F1] text-[#03A66D] font-medium">
            Cap-Checked: &lt; {approvalThreshold} ETH
          </span>
          <span>Fee: 0.05% / 0.08%</span>
        </div>
      </div>

      {dockMode === 'manual' ? (
        <>
          {/* Order Type Sub-tabs */}
          <div className="px-3.5 py-1.5 flex items-center justify-between text-[11.5px] shrink-0">
            <div className="flex items-center gap-4 font-medium">
              <button
                type="button"
                onClick={() => setOrderType('LIMIT')}
                className={`transition ${
                  orderType === 'LIMIT'
                    ? 'text-[#1E2329] font-semibold'
                    : 'text-[#707A8A] hover:text-[#1E2329]'
                }`}
              >
                Limit
              </button>
              <button
                type="button"
                onClick={() => setOrderType('MARKET')}
                className={`transition ${
                  orderType === 'MARKET'
                    ? 'text-[#1E2329] font-semibold'
                    : 'text-[#707A8A] hover:text-[#1E2329]'
                }`}
              >
                Market
              </button>
              <button
                type="button"
                onClick={() => onOpenRulesModal()}
                className="text-[#707A8A] hover:text-[#1E2329] transition"
              >
                Stop Limit ↗
              </button>
              <button
                type="button"
                onClick={() => setDockMode('guardrails')}
                className="text-[#707A8A] hover:text-[#1E2329] transition hidden sm:inline"
              >
                Escrow Guard
              </button>
            </div>

            <div className="text-[10.5px] font-mono text-[#707A8A] flex items-center gap-2 tabular-nums">
              <span>
                Avbl <strong className="text-[#1E2329] font-semibold">{escrowRemaining.toFixed(2)} ETH</strong>
              </span>
              <span className="text-[#EAECEF]">|</span>
              <span>
                Mark <strong className="text-[#1E2329] font-semibold">${formatAssetPrice(lastPrice, true)}</strong>
              </span>
            </div>
          </div>

          {/* Side-by-Side Buy / Sell Panels */}
          <div className="flex-1 min-h-0 px-3.5 pb-2.5 pt-0.5 grid grid-cols-1 sm:grid-cols-2 gap-4 overflow-y-auto items-center">
            {/* LEFT: Buy Form */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#0ECB81]">Buy {assetUnit}</span>
                <span className="font-mono text-[10.5px] text-[#707A8A] tabular-nums">
                  Best Ask: {formatAssetPrice(bestAsk > 0 ? bestAsk : lastPrice, true)}
                </span>
              </div>

              <div className="flex items-center bg-[#F5F5F5] border border-transparent focus-within:border-[#1E2329] focus-within:bg-white rounded-[6px] px-2.5 h-[32px] transition">
                <span className="text-[#707A8A] text-[11px] w-11 shrink-0">Price</span>
                <input
                  type="number"
                  step="any"
                  disabled={orderType === 'MARKET'}
                  value={orderType === 'MARKET' ? formatAssetPrice(lastPrice) : buyPrice}
                  onChange={(e) => {
                    userEditedPriceRef.current = true;
                    setBuyPrice(e.target.value);
                  }}
                  placeholder={formatAssetPrice(lastPrice)}
                  className="w-full bg-transparent text-right font-mono text-[12px] font-medium text-[#1E2329] focus:outline-none p-0 border-none tabular-nums"
                />
                <span className="text-[10.5px] font-mono text-[#707A8A] ml-1.5">USDC</span>
                <button
                  type="button"
                  onClick={() => {
                    userEditedPriceRef.current = true;
                    setBuyPrice(formatAssetPrice(lastPrice));
                  }}
                  className="ml-1.5 text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#EAECEF] text-[#1E2329] hover:bg-[#EAECEF]"
                >
                  BBO
                </button>
              </div>

              <div className="flex items-center bg-[#F5F5F5] border border-transparent focus-within:border-[#1E2329] focus-within:bg-white rounded-[6px] px-2.5 h-[32px] transition">
                <span className="text-[#707A8A] text-[11px] w-11 shrink-0">Amount</span>
                <input
                  type="number"
                  step="any"
                  value={buyQty}
                  onChange={(e) => setBuyQty(e.target.value)}
                  className="w-full bg-transparent text-right font-mono text-[12px] font-medium text-[#1E2329] focus:outline-none p-0 border-none tabular-nums"
                />
                <span className="text-[10.5px] font-mono text-[#707A8A] ml-1.5">{assetUnit}</span>
              </div>

              <div className="grid grid-cols-4 gap-1.5 font-mono text-[10px]">
                {['0.10', '0.40', '0.50', '1.0'].map((val) => {
                  const exceeds = parseFloat(val) > approvalThreshold;
                  const active = buyQty === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setBuyQty(val)}
                      className={`py-1 rounded-[4px] border transition truncate px-1 ${
                        active
                          ? 'bg-[#1E2329] text-white border-[#1E2329] font-semibold'
                          : 'bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#474D57] border-transparent'
                      }`}
                    >
                      {val} {exceeds ? '🔒' : assetUnit}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label className="flex items-center gap-1.5 text-[10.5px] text-[#707A8A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={buyTpSl}
                    onChange={(e) => setBuyTpSl(e.target.checked)}
                    className="rounded border-[#EAECEF] text-[#1E2329] focus:ring-0 w-3 h-3"
                  />
                  <span>TP/SL Guardrails</span>
                </label>
                <span className="text-[10.5px] font-mono text-[#707A8A] tabular-nums">
                  Total <strong className="text-[#1E2329] font-semibold">${buyVal.toFixed(2)}</strong>
                </span>
              </div>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSideSubmit('BUY')}
                className="w-full h-[34px] bg-[#0ECB81] hover:bg-[#0BB574] text-white font-semibold text-[12.5px] rounded-[6px] transition-colors disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting...' : `Buy ${assetUnit}`}
              </button>
            </div>

            {/* RIGHT: Sell Form */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#F6465D]">Sell {assetUnit}</span>
                <span className="font-mono text-[10.5px] text-[#707A8A] tabular-nums">
                  Best Bid: {formatAssetPrice(bestBid > 0 ? bestBid : lastPrice, true)}
                </span>
              </div>

              <div className="flex items-center bg-[#F5F5F5] border border-transparent focus-within:border-[#1E2329] focus-within:bg-white rounded-[6px] px-2.5 h-[32px] transition">
                <span className="text-[#707A8A] text-[11px] w-11 shrink-0">Price</span>
                <input
                  type="number"
                  step="any"
                  disabled={orderType === 'MARKET'}
                  value={orderType === 'MARKET' ? formatAssetPrice(lastPrice) : sellPrice}
                  onChange={(e) => {
                    userEditedPriceRef.current = true;
                    setSellPrice(e.target.value);
                  }}
                  placeholder={formatAssetPrice(lastPrice)}
                  className="w-full bg-transparent text-right font-mono text-[12px] font-medium text-[#1E2329] focus:outline-none p-0 border-none tabular-nums"
                />
                <span className="text-[10.5px] font-mono text-[#707A8A] ml-1.5">USDC</span>
                <button
                  type="button"
                  onClick={() => {
                    userEditedPriceRef.current = true;
                    setSellPrice(formatAssetPrice(lastPrice));
                  }}
                  className="ml-1.5 text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#EAECEF] text-[#1E2329] hover:bg-[#EAECEF]"
                >
                  BBO
                </button>
              </div>

              <div className="flex items-center bg-[#F5F5F5] border border-transparent focus-within:border-[#1E2329] focus-within:bg-white rounded-[6px] px-2.5 h-[32px] transition">
                <span className="text-[#707A8A] text-[11px] w-11 shrink-0">Amount</span>
                <input
                  type="number"
                  step="any"
                  value={sellQty}
                  onChange={(e) => setSellQty(e.target.value)}
                  className="w-full bg-transparent text-right font-mono text-[12px] font-medium text-[#1E2329] focus:outline-none p-0 border-none tabular-nums"
                />
                <span className="text-[10.5px] font-mono text-[#707A8A] ml-1.5">{assetUnit}</span>
              </div>

              <div className="grid grid-cols-4 gap-1.5 font-mono text-[10px]">
                {['0.10', '0.40', '0.50', '1.0'].map((val) => {
                  const exceeds = parseFloat(val) > approvalThreshold;
                  const active = sellQty === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSellQty(val)}
                      className={`py-1 rounded-[4px] border transition truncate px-1 ${
                        active
                          ? 'bg-[#1E2329] text-white border-[#1E2329] font-semibold'
                          : 'bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#474D57] border-transparent'
                      }`}
                    >
                      {val} {exceeds ? '🔒' : assetUnit}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label className="flex items-center gap-1.5 text-[10.5px] text-[#707A8A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sellTpSl}
                    onChange={(e) => setSellTpSl(e.target.checked)}
                    className="rounded border-[#EAECEF] text-[#1E2329] focus:ring-0 w-3 h-3"
                  />
                  <span>TP/SL Guardrails</span>
                </label>
                <span className="text-[10.5px] font-mono text-[#707A8A] tabular-nums">
                  Total <strong className="text-[#1E2329] font-semibold">${sellVal.toFixed(2)}</strong>
                </span>
              </div>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSideSubmit('SELL')}
                className="w-full h-[34px] bg-[#F6465D] hover:bg-[#E03B52] text-white font-semibold text-[12.5px] rounded-[6px] transition-colors disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting...' : `Sell ${assetUnit}`}
              </button>
            </div>
          </div>
        </>
      ) : dockMode === 'strategy' ? (
        <div className="flex-1 min-h-0 p-4 flex flex-col justify-between font-mono text-xs overflow-y-auto">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[10px] uppercase text-[#707A8A]">ACTIVE NO-CODE POLICY</div>
              <div className="font-sans text-base font-bold text-[#1E2329]">
                {agentConfig?.name || 'ETH Momentum Guard'}
              </div>
              <p className="text-[11px] text-[#707A8A]">
                Trigger {agentConfig?.assetPair || 'ETH/USDC'}{' '}
                {agentConfig?.trigger?.type === 'PRICE_BELOW' ? '<=' : '>='} $
                {agentConfig?.trigger?.targetPrice ?? 3030} USDC • Single Max Cap{' '}
                {agentConfig?.spendingCap?.maxPerTradeSpend ?? 1.5} ETH
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenRulesModal}
              className="px-4 py-2 rounded-[6px] bg-[#1E2329] text-white font-sans font-semibold text-xs shrink-0"
            >
              Open Rule Builder ↗
            </button>
          </div>
        </div>
      ) : dockMode === 'simulation' ? (
        <div className="flex-1 min-h-0 p-4 flex flex-col justify-center gap-3 font-mono overflow-y-auto">
          <div className="text-[11px] text-[#707A8A] flex items-center justify-between">
            <span>Test guardrail triggers &amp; order sizing directly against MongoDB / EVM rules:</span>
            <span className="text-[#0ECB81] font-semibold">Ref: ${formatAssetPrice(lastPrice, true)}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <button
              type="button"
              onClick={async () => {
                const ok = await onNudgePrice(-25);
                onToast(ok ? 'Price nudged -$25.00' : 'Failed to nudge price', ok ? 'info' : 'error');
              }}
              className="py-2 px-3 rounded-[6px] bg-[#FAFAFA] hover:bg-[#F5F5F5] border border-[#EAECEF] text-[#0ECB81] text-[11px] font-semibold flex items-center justify-center gap-1"
            >
              <TrendingDown className="w-3.5 h-3.5" /> Drop -$25
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await onNudgePrice(+25);
                onToast(ok ? 'Price nudged +$25.00' : 'Failed to nudge price', ok ? 'info' : 'error');
              }}
              className="py-2 px-3 rounded-[6px] bg-[#FAFAFA] hover:bg-[#F5F5F5] border border-[#EAECEF] text-[#F6465D] text-[11px] font-semibold flex items-center justify-center gap-1"
            >
              <TrendingUp className="w-3.5 h-3.5" /> Raise +$25
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await onSimulateTrade({ amount: 0.4, price: lastPrice, status: 'EXECUTED' });
                onToast(ok ? '0.4 ETH Safe order executed' : 'Failed to simulate', ok ? 'success' : 'error');
              }}
              className="py-2 px-3 rounded-[6px] bg-[#E6F9F1] hover:bg-[#D1F4E5] border border-[#0ECB81]/30 text-[#03A66D] text-[11px] font-semibold flex items-center justify-center gap-1"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> 0.4 ETH Safe
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await onSimulateTrade({ amount: 0.8, price: lastPrice, status: 'PENDING_APPROVAL' });
                onToast(ok ? '0.8 ETH queued for human approval' : 'Failed to simulate', ok ? 'warn' : 'error');
              }}
              className="py-2 px-3 rounded-[6px] bg-[#FFF7ED] hover:bg-orange-100 border border-orange-200 text-[#C2410C] text-[11px] font-semibold flex items-center justify-center gap-1"
            >
              <AlertTriangle className="w-3.5 h-3.5" /> 0.8 ETH Gated
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await onSimulateTrade({
                  amount: 3.5,
                  price: lastPrice,
                  status: 'REJECTED',
                  reason: 'Hard Cap Exceeded (MaxOrderSizeCap)'
                });
                onToast(ok ? '3.5 ETH Blocked by EVM ceiling' : 'Failed to simulate', 'error');
              }}
              className="py-2 px-3 rounded-[6px] bg-[#FDECEF] hover:bg-rose-100 border border-[#F6465D]/30 text-[#F6465D] text-[11px] font-semibold flex items-center justify-center gap-1"
            >
              <ShieldAlert className="w-3.5 h-3.5" /> 3.5 ETH Block
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono text-xs overflow-y-auto">
          <div className="p-3 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] space-y-1.5">
            <div className="flex justify-between text-[#707A8A] text-[10px]">
              <span>TOTAL ESCROW CAP</span>
              <span className="text-[#0ECB81] font-bold">{capPercentage}%</span>
            </div>
            <div className="font-bold text-sm text-[#1E2329]">
              {currentTotalSpend.toFixed(2)} / {maxTotalCap.toFixed(1)} ETH
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#EAECEF] overflow-hidden">
              <div className="h-full bg-[#0ECB81]" style={{ width: `${capPercentage}%` }} />
            </div>
          </div>

          <div className="p-3 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] space-y-1.5">
            <div className="flex justify-between text-[#707A8A] text-[10px]">
              <span>APPROVAL GATE</span>
              <Shield className="w-3.5 h-3.5 text-[#0ECB81]" />
            </div>
            <div className="font-bold text-sm text-[#1E2329]">&gt; {approvalThreshold} ETH</div>
            <div className="text-[10px] text-[#707A8A]">Requires cryptographic signature</div>
          </div>

          <div className="p-3 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF] space-y-1.5">
            <div className="flex justify-between text-[#707A8A] text-[10px]">
              <span>ESCROW VAULT</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(vaultAddress);
                  setCopiedVault(true);
                  setTimeout(() => setCopiedVault(false), 1500);
                }}
              >
                {copiedVault ? <Check className="w-3.5 h-3.5 text-[#0ECB81]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="font-semibold truncate text-[#1E2329]">
              {vaultAddress.slice(0, 10)}...{vaultAddress.slice(-6)}
            </div>
            <div className="text-[10px] text-[#0ECB81]">Hard Caps Active</div>
          </div>
        </div>
      )}
    </div>
  );
};
