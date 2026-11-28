'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Sparkles, Zap } from 'lucide-react';
import type { AgentConfig, TriggerType } from '../../../shared/types/agentConfig';
import type { WatchlistPairQuote } from '../../hooks/useProTerminalFeeds';
import type { AiPaperTradeResult, PaperPortfolioState } from '../../hooks/usePaperPortfolio';
import { BACKEND_HTTP_URL } from '../../lib/contractAddress';
import { authFetch } from '../../lib/authFetch';
import {
  CRYPTO_ASSETS,
  findCryptoAsset,
  formatAssetPrice,
  type CryptoAsset
} from '../../lib/cryptoAssets';
import { parseNaturalLanguageStrategy } from '../../lib/strategyParser';

type DockMode = 'manual' | 'strategy';
type OrderMode = 'LIMIT' | 'MARKET';

interface ProTradeDockProps {
  selectedBpSymbol: string;
  assetUnit: string;
  lastPrice: number;
  bestAsk: number;
  bestBid: number;
  externalPriceInput: string;
  watchlistQuotes: Record<string, WatchlistPairQuote>;
  paperPortfolio: PaperPortfolioState;
  isPaperBusy: boolean;
  onExecutePaperTrade: (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    orderType?: 'MARKET' | 'LIMIT';
    quantity: number;
    price: number;
    source?: 'AI_AGENT' | 'MANUAL' | 'RULE_TRIGGER';
    aiModel?: string;
    reasoning?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  onRunAiPaperAgent: (params: {
    prompt: string;
    activeSymbol: string;
    marketPrices: Record<string, number>;
    forceExecute?: boolean;
    previewOnly?: boolean;
  }) => Promise<AiPaperTradeResult>;
  agentConfig: AgentConfig | null;
  onSelectAsset: (asset: CryptoAsset) => void;
  onOpenRulesModal: () => void;
  onOrderSuccess: () => void;
  onStrategySaved: () => void;
  onToast: (text: string, type: 'success' | 'warn' | 'error' | 'info') => void;
}

export const ProTradeDock: React.FC<ProTradeDockProps> = ({
  selectedBpSymbol,
  assetUnit,
  lastPrice,
  bestAsk,
  bestBid,
  externalPriceInput,
  watchlistQuotes,
  paperPortfolio,
  isPaperBusy,
  onExecutePaperTrade,
  onRunAiPaperAgent,
  agentConfig,
  onSelectAsset,
  onOpenRulesModal,
  onOrderSuccess,
  onStrategySaved,
  onToast
}) => {
  const [dockMode, setDockMode] = useState<DockMode>('manual');
  const [orderType, setOrderType] = useState<OrderMode>('LIMIT');

  // Spot paper order state
  const [buyPrice, setBuyPrice] = useState('');
  const [buyQty, setBuyQty] = useState('0.40');
  const [buyTpSl, setBuyTpSl] = useState(true);

  const [sellPrice, setSellPrice] = useState('');
  const [sellQty, setSellQty] = useState('0.40');
  const [sellTpSl, setSellTpSl] = useState(true);

  const userEditedPriceRef = useRef<boolean>(false);

  // AI Strategy & Gemma Agent state
  const [agentPrompt, setAgentPrompt] = useState('');
  const [isPromptDirty, setIsPromptDirty] = useState(false);
  const [isSavingStrategy, setIsSavingStrategy] = useState(false);
  const [agentStatusNote, setAgentStatusNote] = useState<string | null>(null);
  const [agentModelBadge, setAgentModelBadge] = useState<string>('Gemma-4-31B-IT');
  const strategyEditedRef = useRef(false);

  const activeTerminalAsset = useMemo(
    () => findCryptoAsset(selectedBpSymbol),
    [selectedBpSymbol]
  );

  const [strategyDraft, setStrategyDraft] = useState<AgentConfig>(() => ({
    id: agentConfig?.id || `strategy-${Date.now()}`,
    name: agentConfig?.name || `${assetUnit} AI Paper Rule`,
    assetPair: agentConfig?.assetPair || `${assetUnit}/USDC`,
    trigger: agentConfig?.trigger || {
      asset: `${assetUnit}/USDC`,
      type: 'PRICE_BELOW',
      targetPrice: Number((lastPrice * 0.98).toFixed(2))
    },
    spendingCap: agentConfig?.spendingCap || {
      maxTotalSpend: 5.0,
      maxPerTradeSpend: 1.5,
      currentTotalSpend: 0
    },
    approvalThreshold: agentConfig?.approvalThreshold || {
      thresholdAmount: 0.5
    },
    action: agentConfig?.action || 'BUY',
    tradeAmount: agentConfig?.tradeAmount || 1,
    active: agentConfig?.active ?? true,
    vaultAddress: agentConfig?.vaultAddress ?? ''
  }));

  useEffect(() => {
    if (!agentConfig || strategyEditedRef.current) return;
    setStrategyDraft(agentConfig);
  }, [agentConfig]);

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

  const effectiveBuyPrice =
    orderType === 'LIMIT' ? parseFloat(buyPrice) || lastPrice : bestAsk || lastPrice;
  const effectiveSellPrice =
    orderType === 'LIMIT' ? parseFloat(sellPrice) || lastPrice : bestBid || lastPrice;

  const buyVal = effectiveBuyPrice * (parseFloat(buyQty) || 0);
  const sellVal = effectiveSellPrice * (parseFloat(sellQty) || 0);

  const livePriceMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const a of CRYPTO_ASSETS) {
      const quote = watchlistQuotes[a.bpSymbol];
      const p =
        a.bpSymbol === selectedBpSymbol && lastPrice > 0
          ? lastPrice
          : quote?.lastPrice || a.defaultPrice;
      map[a.bpSymbol] = p;
      map[`${a.unit}/USDC`] = p;
      map[a.unit] = p;
    }
    return map;
  }, [watchlistQuotes, selectedBpSymbol, lastPrice]);

  const strategyAsset = useMemo(
    () => findCryptoAsset(strategyDraft.assetPair || selectedBpSymbol),
    [strategyDraft.assetPair, selectedBpSymbol]
  );
  const strategyLivePrice =
    livePriceMap[strategyAsset.bpSymbol] || strategyAsset.defaultPrice;

  const handleSideSubmit = async (side: 'BUY' | 'SELL') => {
    const qty = parseFloat(side === 'BUY' ? buyQty : sellQty);
    const price = side === 'BUY' ? effectiveBuyPrice : effectiveSellPrice;
    if (isNaN(qty) || qty <= 0) {
      onToast(`Enter a valid ${assetUnit} quantity`, 'error');
      return;
    }
    if (!price || price <= 0) {
      onToast('Waiting for live market price...', 'warn');
      return;
    }

    const res = await onExecutePaperTrade({
      symbol: `${assetUnit}/USDC`,
      side,
      orderType,
      quantity: qty,
      price,
      source: 'MANUAL',
      reasoning: `Manual Spot ${orderType} ${side} ${qty} ${assetUnit}`
    });

    if (res.success) {
      onOrderSuccess();
      onToast(
        `Paper ${side}: ${qty} ${assetUnit} @ $${formatAssetPrice(price, true)} ($${(
          qty * price
        ).toFixed(2)})`,
        'success'
      );
    } else {
      onToast(res.error || 'Failed to place paper order', 'error');
    }
  };

  const handlePromptChange = (nextPrompt: string) => {
    setAgentPrompt(nextPrompt);
    const trimmed = nextPrompt.trim();
    if (!trimmed) {
      setIsPromptDirty(false);
      setAgentStatusNote(null);
      return;
    }

    setIsPromptDirty(true);
    strategyEditedRef.current = true;
    const parsed = parseNaturalLanguageStrategy(
      trimmed,
      strategyAsset || activeTerminalAsset,
      livePriceMap,
      strategyDraft
    );
    setStrategyDraft(parsed.config);
    setAgentStatusNote(`Preview: ${parsed.summary}`);
  };

  const applyAiIntentToDock = (intent: NonNullable<AiPaperTradeResult['intent']>, active: boolean) => {
    const matchedAsset = findCryptoAsset(intent.symbol);
    setAgentModelBadge(intent.modelUsed || 'Gemma-4-31B-IT');
    setAgentStatusNote(intent.reasoning);
    strategyEditedRef.current = true;

    setStrategyDraft((prev) => ({
      ...prev,
      name: `${matchedAsset.unit} AI ${intent.action} @ $${intent.targetPrice}`,
      assetPair: intent.symbol,
      action: intent.action,
      tradeAmount: intent.quantity,
      trigger: {
        asset: intent.symbol,
        type: intent.triggerType,
        targetPrice: intent.targetPrice
      },
      active
    }));

    if (matchedAsset.bpSymbol !== selectedBpSymbol) {
      onSelectAsset(matchedAsset);
    }

    return matchedAsset;
  };

  const handleExecuteAiAgent = async (customText?: string, forceExecute?: boolean) => {
    const promptText = (customText ?? agentPrompt).trim();
    if (!promptText) {
      onToast('Specify an instruction like "Buy 10 SOL" or "Buy SOL at $71"', 'warn');
      return;
    }

    const isConditionalRule = /\b(if|when|drops?|rises?|breaks?|below|above|limit|trigger|arm|alert)\b/i.test(
      promptText
    );
    const resolvedForceExecute = forceExecute ?? !isConditionalRule;

    const result = await onRunAiPaperAgent({
      prompt: promptText,
      activeSymbol: `${activeTerminalAsset.unit}/USDC`,
      marketPrices: livePriceMap,
      forceExecute: resolvedForceExecute
    });

    if (result.status === 'error' || !result.intent) {
      onToast(result.error || 'AI trade execution failed', 'error');
      return;
    }

    const { intent } = result;
    const matchedAsset = applyAiIntentToDock(intent, result.status === 'rule_armed');
    setIsPromptDirty(false);

    if (result.status === 'executed' && result.trade) {
      onOrderSuccess();
      onToast(
        `AI Executed: ${result.trade.side} ${result.trade.quantity} ${result.trade.unit} @ $${formatAssetPrice(
          result.trade.price,
          true
        )} ($${result.trade.notionalUsd.toFixed(2)})`,
        'success'
      );
    } else {
      onStrategySaved();
      onToast(
        `AI Rule Armed: ${intent.action} ${intent.quantity} ${matchedAsset.unit} when ${
          intent.triggerType === 'PRICE_BELOW' ? '<=' : '>='
        } $${intent.targetPrice}`,
        'info'
      );
    }
  };

  const handleParseAiOnly = async () => {
    const promptText = agentPrompt.trim();
    if (!promptText) {
      onToast('Enter an instruction for the AI agent first', 'warn');
      return;
    }

    const result = await onRunAiPaperAgent({
      prompt: promptText,
      activeSymbol: `${activeTerminalAsset.unit}/USDC`,
      marketPrices: livePriceMap,
      previewOnly: true
    });

    if (result.status === 'error' || !result.intent) {
      const parsed = parseNaturalLanguageStrategy(
        promptText,
        strategyAsset || activeTerminalAsset,
        livePriceMap,
        strategyDraft
      );
      setStrategyDraft(parsed.config);
      setAgentStatusNote(`Parsed locally: ${parsed.summary}`);
      setIsPromptDirty(false);
      if (parsed.explicitTokenFound && parsed.asset.bpSymbol !== selectedBpSymbol) {
        onSelectAsset(parsed.asset);
      }
      onToast(result.error ? `${result.error} (parsed locally)` : `Drafted: ${parsed.summary}`, 'info');
      return;
    }

    const matchedAsset = applyAiIntentToDock(result.intent, false);
    setIsPromptDirty(false);
    onToast(
      `Parsed (${result.intent.modelUsed}): ${result.intent.action} ${result.intent.quantity} ${matchedAsset.unit} @ $${formatAssetPrice(
        result.intent.targetPrice,
        true
      )}`,
      'info'
    );
  };

  const handleExecuteFormNow = async () => {
    // If the user typed or modified a natural language command, parse it via AI and execute that exact order.
    if (isPromptDirty && agentPrompt.trim()) {
      await handleExecuteAiAgent(agentPrompt, true);
      return;
    }

    const qty = Number(strategyDraft.tradeAmount);
    if (!qty || qty <= 0) {
      onToast(`Enter a valid ${strategyAsset.unit} order size`, 'error');
      return;
    }
    const res = await onExecutePaperTrade({
      symbol: `${strategyAsset.unit}/USDC`,
      side: strategyDraft.action,
      orderType: 'MARKET',
      quantity: qty,
      price: strategyLivePrice,
      source: 'AI_AGENT',
      aiModel: agentModelBadge,
      reasoning:
        agentStatusNote ||
        `Paper ${strategyDraft.action} ${qty} ${strategyAsset.unit} from AI Strategy dock`
    });
    if (res.success) {
      onOrderSuccess();
      onToast(
        `Paper ${strategyDraft.action}: ${qty} ${strategyAsset.unit} @ $${formatAssetPrice(
          strategyLivePrice,
          true
        )} ($${(qty * strategyLivePrice).toFixed(2)})`,
        'success'
      );
    } else {
      onToast(res.error || 'Failed to execute paper order', 'error');
    }
  };

  const persistAutoRule = async (active: boolean) => {
    if (!strategyDraft.trigger.targetPrice || strategyDraft.trigger.targetPrice <= 0) {
      onToast('Enter a valid target trigger price', 'error');
      return;
    }
    if (!strategyDraft.tradeAmount || strategyDraft.tradeAmount <= 0) {
      onToast('Enter a valid trade amount', 'error');
      return;
    }

    setIsSavingStrategy(true);
    const pair = `${strategyAsset.unit}/USDC`;
    const payload: AgentConfig = {
      ...strategyDraft,
      assetPair: pair,
      trigger: { ...strategyDraft.trigger, asset: pair },
      active
    };

    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(json.error || 'Failed to save rule', 'error');
        return;
      }
      if (json.config) {
        strategyEditedRef.current = false;
        setStrategyDraft(json.config);
      }
      onStrategySaved();
      if (active && strategyAsset.bpSymbol !== selectedBpSymbol) {
        onSelectAsset(strategyAsset);
      }
      onToast(
        active
          ? `Auto-Rule Armed: ${payload.action} ${payload.tradeAmount} ${strategyAsset.unit} @ $${payload.trigger.targetPrice}`
          : 'Auto-Rule deactivated',
        active ? 'success' : 'warn'
      );
    } catch {
      onToast('Unable to reach backend to save rule', 'error');
    } finally {
      setIsSavingStrategy(false);
    }
  };

  return (
    <div className="flex-[42] min-h-[265px] lg:min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden">
      {/* Top Spot / AI Strategy Tab Bar */}
      <div className="h-[38px] px-3 border-b border-[#F0F1F2] bg-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center h-full gap-5">
          {(
            [
              { id: 'manual', label: 'Spot (Paper)' },
              { id: 'strategy', label: 'AI Strategy' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDockMode(tab.id)}
              className={`relative h-full flex items-center gap-1.5 font-medium text-[12px] transition ${
                dockMode === tab.id
                  ? 'text-[#1E2329] font-semibold'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              {tab.id === 'strategy' && <Bot className="w-3.5 h-3.5 text-[#F0B90B]" />}
              <span>{tab.label}</span>
              {dockMode === tab.id && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#F0B90B] rounded-full" />
              )}
            </button>
          ))}
        </div>

        <div className="hidden md:flex items-center gap-2 text-[10.5px] font-mono text-[#707A8A] tabular-nums">
          <span className="px-1.5 py-0.5 rounded bg-[#E6F9F1] text-[#03A66D] font-medium">
            {agentModelBadge}
          </span>
          <span>
            Cash:{' '}
            <strong className="text-[#1E2329]">
              ${paperPortfolio.cashBalanceUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </strong>
          </span>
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
            </div>

            <div className="text-[10.5px] font-mono text-[#707A8A] flex items-center gap-2 tabular-nums">
              <span>
                Avbl{' '}
                <strong className="text-[#1E2329] font-semibold">
                  ${paperPortfolio.cashBalanceUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>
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
                {['0.10', '0.40', '1.0', '5.0'].map((val) => {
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
                      {val} {assetUnit}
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
                  <span>TP/SL</span>
                </label>
                <span className="text-[10.5px] font-mono text-[#707A8A] tabular-nums">
                  Deduct <strong className="text-[#1E2329] font-semibold">${buyVal.toFixed(2)}</strong>
                </span>
              </div>

              <button
                type="button"
                disabled={isPaperBusy}
                onClick={() => void handleSideSubmit('BUY')}
                className="w-full h-[34px] bg-[#0ECB81] hover:bg-[#0BB574] text-white font-semibold text-[12.5px] rounded-[6px] transition-colors disabled:opacity-50"
              >
                {isPaperBusy ? 'Executing...' : `Buy ${assetUnit} (Paper)`}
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
                {['0.10', '0.40', '1.0', '5.0'].map((val) => {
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
                      {val} {assetUnit}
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
                  <span>TP/SL</span>
                </label>
                <span className="text-[10.5px] font-mono text-[#707A8A] tabular-nums">
                  Value <strong className="text-[#1E2329] font-semibold">${sellVal.toFixed(2)}</strong>
                </span>
              </div>

              <button
                type="button"
                disabled={isPaperBusy}
                onClick={() => void handleSideSubmit('SELL')}
                className="w-full h-[34px] bg-[#F6465D] hover:bg-[#E03B52] text-white font-semibold text-[12.5px] rounded-[6px] transition-colors disabled:opacity-50"
              >
                {isPaperBusy ? 'Executing...' : `Sell ${assetUnit} (Paper)`}
              </button>
            </div>
          </div>
        </>
      ) : (
        /* AI Strategy Agent + Paper Trade Executor */
        <div className="flex-1 min-h-0 px-3.5 py-2 flex flex-col justify-between gap-2 overflow-y-auto">
          {/* 1. Natural Language Gemma Agent Bar */}
          <div className="space-y-1.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleExecuteAiAgent();
              }}
              className="flex items-center gap-1.5"
            >
              <div className="flex-1 flex items-center bg-[#F5F5F5] border border-transparent focus-within:border-[#1E2329] focus-within:bg-white rounded-[6px] px-2.5 h-[32px] transition">
                <Sparkles className="w-3.5 h-3.5 text-[#F0B90B] mr-2 shrink-0" />
                <input
                  type="text"
                  value={agentPrompt}
                  onChange={(e) => handlePromptChange(e.target.value)}
                  placeholder='Instruct AI agent: e.g. "Buy 10 SOL" or "Buy SOL at $71" or "Sell 0.5 ETH"'
                  className="w-full bg-transparent text-[11.5px] text-[#1E2329] placeholder-[#929AA5] focus:outline-none border-none p-0"
                />
              </div>
              <button
                type="button"
                disabled={isPaperBusy}
                onClick={() => void handleParseAiOnly()}
                className="h-[32px] px-2.5 rounded-[6px] bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#1E2329] text-[11px] font-medium shrink-0 disabled:opacity-50"
              >
                Parse AI
              </button>
              <button
                type="submit"
                disabled={isPaperBusy}
                className="h-[32px] px-3 rounded-[6px] bg-[#1E2329] hover:bg-black text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
              >
                <Zap className="w-3 h-3 text-[#F0B90B]" />
                <span>{isPaperBusy ? 'Executing...' : 'Execute AI'}</span>
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[#707A8A]">Quick AI:</span>
                {[
                  'Buy 10 SOL',
                  'Buy SOL at $71',
                  'Buy $2500 of ETH',
                  'Sell 0.05 BTC'
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={isPaperBusy}
                    onClick={() => {
                      handlePromptChange(sample);
                      void handleExecuteAiAgent(sample, true);
                    }}
                    className="px-2 py-0.5 rounded bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#1E2329] font-mono transition"
                  >
                    {sample}
                  </button>
                ))}
              </div>
              {agentStatusNote && (
                <span className="text-[#03A66D] font-mono truncate max-w-[320px]" title={agentStatusNote}>
                  {agentStatusNote}
                </span>
              )}
            </div>
          </div>

          {/* 2. Strategy Controls: Buy/Sell + Token + Condition + Target Price */}
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center">
            <div className="col-span-1 sm:col-span-3 flex bg-[#F5F5F5] p-0.5 rounded-[6px] h-[32px]">
              <button
                type="button"
                onClick={() => {
                  strategyEditedRef.current = true;
                  setIsPromptDirty(false);
                  setStrategyDraft((prev) => ({ ...prev, action: 'BUY' }));
                }}
                className={`flex-1 rounded-[5px] text-[11px] font-semibold transition ${
                  strategyDraft.action === 'BUY'
                    ? 'bg-[#0ECB81] text-white shadow-sm'
                    : 'text-[#707A8A] hover:text-[#1E2329]'
                }`}
              >
                BUY
              </button>
              <button
                type="button"
                onClick={() => {
                  strategyEditedRef.current = true;
                  setIsPromptDirty(false);
                  setStrategyDraft((prev) => ({ ...prev, action: 'SELL' }));
                }}
                className={`flex-1 rounded-[5px] text-[11px] font-semibold transition ${
                  strategyDraft.action === 'SELL'
                    ? 'bg-[#F6465D] text-white shadow-sm'
                    : 'text-[#707A8A] hover:text-[#1E2329]'
                }`}
              >
                SELL
              </button>
            </div>

            <div className="col-span-1 sm:col-span-3 flex items-center bg-[#F5F5F5] rounded-[6px] px-2 h-[32px]">
              <select
                aria-label="Strategy token pair"
                value={strategyAsset.bpSymbol}
                onChange={(e) => {
                  const chosen = findCryptoAsset(e.target.value);
                  const pair = `${chosen.unit}/USDC`;
                  const refPrice = livePriceMap[chosen.bpSymbol] || chosen.defaultPrice;
                  strategyEditedRef.current = true;
                  setIsPromptDirty(false);
                  setStrategyDraft((prev) => ({
                    ...prev,
                    name: `${chosen.unit} ${prev.action} Rule`,
                    assetPair: pair,
                    trigger: {
                      ...prev.trigger,
                      asset: pair,
                      targetPrice: Number(refPrice.toFixed(refPrice >= 1 ? 2 : 4))
                    }
                  }));
                  onSelectAsset(chosen);
                }}
                className="w-full bg-transparent text-[11.5px] font-semibold text-[#1E2329] focus:outline-none cursor-pointer"
              >
                {CRYPTO_ASSETS.map((a) => (
                  <option key={a.bpSymbol} value={a.bpSymbol}>
                    {a.unit}/USDC
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-1 sm:col-span-3 flex items-center bg-[#F5F5F5] rounded-[6px] px-2 h-[32px]">
              <select
                aria-label="Trigger condition"
                value={strategyDraft.trigger.type}
                onChange={(e) => {
                  strategyEditedRef.current = true;
                  setIsPromptDirty(false);
                  const nextType = e.target.value as TriggerType;
                  setStrategyDraft((prev) => ({
                    ...prev,
                    trigger: { ...prev.trigger, type: nextType }
                  }));
                }}
                className="w-full bg-transparent text-[11px] font-medium text-[#1E2329] focus:outline-none cursor-pointer"
              >
                <option value="PRICE_BELOW">Price &lt;= (Drops to)</option>
                <option value="PRICE_ABOVE">Price &gt;= (Rises to)</option>
              </select>
            </div>

            <div className="col-span-1 sm:col-span-3 flex items-center bg-[#F5F5F5] border border-transparent focus-within:border-[#1E2329] focus-within:bg-white rounded-[6px] px-2 h-[32px]">
              <span className="text-[10.5px] text-[#707A8A] mr-1">$</span>
              <input
                type="number"
                step="any"
                aria-label="Target trigger price"
                value={strategyDraft.trigger.targetPrice || ''}
                onChange={(e) => {
                  strategyEditedRef.current = true;
                  setIsPromptDirty(false);
                  const targetPrice = parseFloat(e.target.value) || 0;
                  setStrategyDraft((prev) => ({
                    ...prev,
                    trigger: { ...prev.trigger, targetPrice }
                  }));
                }}
                className="w-full bg-transparent text-right font-mono text-[11.5px] font-semibold text-[#1E2329] focus:outline-none border-none p-0 tabular-nums"
              />
              <span className="text-[10px] font-mono text-[#707A8A] ml-1">USDC</span>
            </div>
          </div>

          {/* 3. Order Size, Caps & Rule Name */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <label className="flex flex-col bg-[#FAFAFA] border border-[#EAECEF] rounded-[6px] px-2 py-1">
              <span className="text-[9px] font-mono uppercase text-[#707A8A]">
                Order ({strategyAsset.unit})
              </span>
              <input
                type="number"
                step="any"
                value={strategyDraft.tradeAmount || ''}
                onChange={(e) => {
                  strategyEditedRef.current = true;
                  setIsPromptDirty(false);
                  const tradeAmount = parseFloat(e.target.value) || 0;
                  setStrategyDraft((prev) => ({ ...prev, tradeAmount }));
                }}
                className="bg-transparent font-mono text-[11.5px] font-semibold text-[#1E2329] focus:outline-none p-0 border-none tabular-nums"
              />
            </label>

            <label className="flex flex-col bg-[#FAFAFA] border border-[#EAECEF] rounded-[6px] px-2 py-1">
              <span className="text-[9px] font-mono uppercase text-[#707A8A]">Est. Cost (USD)</span>
              <span className="font-mono text-[11.5px] font-semibold text-[#1E2329] tabular-nums">
                ${((strategyDraft.tradeAmount || 0) * strategyLivePrice).toFixed(2)}
              </span>
            </label>

            <label className="flex flex-col bg-[#FAFAFA] border border-[#EAECEF] rounded-[6px] px-2 py-1">
              <span className="text-[9px] font-mono uppercase text-[#707A8A]">Max Budget</span>
              <input
                type="number"
                step="any"
                value={strategyDraft.spendingCap.maxTotalSpend || ''}
                onChange={(e) => {
                  strategyEditedRef.current = true;
                  const maxTotalSpend = parseFloat(e.target.value) || 0;
                  setStrategyDraft((prev) => ({
                    ...prev,
                    spendingCap: { ...prev.spendingCap, maxTotalSpend }
                  }));
                }}
                className="bg-transparent font-mono text-[11.5px] font-semibold text-[#1E2329] focus:outline-none p-0 border-none tabular-nums"
              />
            </label>

            <label className="flex flex-col bg-[#FAFAFA] border border-[#EAECEF] rounded-[6px] px-2 py-1">
              <span className="text-[9px] font-mono uppercase text-[#707A8A]">Rule Name</span>
              <input
                type="text"
                value={strategyDraft.name}
                onChange={(e) => {
                  strategyEditedRef.current = true;
                  setStrategyDraft((prev) => ({ ...prev, name: e.target.value }));
                }}
                className="bg-transparent font-sans text-[11px] font-medium text-[#1E2329] focus:outline-none p-0 border-none truncate"
              />
            </label>
          </div>

          {/* 4. Execute Now / Arm Auto-Rule / Deactivate */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-2 text-[10.5px] font-mono text-[#707A8A] min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  agentConfig?.active ? 'bg-[#0ECB81]' : 'bg-[#929AA5]'
                }`}
              />
              <span className="truncate">
                <strong className={strategyDraft.action === 'BUY' ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                  {strategyDraft.action}
                </strong>{' '}
                {strategyDraft.tradeAmount} {strategyAsset.unit} (Live: $
                {formatAssetPrice(strategyLivePrice, true)})
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isSavingStrategy}
                onClick={() => void persistAutoRule(false)}
                className="h-[30px] px-2 rounded-[6px] bg-[#FDECEF] hover:bg-rose-100 text-[#F6465D] text-[10.5px] font-semibold transition disabled:opacity-50"
              >
                Disarm
              </button>
              <button
                type="button"
                disabled={isSavingStrategy}
                onClick={() => void persistAutoRule(true)}
                className="h-[30px] px-2.5 rounded-[6px] bg-[#F5F5F5] hover:bg-[#EAECEF] text-[#1E2329] text-[10.5px] font-semibold transition disabled:opacity-50"
              >
                {isSavingStrategy ? '...' : `Arm @ $${strategyDraft.trigger.targetPrice}`}
              </button>
              <button
                type="button"
                disabled={isPaperBusy}
                onClick={() => void handleExecuteFormNow()}
                className={`h-[30px] px-3 rounded-[6px] text-white text-[10.5px] font-semibold transition disabled:opacity-50 ${
                  strategyDraft.action === 'BUY'
                    ? 'bg-[#0ECB81] hover:bg-[#0BB574]'
                    : 'bg-[#F6465D] hover:bg-[#E03B52]'
                }`}
              >
                {isPaperBusy
                  ? 'Executing...'
                  : isPromptDirty && agentPrompt.trim()
                  ? `Parse & Execute ${strategyDraft.action}`
                  : `Execute ${strategyDraft.action} ${strategyDraft.tradeAmount} ${strategyAsset.unit}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
