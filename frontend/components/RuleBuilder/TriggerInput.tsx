'use client';

import React from 'react';
import { ArrowDownCircle, ArrowUpCircle } from 'lucide-react';
import type { TriggerCondition, TriggerType } from '../../../shared/types/agentConfig';
import { CRYPTO_ASSETS } from '../../lib/cryptoAssets';

interface TriggerInputProps {
  value: TriggerCondition;
  action: 'BUY' | 'SELL';
  onActionChange: (action: 'BUY' | 'SELL') => void;
  onChange: (value: TriggerCondition) => void;
  currentPrice: number;
}

export const TriggerInput: React.FC<TriggerInputProps> = ({
  value,
  action,
  onActionChange,
  onChange,
  currentPrice
}) => {
  const activeUnit = (value.asset || 'ETH/USDC').split('/')[0] || 'ETH';

  const handleTypeChange = (type: TriggerType) => {
    onChange({ ...value, type });
  };

  const handlePriceChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const targetPrice = Number.parseFloat(e.target.value) || 0;
    onChange({ ...value, targetPrice });
  };

  return (
    <div className="cohere-card-console p-5 space-y-4 font-sans">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#f3ede3] text-coral font-bold text-xs border border-stone-200 font-mono">
            1
          </span>
          <h3 className="font-medium text-stone-900 text-sm">Token, Action &amp; Trigger</h3>
        </div>
        <div className="text-xs text-stone-500 font-mono">
          {activeUnit}: <span className="text-stone-900 font-semibold">${currentPrice.toFixed(2)}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono">
        <div>
          <label className="block text-xs text-stone-500 mb-1.5 uppercase tracking-[0.28px]">
            Token Pair
          </label>
          <select
            value={value.asset || 'ETH/USDC'}
            onChange={(e) => onChange({ ...value, asset: e.target.value })}
            className="block w-full px-3 py-2.5 bg-[#faf6ef] border border-stone-200 rounded-lg text-stone-900 text-xs font-semibold focus:outline-none focus:border-coral"
          >
            {CRYPTO_ASSETS.map((a) => (
              <option key={a.bpSymbol} value={`${a.unit}/USDC`}>
                {a.unit}/USDC ({a.name})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs text-stone-500 mb-1.5 uppercase tracking-[0.28px]">
            Order Side
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onActionChange('BUY')}
              className={`py-2.5 rounded-lg text-xs font-bold transition ${
                action === 'BUY'
                  ? 'bg-[#0ECB81] text-white shadow-sm'
                  : 'bg-[#faf6ef] border border-stone-200 text-stone-600'
              }`}
            >
              BUY {activeUnit}
            </button>
            <button
              type="button"
              onClick={() => onActionChange('SELL')}
              className={`py-2.5 rounded-lg text-xs font-bold transition ${
                action === 'SELL'
                  ? 'bg-[#F6465D] text-white shadow-sm'
                  : 'bg-[#faf6ef] border border-stone-200 text-stone-600'
              }`}
            >
              SELL {activeUnit}
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 font-mono">
        <button
          type="button"
          onClick={() => handleTypeChange('PRICE_BELOW')}
          className={`flex items-center justify-center gap-2 p-3 rounded-lg border transition text-xs font-semibold ${
            value.type === 'PRICE_BELOW'
              ? 'bg-orange-50 border-coral text-coral shadow-sm'
              : 'bg-[#faf6ef] border-stone-200 text-stone-600 hover:text-stone-900 hover:border-stone-300'
          }`}
        >
          <ArrowDownCircle className="w-3.5 h-3.5 text-emerald-600" />
          Price drops below
        </button>

        <button
          type="button"
          onClick={() => handleTypeChange('PRICE_ABOVE')}
          className={`flex items-center justify-center gap-2 p-3 rounded-lg border transition text-xs font-semibold ${
            value.type === 'PRICE_ABOVE'
              ? 'bg-orange-50 border-coral text-coral shadow-sm'
              : 'bg-[#faf6ef] border-stone-200 text-stone-600 hover:text-stone-900 hover:border-stone-300'
          }`}
        >
          <ArrowUpCircle className="w-3.5 h-3.5 text-rose-600" />
          Price rises above
        </button>
      </div>

      <div>
        <label className="block text-xs text-stone-500 mb-1.5 font-mono uppercase tracking-[0.28px]">
          Target Price
        </label>
        <div className="relative rounded-lg">
          <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-stone-500 font-mono text-xs">
            $
          </span>
          <input
            type="number"
            value={value.targetPrice || ''}
            onChange={handlePriceChange}
            placeholder="3050"
            className="block w-full pl-8 pr-16 py-2.5 bg-[#faf6ef] border border-stone-200 rounded-lg text-stone-900 font-mono text-sm focus:outline-none focus:border-coral transition"
          />
          <span className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-stone-500 text-xs font-mono">
            USDC
          </span>
        </div>
      </div>
    </div>
  );
};
