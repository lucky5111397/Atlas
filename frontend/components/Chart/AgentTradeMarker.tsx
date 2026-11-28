'use client';

import React from 'react';
import { Clock, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { TradeEventPayload } from '../../../shared/types/agentConfig';

interface AgentTradeMarkerProps {
  event: TradeEventPayload;
}

export const AgentTradeMarker: React.FC<AgentTradeMarkerProps> = ({ event }) => {
  if (event.status === 'EXECUTED' || event.status === 'APPROVED') {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-mono">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
        <span>Bought {event.amount} ETH @ ${event.price.toFixed(2)}</span>
      </div>
    );
  }

  if (event.status === 'PENDING_APPROVAL') {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-xs font-mono animate-pulse">
        <Clock className="w-3.5 h-3.5 text-amber-600" />
        <span>Pending Approval: {event.amount} ETH</span>
      </div>
    );
  }

  if (event.status === 'REJECTED') {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs font-mono">
        <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
        <span>Cap Blocked: {event.amount} ETH</span>
      </div>
    );
  }

  return null;
};
