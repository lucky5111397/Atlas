'use client';

import React, { useState } from 'react';
import { AlertCircle, CheckCircle, XCircle } from 'lucide-react';
import type { TradeEventPayload } from '../../shared/types/agentConfig';

interface ApprovalModalProps {
  pendingTrades: TradeEventPayload[];
  approvalThreshold?: number;
  onApprove: (tradeId: string) => Promise<boolean>;
  onReject: (tradeId: string) => Promise<boolean>;
}

export const ApprovalModal: React.FC<ApprovalModalProps> = ({
  pendingTrades,
  approvalThreshold = 0.5,
  onApprove,
  onReject
}) => {
  const [processingId, setProcessingId] = useState<string | null>(null);

  if (!pendingTrades || pendingTrades.length === 0) return null;

  const currentTrade = pendingTrades[0];
  const pairLabel = currentTrade.asset || 'ETH/USDC';
  const unitLabel = pairLabel.split('/')[0] || 'ETH';

  const handleApprove = async () => {
    setProcessingId(currentTrade.tradeId);
    await onApprove(currentTrade.tradeId);
    setProcessingId(null);
  };

  const handleReject = async () => {
    setProcessingId(currentTrade.tradeId);
    await onReject(currentTrade.tradeId);
    setProcessingId(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/35 backdrop-blur-sm">
      <div className="cohere-card-console border border-coral/40 p-6 max-w-sm w-full shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-coral/10 text-coral border border-coral/30">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="cohere-chip-coral text-[10px]">ESCROW VERIFICATION</span>
            </div>
            <h3 className="text-sm font-semibold text-stone-900 tracking-tight">
              Trade Approval Required
            </h3>
            <p className="text-xs text-stone-500 mt-0.5 font-sans">
              This order exceeds your manual approval cap.
            </p>
          </div>
        </div>

        <div className="bg-[#faf6ef] rounded-xl p-3.5 border border-stone-200 space-y-2 text-xs">
          <div className="flex justify-between">
            <span className="text-stone-500 font-mono uppercase text-[11px]">Asset Pair</span>
            <span className="font-mono text-stone-900">{pairLabel}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-stone-500 font-mono uppercase text-[11px]">Requested Size</span>
            <span className="font-mono font-medium text-stone-900">{currentTrade.amount} {unitLabel}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-stone-500 font-mono uppercase text-[11px]">Execution Price</span>
            <span className="font-mono text-stone-900">${currentTrade.price.toFixed(2)}</span>
          </div>
          <div className="flex justify-between border-t border-stone-200 pt-2">
            <span className="text-stone-500 font-mono uppercase text-[11px]">Escrow Value</span>
            <span className="font-mono font-semibold text-emerald-700">
              ${(currentTrade.amount * currentTrade.price).toFixed(2)} USDC
            </span>
          </div>
        </div>

        <div className="bg-emerald-50 rounded-xl p-3 border border-emerald-200 space-y-1 text-xs">
          <div className="flex items-center gap-1.5 text-emerald-700 font-mono text-[11px] font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
            HUMAN SUPERVISION REQUIRED
          </div>
          <p className="text-[11px] text-stone-700">
            Biometric verification credential required to release escrow capital for trades &gt; {approvalThreshold} ETH.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={handleReject}
            disabled={!!processingId}
            className="flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-full bg-[#f3ede3] hover:bg-[#e7dfd1] text-stone-700 hover:text-stone-900 text-xs border border-stone-200 transition disabled:opacity-50 font-mono tracking-wide"
          >
            <XCircle className="w-3.5 h-3.5 text-rose-600" />
            REJECT
          </button>
          <button
            type="button"
            onClick={handleApprove}
            disabled={!!processingId}
            className="flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs font-mono tracking-wide transition disabled:opacity-50 shadow-sm"
          >
            <CheckCircle className="w-3.5 h-3.5 text-white" />
            {processingId === currentTrade.tradeId ? 'VERIFYING...' : 'BIOMETRIC VERIFY'}
          </button>
        </div>
      </div>
    </div>
  );
};
