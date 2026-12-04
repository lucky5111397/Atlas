'use client';

import React from 'react';
import Link from 'next/link';
import { McpConnectPanel } from '../../components/McpConnectPanel';
import {
  ArrowRight,
  BookOpen,
  Cpu,
  FileSearch,
  Layers,
  ListChecks,
  ShieldCheck,
  TrendingUp
} from 'lucide-react';

interface ToolDocItem {
  name: string;
  scope: string;
  kind: 'read' | 'write';
  summary: string;
}

interface ToolGroupDoc {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  tools: ToolDocItem[];
}

const MCP_TOOL_GROUPS: readonly ToolGroupDoc[] = [
  {
    id: 'read',
    title: 'Read',
    subtitle: 'Read-only inspection of strategies, orders, portfolio balances, and server-side market quotes.',
    icon: <ListChecks aria-hidden="true" className="w-4 h-4 text-emerald-700" />,
    tools: [
      {
        name: 'list_my_strategies',
        scope: 'read:strategies',
        kind: 'read',
        summary: 'Lists saved trading strategies, target trigger prices, spending caps, and active state.'
      },
      {
        name: 'list_my_open_orders',
        scope: 'read:orders',
        kind: 'read',
        summary: 'Queries active or partially filled resting limit orders on the ETH/USDC local order book.'
      },
      {
        name: 'get_my_paper_portfolio',
        scope: 'read:portfolio',
        kind: 'read',
        summary: 'Returns PAPER USD cash balance, open positions, live quotes, and unrealized/realized P&L.'
      },
      {
        name: 'get_market_quote',
        scope: 'read:market',
        kind: 'read',
        summary: 'Fetches live server-side quotes from Backpack or Binance fallback (never synthetic prices).'
      }
    ]
  },
  {
    id: 'paper',
    title: 'Paper Trading',
    subtitle: 'Simulated USD paper market orders using a two-step preview + confirmed execution flow.',
    icon: <TrendingUp aria-hidden="true" className="w-4 h-4 text-[#c2542d]" />,
    tools: [
      {
        name: 'preview_paper_order',
        scope: 'read:portfolio',
        kind: 'read',
        summary: 'Dry-runs a PAPER market buy/sell at live server quotes and returns a short-lived previewId for confirmation.'
      },
      {
        name: 'place_paper_order',
        scope: 'write:paper',
        kind: 'write',
        summary: 'Executes a confirmed previewId exactly once using an idempotencyKey (rejects stale or unpreviewed orders).'
      }
    ]
  },
  {
    id: 'strategies',
    title: 'Strategies',
    subtitle: 'Draft, save, pause, resume, and delete isolated PAPER strategies without touching vault signers.',
    icon: <Layers aria-hidden="true" className="w-4 h-4 text-emerald-700" />,
    tools: [
      {
        name: 'get_my_strategy',
        scope: 'read:strategies',
        kind: 'read',
        summary: 'Reads a single saved strategy by ID or unique name for the authenticated token owner.'
      },
      {
        name: 'draft_strategy',
        scope: 'read:strategies / write:strategies',
        kind: 'read',
        summary: 'Generates an inactive (active: false) AI strategy draft from a natural-language prompt.'
      },
      {
        name: 'save_my_strategy',
        scope: 'write:strategies',
        kind: 'write',
        summary: 'Saves or updates a PAPER-mode strategy rule (inactive by default unless explicitly armed).'
      },
      {
        name: 'pause_my_strategy',
        scope: 'write:strategies',
        kind: 'write',
        summary: 'Pauses a single named or ID-matched strategy without affecting other active strategies.'
      },
      {
        name: 'resume_my_strategy',
        scope: 'write:strategies',
        kind: 'write',
        summary: 'Resumes a paused PAPER strategy in MongoDB and the multi-strategy rule engine.'
      },
      {
        name: 'delete_my_strategy',
        scope: 'write:strategies',
        kind: 'write',
        summary: 'Deletes a saved strategy from storage and removes it from the active rule engine.'
      }
    ]
  },
  {
    id: 'local-book',
    title: 'Local Order Book',
    subtitle: 'Simulated ETH/USDC matching engine depth, preview, placement, and cancellation.',
    icon: <BookOpen aria-hidden="true" className="w-4 h-4 text-amber-700" />,
    tools: [
      {
        name: 'get_local_book_depth',
        scope: 'read:market / read:orders',
        kind: 'read',
        summary: 'Inspects resting bids, asks, spread, and mid price on the simulated ETH/USDC local order book.'
      },
      {
        name: 'preview_local_book_order',
        scope: 'read:orders',
        kind: 'read',
        summary: 'Pre-checks a LOCAL_BOOK limit or market order and returns a previewId for explicit user approval.'
      },
      {
        name: 'place_local_book_order',
        scope: 'write:orders',
        kind: 'write',
        summary: 'Submits a confirmed previewId + idempotencyKey to the local ETH/USDC matching engine.'
      },
      {
        name: 'cancel_local_book_order',
        scope: 'write:orders',
        kind: 'write',
        summary: 'Cancels one of your own resting local-book orders by orderId with strict user isolation.'
      }
    ]
  },
  {
    id: 'audit',
    title: 'Audit Trail',
    subtitle: 'Append-only execution history with correlation IDs, quote sources, and before/after balances.',
    icon: <FileSearch aria-hidden="true" className="w-4 h-4 text-stone-700" />,
    tools: [
      {
        name: 'list_my_trade_events',
        scope: 'read:audit',
        kind: 'read',
        summary: 'Paginates audit events with status, outcome, mode, symbol, and date-range filters.'
      },
      {
        name: 'get_trade_audit_trail',
        scope: 'read:audit',
        kind: 'read',
        summary: 'Fetches the full correlated trail (preview, confirmation, fills, cash/position delta, and legacy gap notes).'
      }
    ]
  }
];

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
              {'// SCOPED PAPER & LOCAL-BOOK MCP SERVER'}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-stone-900">
            Atlas MCP Console
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 max-w-2xl leading-relaxed">
            Connect Claude Desktop, Codex CLI, or any stdio MCP client to inspect your strategies, paper portfolio, live quotes, local-book orders, and audit trails — or grant scoped write permissions for confirmed paper trading and local-book execution.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          <Link
            href="/how-it-works#mcp-integration"
            className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-stone-700 bg-white hover:bg-[#faf6ef] px-3.5 py-2.5 rounded-xl border border-stone-200 transition"
          >
            <BookOpen aria-hidden="true" className="w-3.5 h-3.5" />
            <span>MCP Docs</span>
          </Link>
          <Link
            href="/terminal"
            className="inline-flex items-center gap-2 text-xs font-mono font-semibold text-stone-800 bg-[#f3ede3] hover:bg-[#e7dfd1] px-4 py-2.5 rounded-xl border border-stone-200 transition"
          >
            <span>Open Terminal</span>
            <ArrowRight aria-hidden="true" className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Execution Isolation & Safety Boundary */}
      <div
        role="note"
        className="bg-[#f3faf2] border border-[#cde8c9] rounded-2xl p-4 sm:p-5 flex items-start gap-3 shadow-sm"
      >
        <ShieldCheck aria-hidden="true" className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs text-stone-700 leading-relaxed">
          <p className="font-semibold text-stone-900">
            Simulated Paper &amp; Local Book Only — No Live Funds or On-Chain Signers
          </p>
          <p>
            Paper trading (<code className="font-mono text-[11px] bg-white/80 px-1 rounded">PAPER</code>) and the local{' '}
            <code className="font-mono text-[11px] bg-white/80 px-1 rounded">ETH/USDC</code> matching engine (<code className="font-mono text-[11px] bg-white/80 px-1 rounded">LOCAL_BOOK</code>) operate purely on simulated balances. MCP tools do <strong>not</strong> touch live exchange accounts, custody wallets, or on-chain AgentVault signers, and order executions require a prior preview + explicit user confirmation.
          </p>
        </div>
      </div>

      {/* Main Token & Client Configuration Manager */}
      <McpConnectPanel />

      {/* Grouped Tool Catalog */}
      <section aria-labelledby="mcp-tools-catalog-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2
              id="mcp-tools-catalog-heading"
              className="text-lg font-semibold tracking-[-0.02em] text-stone-900"
            >
              Available Atlas MCP Tools (18)
            </h2>
            <p className="text-xs text-stone-600">
              Every tool enforces per-user isolation from the token generated on <code className="font-mono text-[11px] bg-[#f3ede3] px-1 rounded">/mcp</code> and checks its required permission scope.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {MCP_TOOL_GROUPS.map((group) => (
            <div
              key={group.id}
              className={`bg-[#fffdf9] border border-stone-200 rounded-2xl p-4 sm:p-5 space-y-3 shadow-sm ${
                group.id === 'strategies' ? 'md:col-span-2' : ''
              }`}
            >
              <div className="space-y-1 pb-2.5 border-b border-stone-200">
                <div className="flex items-center gap-2 text-stone-900 font-semibold text-sm">
                  {group.icon}
                  <span>{group.title}</span>
                  <span className="ml-auto font-mono text-[10px] text-stone-500">
                    {group.tools.length} {group.tools.length === 1 ? 'tool' : 'tools'}
                  </span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed">{group.subtitle}</p>
              </div>

              <ul
                className={`gap-2.5 ${
                  group.id === 'strategies'
                    ? 'grid grid-cols-1 md:grid-cols-2'
                    : 'flex flex-col'
                }`}
              >
                {group.tools.map((tool) => (
                  <li
                    key={tool.name}
                    className="p-2.5 rounded-xl bg-[#faf6ef] border border-stone-200/80 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <code className="font-mono text-xs font-semibold text-stone-900">
                        {tool.name}
                      </code>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                          tool.kind === 'write'
                            ? 'bg-amber-50 text-amber-900 border-amber-200 font-semibold'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        {tool.scope}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-600 leading-relaxed">{tool.summary}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* Local MCP Server Quickstart */}
      <div className="bg-[#fffdf9] border border-stone-200 rounded-2xl p-5 space-y-3 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <Cpu aria-hidden="true" className="w-4 h-4 text-stone-700" />
          <span>Local MCP Server Setup &amp; Build</span>
        </div>
        <ol className="list-decimal list-inside space-y-1.5 text-xs text-stone-600">
          <li>
            Build the local Atlas stdio MCP server bundle:
          </li>
          <li>
            Sign in and generate a connection token on{' '}
            <code className="font-mono text-[11px] bg-[#f3ede3] px-1.5 py-0.5 rounded">/mcp</code>{' '}
            (all 8 read and write scopes are selected by default; uncheck any scope you want to withhold).
          </li>
          <li>
            Paste the Claude Desktop JSON or Codex CLI TOML configuration snippet from{' '}
            <code className="font-mono text-[11px] bg-[#f3ede3] px-1.5 py-0.5 rounded">/mcp</code>, replacing{' '}
            <code className="font-mono text-[11px] bg-[#f3ede3] px-1.5 py-0.5 rounded">&lt;PASTE_YOUR_GENERATED_TOKEN&gt;</code>{' '}
            with your one-time token, then restart your MCP client.
          </li>
        </ol>
        <pre className="p-3 rounded-xl bg-stone-900 text-stone-100 text-xs font-mono overflow-x-auto">
          <code>cd mcp-server &amp;&amp; npm install &amp;&amp; npm run build</code>
        </pre>
      </div>
    </div>
  );
}
