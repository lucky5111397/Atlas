'use client';

import React, { useState } from 'react';
import { Power, AlertTriangle } from 'lucide-react';

interface KillSwitchButtonProps {
  onTrigger: () => Promise<boolean>;
  isKilled?: boolean;
}

export const KillSwitchButton: React.FC<KillSwitchButtonProps> = ({ onTrigger, isKilled }) => {
  const [showConfirm, setShowConfirm] = useState(false);
  const [isHalting, setIsHalting] = useState(false);

  const handleConfirmKill = async () => {
    setIsHalting(true);
    await onTrigger();
    setIsHalting(false);
    setShowConfirm(false);
  };

  if (isKilled) {
    return (
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-xs font-mono">
        <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-ping"></span>
        <span className="tracking-wide">TERMINATED</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowConfirm(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-mono font-medium border border-rose-200 transition tracking-wide"
      >
        <Power className="w-3.5 h-3.5 text-rose-600" />
        <span>KILL SWITCH</span>
      </button>

      {showConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/35 backdrop-blur-sm">
          <div className="cohere-card-console border border-rose-200 p-6 max-w-sm w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-rose-50 text-rose-600 border border-rose-200">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-stone-900 tracking-tight">EMERGENCY HALT</h3>
                <p className="text-[11px] text-rose-600 font-mono uppercase tracking-wider">Irreversible On-chain Call</p>
              </div>
            </div>

            <p className="text-xs text-stone-600 leading-relaxed font-sans">
              Immediately terminates active agent execution authority, revokes policy loops, and refunds unspent vault collateral back to the governance owner address.
            </p>

            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                className="py-2.5 px-4 rounded-full bg-[#f3ede3] hover:bg-[#e7dfd1] text-stone-700 hover:text-stone-900 text-xs border border-stone-200 transition font-mono tracking-wide"
              >
                DISMISS
              </button>
              <button
                type="button"
                onClick={handleConfirmKill}
                disabled={isHalting}
                className="flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold font-mono tracking-wide transition disabled:opacity-50"
              >
                {isHalting ? 'HALTING...' : 'CONFIRM STOP'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
