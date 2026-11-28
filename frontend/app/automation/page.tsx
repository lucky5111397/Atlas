'use client';

import React from 'react';
import { RuleBuilder } from '../../components/RuleBuilder';
import { McpConnectPanel } from '../../components/McpConnectPanel';
import { useContractEvents } from '../../hooks/useContractEvents';
import { SlidersHorizontal, Sparkles } from 'lucide-react';

export default function AutomationPage() {
  const { currentPrice, agentConfig, refreshStatus } = useContractEvents();

  return (
    <div className="space-y-4 max-w-6xl mx-auto font-sans">
      {/* Streamlined Warm Header Banner */}
      <div className="bg-[#fffdf9] border border-stone-200 p-5 sm:p-6 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-orange-50 text-[#c24127] border border-orange-200 font-mono text-[10px] uppercase font-bold tracking-wider">
              POLICY COMPILATION ENGINE
            </span>
            <span className="font-mono text-[11px] text-stone-500 hidden sm:inline">
              // NO-CODE RULE BUILDER
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-stone-900">
            Autonomous Agent Strategy Studio
          </h1>
          <p className="text-xs text-stone-600 max-w-xl leading-relaxed">
            Visually configure algorithmic execution logic, programmatic spending ceilings, single-trade caps, and human-in-the-loop approval thresholds enforced on EVM.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono text-stone-600 bg-[#f3ede3] px-3.5 py-2 rounded-xl border border-stone-200 self-start sm:self-auto shrink-0">
          <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
          <span>Active Asset: <strong className="text-stone-900">ETH / USDC</strong></span>
        </div>
      </div>

      {/* Main Studio */}
      <RuleBuilder
        currentPrice={currentPrice}
        initialConfig={agentConfig || undefined}
        onSaveSuccess={() => void refreshStatus()}
      />

      {/* Claude Desktop Read-Only MCP Connection */}
      <McpConnectPanel />
    </div>
  );
}
