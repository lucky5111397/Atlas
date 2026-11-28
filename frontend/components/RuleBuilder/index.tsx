'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TriggerInput } from './TriggerInput';
import { CapInput } from './CapInput';
import { ApprovalThresholdInput } from './ApprovalThresholdInput';
import { ArrowRight, Sparkles, AlertCircle, RefreshCw } from 'lucide-react';
import type { AgentConfig } from '../../../shared/types/agentConfig';
import { BACKEND_HTTP_URL } from '../../lib/contractAddress';
import { authFetch } from '../../lib/authFetch';
import { motion, AnimatePresence } from 'framer-motion';

interface RuleBuilderProps {
  initialConfig?: Partial<AgentConfig>;
  currentPrice: number;
  onClose?: () => void;
  onSaveSuccess?: () => void;
}

export const RuleBuilder: React.FC<RuleBuilderProps> = ({
  initialConfig,
  currentPrice,
  onClose,
  onSaveSuccess
}) => {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastAction, setLastAction] = useState<'deploy' | 'deactivate' | null>(null);
  const hasEditedRef = useRef(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  const [config, setConfig] = useState<AgentConfig>({
    id: initialConfig?.id || `agent-${Date.now()}`,
    name: initialConfig?.name || 'ETH Momentum Guard',
    assetPair: 'ETH/USDC',
    trigger: initialConfig?.trigger || {
      asset: 'ETH/USDC',
      type: 'PRICE_BELOW',
      targetPrice: Math.round(currentPrice ? currentPrice - 20 : 3030)
    },
    spendingCap: initialConfig?.spendingCap || {
      maxTotalSpend: 5.0,
      maxPerTradeSpend: 1.5,
      currentTotalSpend: 0
    },
    approvalThreshold: initialConfig?.approvalThreshold || {
      thresholdAmount: 0.5
    },
    action: initialConfig?.action || 'BUY',
    tradeAmount: initialConfig?.tradeAmount || 0.4,
    active: initialConfig?.active ?? true,
    vaultAddress: initialConfig?.vaultAddress ?? ''
  });

  useEffect(() => {
    if (!initialConfig || hasEditedRef.current) return;
    setConfig((prev) => ({
      ...prev,
      id: initialConfig.id || prev.id,
      name: initialConfig.name || prev.name,
      assetPair: initialConfig.assetPair || prev.assetPair,
      trigger: initialConfig.trigger || prev.trigger,
      spendingCap: initialConfig.spendingCap || prev.spendingCap,
      approvalThreshold: initialConfig.approvalThreshold || prev.approvalThreshold,
      action: initialConfig.action || prev.action,
      tradeAmount:
        typeof initialConfig.tradeAmount === 'number'
          ? initialConfig.tradeAmount
          : prev.tradeAmount,
      active:
        typeof initialConfig.active === 'boolean' ? initialConfig.active : prev.active,
      vaultAddress: initialConfig.vaultAddress ?? prev.vaultAddress
    }));
  }, [initialConfig]);

  const applyPreset = (type: 'dip' | 'momentum' | 'strict') => {
    hasEditedRef.current = true;
    const base = currentPrice || 2525;
    const pair = config.assetPair || config.trigger?.asset || 'ETH/USDC';
    const unit = pair.split('/')[0] || 'ETH';
    if (type === 'dip') {
      setConfig((prev) => ({
        ...prev,
        name: `${unit} Value Dip Buyer`,
        assetPair: pair,
        trigger: { asset: pair, type: 'PRICE_BELOW', targetPrice: Number((base * 0.96).toFixed(2)) },
        spendingCap: { maxTotalSpend: 5.0, maxPerTradeSpend: 1.0, currentTotalSpend: 0 },
        approvalThreshold: { thresholdAmount: 0.5 },
        tradeAmount: 0.35,
        action: 'BUY'
      }));
      showToast(`Loaded Preset: ${unit} Value Dip Buyer`);
    } else if (type === 'momentum') {
      setConfig((prev) => ({
        ...prev,
        name: `${unit} Breakout Momentum`,
        assetPair: pair,
        trigger: { asset: pair, type: 'PRICE_ABOVE', targetPrice: Number((base * 1.03).toFixed(2)) },
        spendingCap: { maxTotalSpend: 4.0, maxPerTradeSpend: 0.8, currentTotalSpend: 0 },
        approvalThreshold: { thresholdAmount: 0.4 },
        tradeAmount: 0.4,
        action: 'BUY'
      }));
      showToast(`Loaded Preset: ${unit} Breakout Momentum`);
    } else if (type === 'strict') {
      setConfig((prev) => ({
        ...prev,
        name: `${unit} Strict Risk Guard`,
        assetPair: pair,
        trigger: { asset: pair, type: 'PRICE_BELOW', targetPrice: Number((base * 0.94).toFixed(2)) },
        spendingCap: { maxTotalSpend: 2.0, maxPerTradeSpend: 0.5, currentTotalSpend: 0 },
        approvalThreshold: { thresholdAmount: 0.25 },
        tradeAmount: 0.2,
        action: 'BUY'
      }));
      showToast(`Loaded Preset: ${unit} Strict Risk Guard`);
    }
  };

  const persistConfig = async (payload: AgentConfig, actionType: 'deploy' | 'deactivate') => {
    setIsSubmitting(true);
    setSaveError(null);
    setLastAction(actionType);
    try {
      const res = await authFetch(`${BACKEND_HTTP_URL}/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(
          json.error || 'Failed to save strategy to MongoDB. Please retry.'
        );
        return;
      }

      if (json.config) {
        hasEditedRef.current = false;
        setConfig(json.config);
      }

      showToast(
        actionType === 'deploy'
          ? 'Rule saved to MongoDB & compiled to AgentVault!'
          : 'Strategy deactivated and saved.'
      );
      if (onSaveSuccess) onSaveSuccess();
      if (onClose) onClose();
      if (actionType === 'deploy') {
        router.refresh();
      }
    } catch {
      setSaveError('Unable to reach backend to save strategy. Please retry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeploy = async () => {
    await persistConfig({ ...config, active: true }, 'deploy');
  };

  const handleDelete = async () => {
    await persistConfig(
      { ...config, active: false, name: config.name || 'Deactivated Strategy' },
      'deactivate'
    );
  };

  const activeUnit = (config.assetPair || config.trigger?.asset || 'ETH/USDC').split('/')[0] || 'ETH';

  return (
    <div className="relative">
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="fixed top-16 right-6 z-50 px-4 py-3 rounded-xl bg-[#fffdf9] border border-coral/30 text-coral font-mono text-xs shadow-xl flex items-center gap-2 backdrop-blur-md"
          >
            <Sparkles className="w-4 h-4 text-coral animate-pulse" />
            <span>{toastMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="max-w-3xl mx-auto font-sans space-y-4">
        <div className="cohere-card-console p-6 space-y-5 shadow-sm border border-stone-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-stone-200">
            <div>
              <h2 className="text-xl font-semibold text-stone-900 tracking-[-0.03em]">
                Configure Agent Rule
              </h2>
              <p className="text-xs text-stone-500 mt-0.5">
                Define execution condition, caps, and safety limits for on-chain compilation.
              </p>
            </div>

            {/* Quick Strategy Presets */}
            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <span className="text-stone-500 hidden sm:inline">Presets:</span>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={() => applyPreset('dip')}
                className="px-2.5 py-1 rounded-lg bg-[#f3ede3] hover:bg-[#e7dfd1] text-coral border border-stone-200 transition"
              >
                Dip Buyer
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={() => applyPreset('momentum')}
                className="px-2.5 py-1 rounded-lg bg-[#f3ede3] hover:bg-[#e7dfd1] text-emerald-700 border border-stone-200 transition"
              >
                Momentum
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={() => applyPreset('strict')}
                className="px-2.5 py-1 rounded-lg bg-[#f3ede3] hover:bg-[#e7dfd1] text-stone-900 border border-stone-200 transition"
              >
                Strict Guard
              </motion.button>
            </div>
          </div>

          {/* Strategy Name */}
          <div>
            <label
              htmlFor="strategy-name-input"
              className="block text-xs text-stone-500 mb-1.5 font-mono uppercase tracking-[0.28px]"
            >
              Strategy Name
            </label>
            <input
              id="strategy-name-input"
              type="text"
              value={config.name}
              onChange={(e) => {
                hasEditedRef.current = true;
                setConfig((prev) => ({ ...prev, name: e.target.value }));
              }}
              placeholder="ETH Momentum Guard"
              className="block w-full px-3.5 py-2.5 bg-[#faf6ef] border border-stone-200 rounded-lg text-stone-900 font-mono text-sm focus:outline-none focus:border-coral transition"
            />
          </div>

          <TriggerInput
            value={config.trigger}
            action={config.action}
            onActionChange={(action) => {
              hasEditedRef.current = true;
              setConfig((prev) => ({ ...prev, action }));
            }}
            onChange={(trigger) => {
              hasEditedRef.current = true;
              setConfig((prev) => ({
                ...prev,
                assetPair: trigger.asset || prev.assetPair,
                trigger
              }));
            }}
            currentPrice={currentPrice}
          />

          <CapInput
            value={config.spendingCap}
            assetUnit={activeUnit}
            onChange={(spendingCap) => {
              hasEditedRef.current = true;
              setConfig((prev) => ({ ...prev, spendingCap }));
            }}
          />

          <ApprovalThresholdInput
            value={config.approvalThreshold}
            assetUnit={activeUnit}
            onChange={(approvalThreshold) => {
              hasEditedRef.current = true;
              setConfig((prev) => ({ ...prev, approvalThreshold }));
            }}
            tradeAmount={config.tradeAmount}
            onTradeAmountChange={(tradeAmount) => {
              hasEditedRef.current = true;
              setConfig((prev) => ({ ...prev, tradeAmount }));
            }}
          />

          {saveError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <AlertCircle aria-hidden="true" className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{saveError}</span>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() =>
                  lastAction === 'deactivate' ? void handleDelete() : void handleDeploy()
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 transition disabled:opacity-50"
              >
                <RefreshCw aria-hidden="true" className="w-3 h-3" />
                <span>Retry</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              onClick={handleDelete}
              disabled={isSubmitting}
              className="py-3 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold font-mono flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            >
              <span>Deactivate Strategy</span>
            </motion.button>

            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              onClick={handleDeploy}
              disabled={isSubmitting}
              className="sm:col-span-2 cohere-btn-primary !py-3 !px-6 text-sm font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50 shadow-sm"
            >
              {isSubmitting ? 'Saving Configuration...' : 'Apply Rule to Vault'}
              <ArrowRight className="w-4 h-4" />
            </motion.button>
          </div>
        </div>
      </div>
    </div>
  );
};
