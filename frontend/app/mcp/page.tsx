'use client';

import React from 'react';
import Link from 'next/link';
import { McpConnectPanel } from '../../components/McpConnectPanel';
import { ArrowRight, Cpu, Lock, ListChecks, Layers } from 'lucide-react';

export default function McpPage() {
  return (
    <div className="space-y-6 max-w-5xl mx-auto font-sans">
      {/* Header Banner */}
      <div className="bg-[#fffdf9] border border-stone-200 p-5 sm:p-6 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono text-[10px] uppercase font-bold tracking-wider">
              MODEL CONTEXT PROTOCOL
            </span>
            <span className="font-mono text-[11px] text-stone-500 hidden sm:inline">
              // ATLAS READ-ONLY MCP SERVER
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-stone-900">
            Atlas MCP Console
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 max-w-2xl leading-relaxed">
            Connect Claude Desktop or any stdio-compatible MCP client to inspect your live trading strategies and open matching-engine orders using scoped, revocable read-only tokens.
          </p>
        </div>

        <Link
          href="/terminal"
          className="inline-flex items-center gap-2 text-xs font-mono font-semibold text-stone-800 bg-[#f3ede3] hover:bg-[#e7dfd1] px-4 py-2.5 rounded-xl border border-stone-200 self-start sm:self-auto shrink-0 transition"
        >
          <span>Open Terminal</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* Capabilities & Security Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#fffdf9] border border-stone-200 rounded-2xl p-4 space-y-2 shadow-sm">
          <div className="flex items-center gap-2 text-stone-900 font-semibold text-sm">
            <Layers className="w-4 h-4 text-emerald-600" />
            <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">
              list_my_strategies
            </code>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed">
            Reads your saved AI Strategy rules, target trigger prices, spending caps, and approval thresholds scoped to your token&apos;s user ID.
          </p>
        </div>

        <div className="bg-[#fffdf9] border border-stone-200 rounded-2xl p-4 space-y-2 shadow-sm">
          <div className="flex items-center gap-2 text-stone-900 font-semibold text-sm">
            <ListChecks className="w-4 h-4 text-[#c2542d]" />
            <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">
              list_my_open_orders
            </code>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed">
            Queries active and partially filled limit orders sitting in the Atlas matching engine so external AI assistants can monitor execution state.
          </p>
        </div>

        <div className="bg-[#fffdf9] border border-stone-200 rounded-2xl p-4 space-y-2 shadow-sm">
          <div className="flex items-center gap-2 text-stone-900 font-semibold text-sm">
            <Lock className="w-4 h-4 text-amber-600" />
            <span>Zero Write Access</span>
          </div>
          <p className="text-xs text-stone-600 leading-relaxed">
            Tokens are strictly limited to <code className="font-mono text-[11px]">read:strategies</code> and <code className="font-mono text-[11px]">read:orders</code>. Placing trades, approvals, and config edits are blocked.
          </p>
        </div>
      </div>

      {/* Main Token & Client Configuration Manager */}
      <McpConnectPanel />

      {/* Local MCP Server Quickstart */}
      <div className="bg-[#fffdf9] border border-stone-200 rounded-2xl p-5 space-y-3 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <Cpu className="w-4 h-4 text-stone-700" />
          <span>Local MCP Server Build Command</span>
        </div>
        <p className="text-xs text-stone-600">
          Before connecting Claude Desktop, ensure the Atlas MCP server bundle is built locally:
        </p>
        <pre className="p-3 rounded-xl bg-stone-900 text-stone-100 text-xs font-mono overflow-x-auto">
          <code>cd mcp-server &amp;&amp; npm install &amp;&amp; npm run build</code>
        </pre>
      </div>
    </div>
  );
}
