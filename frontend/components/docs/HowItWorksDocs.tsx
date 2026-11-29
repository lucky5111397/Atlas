'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileSearch,
  Layers,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Workflow
} from 'lucide-react';
import {
  DocCallout,
  DocCodeBlock,
  DocEndpointRow,
  DocSectionHeader
} from './DocsPrimitives';

interface NavSectionItem {
  id: string;
  label: string;
}

interface NavGroup {
  group: string;
  items: NavSectionItem[];
}

const DOC_NAV_GROUPS: readonly NavGroup[] = [
  {
    group: 'Getting Started',
    items: [
      { id: 'overview', label: 'Overview' },
      { id: 'architecture', label: 'System Architecture' },
      { id: 'quickstart', label: '4-Step Lifecycle' }
    ]
  },
  {
    group: 'Markets & Execution',
    items: [
      { id: 'execution-modes', label: 'Execution Modes' },
      { id: 'market-telemetry', label: 'Live Market Feeds' },
      { id: 'local-book', label: 'Local Matching Engine' }
    ]
  },
  {
    group: 'Rules, Vault & Audit',
    items: [
      { id: 'rule-engine', label: 'Autonomous Rule Engine' },
      { id: 'agent-vault', label: 'AgentVault Guardrails' },
      { id: 'audit-trail', label: 'Audit & Hedera HCS' }
    ]
  },
  {
    group: 'Developer Reference',
    items: [
      { id: 'mcp-integration', label: 'MCP Server Integration' },
      { id: 'api-reference', label: 'HTTP & WS Reference' }
    ]
  }
];

const ALL_NAV_ITEMS: readonly NavSectionItem[] = DOC_NAV_GROUPS.flatMap((g) => g.items);

const AGENT_CONFIG_SNIPPET = `{
  "id": "eth-dip-accumulator",
  "name": "ETH Dip Guarded Buyer",
  "assetPair": "ETH/USDC",
  "action": "BUY",
  "trigger": {
    "asset": "ETH/USDC",
    "type": "PRICE_BELOW",
    "targetPrice": 2480
  },
  "tradeAmount": 0.25,
  "spendingCap": {
    "maxPerTradeSpend": 750,
    "maxTotalSpend": 3000,
    "currentTotalSpend": 0
  },
  "approvalThreshold": {
    "thresholdAmount": 500
  },
  "executionMode": "PAPER",
  "active": false
}`;

const SOLIDITY_GUARD_SNIPPET = `// contracts/src/AgentVault.sol
function executeTrade(
    uint256 amount,
    uint256 price,
    address recipient,
    bytes calldata data
) external onlyAgentOrOwner onlyActive nonReentrant returns (bool executed, uint256 tradeId) {
    emit TradeAttempted(msg.sender, amount, price, block.timestamp);

    if (address(this).balance < amount) {
        emit TradeRejected("Insufficient vault escrow balance", amount, price, block.timestamp);
        return (false, 0);
    }
    if (amount > maxPerTradeSpend) {
        emit TradeRejected("Exceeds max per-trade spend cap", amount, price, block.timestamp);
        return (false, 0);
    }
    if (totalSpent + amount > maxTotalSpend) {
        emit TradeRejected("Exceeds lifetime total spend cap", amount, price, block.timestamp);
        return (false, 0);
    }

    // Above approvalThreshold -> queue for owner sign-off instead of executing
    if (amount > approvalThreshold) {
        uint256 id = nextTradeId++;
        pendingTrades[id] = PendingTrade({
            id: id, amount: amount, price: price,
            recipient: recipient, data: data,
            executed: false, rejected: false, createdAt: block.timestamp
        });
        emit TradePendingApproval(id, amount, price, recipient, block.timestamp);
        return (false, id);
    }

    totalSpent += amount;
    (bool success, ) = recipient.call{value: amount}(data);
    if (!success) revert TransferFailed();

    emit TradeExecuted(0, amount, price, recipient, block.timestamp);
    return (true, 0);
}`;

const PAPER_PREVIEW_SNIPPET = `# 1. Preview against live Backpack / Binance market quotes (60s TTL)
curl -X POST http://localhost:3001/api/paper/preview \\
  -H "Authorization: Bearer <TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{ "symbol": "ETH/USDC", "side": "BUY", "quantity": 0.25 }'

# 2. Confirm and execute once using previewId + idempotencyKey
curl -X POST http://localhost:3001/api/paper/execute \\
  -H "Authorization: Bearer <TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "previewId": "<PREVIEW_ID_FROM_STEP_1>",
    "idempotencyKey": "order-2026-11-29-001"
  }'`;

const MCP_SNIPPET = `{
  "mcpServers": {
    "atlas": {
      "command": "node",
      "args": ["/path/to/Atlas/mcp-server/dist/index.js"],
      "env": {
        "ATLAS_BASE_URL": "http://localhost:3001",
        "ATLAS_MCP_TOKEN": "<PASTE_YOUR_GENERATED_TOKEN>"
      }
    }
  }
}`;

const ARCHITECTURE_DIAGRAM = `+-----------------------------------------------------------------------------------+
|  1. CLIENT & AGENT INTERFACES                                                     |
|                                                                                   |
|  Next.js App (/markets, /terminal, /vault, /mcp, /how-it-works)                  |
|  External MCP Clients (Claude Desktop, Codex CLI -> mcp-server stdio)             |
+-----------------------------------------+-----------------------------------------+
                                          |
                 Firebase ID Tokens / Scoped MCP Bearer Tokens + WebSocket
                                          v
+-----------------------------------------------------------------------------------+
|  2. AGENT RUNNER SERVICE  (agent-runner :3001)                                    |
|                                                                                   |
|  +-----------------------+    +----------------------+    +---------------------+ |
|  | MarketQuoteService    |    | RuleEngine           |    | MatchingEngine      | |
|  | Backpack API primary  |--->| Per-user strategies  |--->| In-memory ETH/USDC  | |
|  | Binance API fallback  |    | 5s cooldown & locks  |    | Price-Time FIFO     | |
|  +-----------------------+    +----------+-----------+    +----------+----------+ |
|                                          |                           |            |
|  +-----------------------+    +----------v-----------+    +----------v----------+ |
|  | AI Strategy & Drafts  |    | Paper Trade Store    |    | Append-Only Audit   | |
|  | active: false default |    | 60s Preview + Idemp. |    | correlationId logs  | |
|  +-----------------------+    +----------------------+    +---------------------+ |
+-----------------------------------------+-----------------------------------------+
                                          |
                          EVM Calls (viem) + Consensus Logs
                                          v
+-----------------------------------------------------------------------------------+
|  3. ON-CHAIN GUARDRAILS & AUDIT LAYER                                             |
|                                                                                   |
|  AgentVault.sol (maxPerTradeSpend, maxTotalSpend, approvalThreshold, killSwitch)  |
|  Hedera HCS Topic Logger (consensus timestamp + HashScan verification links)      |
+-----------------------------------------------------------------------------------+`;

export const HowItWorksDocs: React.FC = () => {
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [activeId, setActiveId] = useState<string>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const filteredGroups = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return DOC_NAV_GROUPS;
    return DOC_NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          group.group.toLowerCase().includes(q)
      )
    })).filter((group) => group.items.length > 0);
  }, [sidebarQuery]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return;

    const elements = ALL_NAV_ITEMS.map((item) => document.getElementById(item.id)).filter(
      (el): el is HTMLElement => Boolean(el)
    );
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0 && visible[0].target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      {
        rootMargin: '-110px 0px -65% 0px',
        threshold: [0, 0.25]
      }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const renderNavTree = (onSelect?: () => void) => (
    <div className="space-y-5">
      <div className="relative">
        <Search
          aria-hidden="true"
          className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        />
        <input
          type="search"
          value={sidebarQuery}
          onChange={(e) => setSidebarQuery(e.target.value)}
          placeholder="Filter sections..."
          aria-label="Filter documentation sections"
          className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#fffdf9] border border-[#e4ddd0] text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-[#6EA274]"
        />
      </div>

      <nav aria-label="Documentation Navigation" className="space-y-5">
        {filteredGroups.map((group) => (
          <div key={group.group} className="space-y-1.5">
            <div className="px-2.5 text-[10px] font-mono font-semibold uppercase tracking-[0.16em] text-stone-400">
              {group.group}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = activeId === item.id;
                return (
                  <li key={item.id}>
                    <a
                      href={`#${item.id}`}
                      onClick={() => {
                        setActiveId(item.id);
                        onSelect?.();
                      }}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition-colors ${
                        isActive
                          ? 'bg-[#EFF5EE] text-[#28532c] font-medium border border-[#6EA274]/35'
                          : 'text-stone-600 hover:text-stone-950 hover:bg-[#f3ede3]/70 border border-transparent'
                      }`}
                    >
                      <span>{item.label}</span>
                      {isActive && (
                        <ChevronRight aria-hidden="true" className="w-3.5 h-3.5 text-[#3B6B40]" />
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {filteredGroups.length === 0 && (
          <p className="px-2.5 text-xs text-stone-400">No matching sections.</p>
        )}
      </nav>
    </div>
  );

  return (
    <div className="max-w-[1440px] mx-auto font-sans">
      {/* Mobile Documentation Navigation Drawer */}
      <div className="lg:hidden mb-4">
        <button
          type="button"
          onClick={() => setMobileNavOpen((prev) => !prev)}
          aria-expanded={mobileNavOpen}
          className="w-full flex items-center justify-between px-4 py-3 rounded-2xl bg-[#fffdf9] border border-[#e4ddd0] text-sm font-medium text-stone-900 shadow-sm"
        >
          <span className="inline-flex items-center gap-2">
            <BookOpen aria-hidden="true" className="w-4 h-4 text-[#3B6B40]" />
            <span>Documentation Menu</span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`w-4 h-4 text-stone-500 transition-transform ${
              mobileNavOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {mobileNavOpen && (
          <div className="mt-2 p-4 rounded-2xl bg-[#fffdf9] border border-[#e4ddd0] shadow-sm">
            {renderNavTree(() => setMobileNavOpen(false))}
          </div>
        )}
      </div>

      <div className="flex flex-col lg:flex-row gap-8 items-start">
        {/* Left Fixed/Sticky Documentation Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 sticky top-24 space-y-6">
          <div className="rounded-2xl bg-[#fffdf9] border border-[#e4ddd0] p-4 shadow-sm">
            {renderNavTree()}
          </div>

          <div className="rounded-2xl bg-[#f3faf2] border border-[#cde8c9] p-4 space-y-2.5">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#3B6B40]">
              Workspace Routes
            </div>
            <div className="flex flex-col gap-1.5 text-xs font-medium">
              <Link
                href="/markets"
                className="inline-flex items-center justify-between text-stone-700 hover:text-[#28532c] transition-colors"
              >
                <span>Market Screener</span>
                <span className="font-mono text-[10px] text-stone-400">/markets</span>
              </Link>
              <Link
                href="/terminal"
                className="inline-flex items-center justify-between text-stone-700 hover:text-[#28532c] transition-colors"
              >
                <span>Execution Terminal</span>
                <span className="font-mono text-[10px] text-stone-400">/terminal</span>
              </Link>
              <Link
                href="/vault"
                className="inline-flex items-center justify-between text-stone-700 hover:text-[#28532c] transition-colors"
              >
                <span>Escrow Vault</span>
                <span className="font-mono text-[10px] text-stone-400">/vault</span>
              </Link>
              <Link
                href="/mcp"
                className="inline-flex items-center justify-between text-stone-700 hover:text-[#28532c] transition-colors"
              >
                <span>MCP Console</span>
                <span className="font-mono text-[10px] text-stone-400">/mcp</span>
              </Link>
            </div>
          </div>
        </aside>

        {/* Center Documentation Article */}
        <article className="min-w-0 flex-1 bg-[#fffdf9] border border-[#e4ddd0] rounded-[24px] p-6 sm:p-10 lg:p-12 shadow-sm space-y-14">
          {/* Document Hero / Title Header */}
          <header className="space-y-5 pb-8 border-b border-[#e4ddd0]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
              <Link href="/" className="hover:text-stone-900 transition-colors">
                Atlas
              </Link>
              <span>/</span>
              <span>Docs</span>
              <span>/</span>
              <span className="text-stone-900 font-medium">How It Works</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EFF5EE] border border-[#6EA274]/40 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#3B6B40]">
                <BookOpen aria-hidden="true" className="w-3 h-3" />
                <span>Protocol Documentation</span>
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#faf6ef] border border-[#e4ddd0] font-mono text-[10px] text-stone-500">
                Non-Custodial · Paper + Local Book + EVM Vault
              </span>
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.035em] leading-[1.08] text-stone-950">
                How Atlas Works
              </h1>
              <p className="text-sm sm:text-base text-stone-600 leading-relaxed max-w-3xl">
                Atlas combines real-time market telemetry, an autonomous rule-evaluation engine, a deterministic ETH/USDC local order book, simulated paper trading, and on-chain Solidity vault guardrails into a single execution architecture.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              {[
                { label: 'Quote Feeds', value: 'Backpack + Binance' },
                { label: 'Rule Engine', value: '5s Cooldown Guard' },
                { label: 'Vault Contract', value: 'AgentVault.sol' },
                { label: 'Agent Access', value: '18 Scoped MCP Tools' }
              ].map((meta) => (
                <div
                  key={meta.label}
                  className="rounded-xl bg-[#faf6ef] border border-[#e4ddd0] px-3.5 py-2.5 space-y-0.5"
                >
                  <div className="font-mono text-[10px] uppercase tracking-wider text-stone-400">
                    {meta.label}
                  </div>
                  <div className="text-xs sm:text-[13px] font-semibold text-stone-900">
                    {meta.value}
                  </div>
                </div>
              ))}
            </div>
          </header>

          {/* SECTION 1: Overview */}
          <section className="space-y-5">
            <DocSectionHeader
              id="overview"
              eyebrow="01 · Getting Started"
              title="Overview"
              subtitle="Why Atlas separates signal generation from capital guardrails, and how humans keep ultimate custody and veto power."
            />

            <p className="text-sm sm:text-[15px] text-stone-700 leading-relaxed">
              Autonomous trading agents fail when an AI model or script holds unconstrained signing authority over user funds. Atlas solves this by forcing every automated or manual order through explicit policy boundaries before settlement occurs.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-2xl bg-[#faf6ef] border border-[#e4ddd0] p-4 space-y-2">
                <div className="w-8 h-8 rounded-lg bg-[#EFF5EE] border border-[#6EA274]/40 flex items-center justify-center text-[#3B6B40]">
                  <Activity className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-stone-900">1. Live Price Discovery</h3>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Streams live spot prices, 24h deltas, klines, and L2 orderbook depth from Backpack with automatic Binance fallback.
                </p>
              </div>

              <div className="rounded-2xl bg-[#faf6ef] border border-[#e4ddd0] p-4 space-y-2">
                <div className="w-8 h-8 rounded-lg bg-[#fef2e4] border border-[#efd8bd] flex items-center justify-center text-[#c2542d]">
                  <Workflow className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-stone-900">2. Deterministic Rules</h3>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Evaluates JSON strategy rules (<code className="font-mono text-[11px]">PRICE_BELOW</code> / <code className="font-mono text-[11px]">PRICE_ABOVE</code>) with per-strategy cooldowns and in-flight locks.
                </p>
              </div>

              <div className="rounded-2xl bg-[#faf6ef] border border-[#e4ddd0] p-4 space-y-2">
                <div className="w-8 h-8 rounded-lg bg-[#EFF5EE] border border-[#6EA274]/40 flex items-center justify-center text-[#3B6B40]">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-stone-900">3. Hard Guardrails</h3>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Enforces per-trade caps, cumulative spend ceilings, human approval gates, and a one-click <code className="font-mono text-[11px]">killSwitch()</code>.
                </p>
              </div>
            </div>

            <DocCallout variant="security" title="Auth & Access Boundary">
              Public routes (<code className="font-mono text-[11px]">/</code> and{' '}
              <code className="font-mono text-[11px]">/how-it-works</code>) are readable without signing in. Workspace routes (<code className="font-mono text-[11px]">/markets</code>,{' '}
              <code className="font-mono text-[11px]">/terminal</code>,{' '}
              <code className="font-mono text-[11px]">/vault</code>,{' '}
              <code className="font-mono text-[11px]">/mcp</code>) are gated by Firebase Google authentication and isolate every user&apos;s strategies, paper portfolio, and orders by UID.
            </DocCallout>
          </section>

          {/* SECTION 2: System Architecture */}
          <section className="space-y-5">
            <DocSectionHeader
              id="architecture"
              eyebrow="02 · Getting Started"
              title="System Architecture"
              subtitle="Three decoupled layers connect the Next.js workspace and MCP clients to the Node.js runner and EVM settlement contracts."
            />

            <DocCodeBlock
              language="text"
              filename="atlas-architecture.txt"
              code={ARCHITECTURE_DIAGRAM}
            />

            <div className="overflow-x-auto rounded-xl border border-[#e4ddd0]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#f3ede3]/70 text-[11px] font-mono uppercase tracking-wider text-stone-600">
                  <tr>
                    <th className="py-2.5 px-3">Layer / Directory</th>
                    <th className="py-2.5 px-3">Stack</th>
                    <th className="py-2.5 px-3">Primary Responsibilities</th>
                  </tr>
                </thead>
                <tbody className="text-xs text-stone-700">
                  <tr className="border-t border-[#e4ddd0]">
                    <td className="py-3 px-3 font-mono font-semibold text-stone-900">frontend/</td>
                    <td className="py-3 px-3">Next.js 14, Tailwind, TradingView Charts, Firebase Auth, Solana &amp; EVM</td>
                    <td className="py-3 px-3">Market screener, pro L2 terminal, no-code rule builder, vault &amp; paper ledger, MCP token manager.</td>
                  </tr>
                  <tr className="border-t border-[#e4ddd0]">
                    <td className="py-3 px-3 font-mono font-semibold text-stone-900">agent-runner/</td>
                    <td className="py-3 px-3">Express, WebSocket (<code className="font-mono text-[11px]">ws</code>), <code className="font-mono text-[11px]">viem</code>, MongoDB</td>
                    <td className="py-3 px-3">Quote aggregator, <code className="font-mono text-[11px]">RuleEngine</code>, <code className="font-mono text-[11px]">MatchingEngine</code>, preview/execute API, AI draft endpoint, HCS audit logging.</td>
                  </tr>
                  <tr className="border-t border-[#e4ddd0]">
                    <td className="py-3 px-3 font-mono font-semibold text-stone-900">contracts/</td>
                    <td className="py-3 px-3">Solidity ^0.8.20, Foundry</td>
                    <td className="py-3 px-3"><code className="font-mono text-[11px]">AgentVault.sol</code> escrow contract holding funds and enforcing caps, approvals, and kill-switch refunds.</td>
                  </tr>
                  <tr className="border-t border-[#e4ddd0]">
                    <td className="py-3 px-3 font-mono font-semibold text-stone-900">mcp-server/</td>
                    <td className="py-3 px-3">TypeScript MCP SDK (stdio)</td>
                    <td className="py-3 px-3">Exposes 18 permission-scoped tools to Claude Desktop, Codex CLI, or any stdio MCP client.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* SECTION 3: 4-Step Lifecycle */}
          <section className="space-y-5">
            <DocSectionHeader
              id="quickstart"
              eyebrow="03 · Getting Started"
              title="4-Step Execution Lifecycle"
              subtitle="How a trade travels from initial sign-in and strategy configuration to verified execution."
            />

            <ol className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                {
                  step: 'STEP 01',
                  title: 'Authenticate & Connect',
                  body: 'Click "Get started" in the navbar to sign in with Google via Firebase. Your UID scopes all strategies, paper balances, audit trails, and MCP tokens. Optionally connect a Solana or EVM wallet on /vault.'
                },
                {
                  step: 'STEP 02',
                  title: 'Inspect Live Markets',
                  body: 'Browse pairs on /markets or open /terminal for real-time TradingView candlesticks, L2 bid/ask orderbook depth, and live Backpack/Binance quotes.'
                },
                {
                  step: 'STEP 03',
                  title: 'Define Guardrails & Rules',
                  body: 'Open Strategy Rules in /terminal (or use the AI Strategy Draft modal) to configure trigger price, trade size, maxPerTradeSpend, maxTotalSpend, and approvalThreshold. AI-generated rules always default to active: false.'
                },
                {
                  step: 'STEP 04',
                  title: 'Execute, Approve, or Kill',
                  body: 'Orders below threshold execute cleanly within cap bounds. Trades exceeding approvalThreshold pause as PENDING_APPROVAL until you approve or reject them, and killSwitch() halts everything immediately.'
                }
              ].map((item) => (
                <li
                  key={item.step}
                  className="rounded-2xl bg-[#faf6ef] border border-[#e4ddd0] p-5 space-y-2"
                >
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#c2542d]">
                    {item.step}
                  </div>
                  <h3 className="text-base font-semibold text-stone-900">{item.title}</h3>
                  <p className="text-xs sm:text-[13px] text-stone-600 leading-relaxed">
                    {item.body}
                  </p>
                </li>
              ))}
            </ol>
          </section>

          {/* SECTION 4: Execution Modes */}
          <section className="space-y-5">
            <DocSectionHeader
              id="execution-modes"
              eyebrow="04 · Markets & Execution"
              title="Execution Modes"
              subtitle="Atlas supports three cleanly isolated execution environments depending on whether you are simulating, matching locally, or settling on-chain."
            />

            <div className="overflow-x-auto rounded-xl border border-[#e4ddd0]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#f3ede3]/70 text-[11px] font-mono uppercase tracking-wider text-stone-600">
                  <tr>
                    <th className="py-2.5 px-3">Mode</th>
                    <th className="py-2.5 px-3">Pricing &amp; Matching</th>
                    <th className="py-2.5 px-3">Settlement Ledger</th>
                    <th className="py-2.5 px-3">Safety Enforcements</th>
                  </tr>
                </thead>
                <tbody className="text-xs text-stone-700">
                  <tr className="border-t border-[#e4ddd0]">
                    <td className="py-3 px-3 font-mono font-semibold text-[#28532c]">PAPER</td>
                    <td className="py-3 px-3">Live Backpack / Binance spot quotes (no synthetic prices)</td>
                    <td className="py-3 px-3">Per-user USD cash + positions in MongoDB</td>
                    <td className="py-3 px-3">60s preview TTL, single-use <code className="font-mono text-[11px]">previewId</code>, mandatory <code className="font-mono text-[11px]">idempotencyKey</code></td>
                  </tr>
                  <tr className="border-t border-[#e4ddd0]">
                    <td className="py-3 px-3 font-mono font-semibold text-amber-900">LOCAL_BOOK</td>
                    <td className="py-3 px-3">In-memory <code className="font-mono text-[11px]">ETH/USDC</code> FIFO order book</td>
                    <td className="py-3 px-3">Local matching engine resting orders &amp; fills</td>
                    <td className="py-3 px-3">Two-step preview/execute, strict user ownership check on cancel</td>
                  </tr>
                  <tr className="border-t border-[#e4ddd0]">
                    <td className="py-3 px-3 font-mono font-semibold text-[#c2542d]">VAULT</td>
                    <td className="py-3 px-3">RuleEngine triggers + on-chain price input</td>
                    <td className="py-3 px-3"><code className="font-mono text-[11px]">AgentVault.sol</code> EVM escrow contract</td>
                    <td className="py-3 px-3"><code className="font-mono text-[11px]">maxPerTradeSpend</code>, <code className="font-mono text-[11px]">maxTotalSpend</code>, <code className="font-mono text-[11px]">approvalThreshold</code>, <code className="font-mono text-[11px]">killSwitch()</code></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <DocCodeBlock
              language="bash"
              filename="two-step-paper-execution.sh"
              code={PAPER_PREVIEW_SNIPPET}
            />
          </section>

          {/* SECTION 5: Live Market Telemetry */}
          <section className="space-y-5">
            <DocSectionHeader
              id="market-telemetry"
              eyebrow="05 · Markets & Execution"
              title="Live Market Feeds"
              subtitle="How MarketQuoteService retrieves verified real-time quotes without falling back to fake or stale synthetic prices."
            />

            <p className="text-sm sm:text-[15px] text-stone-700 leading-relaxed">
              The backend <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">MarketQuoteService</code> normalizes pairs into <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">BASE/USDC</code> format and routes native pairs (such as <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">ETH_USDC</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">BTC_USDC</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">SOL_USDC</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">SUI_USDC</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">RENDER_USDC</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">JUP_USDC</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">LINK_USDC</code>, and <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">UNI_USDC</code>) to Backpack Exchange first, failing over to Binance spot REST feeds when needed.
            </p>

            <DocCallout variant="warning" title="Fail-Closed Quote Integrity (503 QUOTE_UNAVAILABLE)">
              If neither Backpack nor Binance responds within the 5-second timeout window, paper quote previews and executions abort cleanly with <code className="font-mono text-[11px]">503 QUOTE_UNAVAILABLE</code>. Atlas never executes a paper trade against invented or hardcoded prices.
            </DocCallout>
          </section>

          {/* SECTION 6: Local Matching Engine */}
          <section className="space-y-5">
            <DocSectionHeader
              id="local-book"
              eyebrow="06 · Markets & Execution"
              title="Local Order Book Matching Engine"
              subtitle="A self-contained TypeScript ETH/USDC matching engine with price-time FIFO priority and WebSocket depth streaming."
            />

            <p className="text-sm sm:text-[15px] text-stone-700 leading-relaxed">
              Inside <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">agent-runner/src/orderbook/matchingEngine.ts</code>, Atlas runs an in-memory <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">MatchingEngine</code> specifically for <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">ETH/USDC</code>. It maintains sorted price-level maps for <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">bids</code> (highest price first) and <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">asks</code> (lowest price first) with FIFO ordering at every tick level.
            </p>

            <ul className="space-y-2.5 text-xs sm:text-[13px] text-stone-700 list-disc list-inside">
              <li>
                <strong>Pre-seeded liquidity:</strong> Boots with realistic bid/ask levels around the initial reference price so depth charts and spread metrics populate immediately.
              </li>
              <li>
                <strong>Order types:</strong> Supports both <code className="font-mono text-[11px]">LIMIT</code> (rests unfilled quantity on the book) and <code className="font-mono text-[11px]">MARKET</code> (sweeps resting opposite liquidity) orders.
              </li>
              <li>
                <strong>Live broadcast:</strong> Emits executed fills and updated depth snapshots over WebSocket so the terminal order book and markers refresh in real time.
              </li>
            </ul>
          </section>

          {/* SECTION 7: Rule Engine */}
          <section className="space-y-5">
            <DocSectionHeader
              id="rule-engine"
              eyebrow="07 · Rules, Vault & Audit"
              title="Autonomous Rule Engine & AI Drafting"
              subtitle="How strategies are structured, drafted safely with AI, and evaluated on incoming price ticks."
            />

            <p className="text-sm sm:text-[15px] text-stone-700 leading-relaxed">
              Each authenticated user can save multiple isolated strategies. On every price tick, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">RuleEngine</code> checks each active strategy&apos;s trigger condition (<code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">PRICE_BELOW</code> or <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">PRICE_ABOVE</code>), enforces a 5,000 ms cooldown (<code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">cooldownMs = 5000</code>) plus an <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">inFlightKeys</code> lock to prevent duplicate fills during volatile ticks, and routes execution according to <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">executionMode</code>.
            </p>

            <DocCodeBlock
              language="json"
              filename="AgentConfig.json"
              code={AGENT_CONFIG_SNIPPET}
            />

            <DocCallout variant="note" title="AI Strategy Drafting Defaults to Inactive">
              Calling <code className="font-mono text-[11px]">POST /api/ai/strategy-draft</code> (or the MCP <code className="font-mono text-[11px]">draft_strategy</code> tool) converts natural-language prompts into a validated <code className="font-mono text-[11px]">AgentConfig</code> payload—always pinned to <code className="font-mono text-[11px]">&quot;active&quot;: false</code> until you explicitly review and resume it.
            </DocCallout>
          </section>

          {/* SECTION 8: AgentVault Smart Contract */}
          <section className="space-y-5">
            <DocSectionHeader
              id="agent-vault"
              eyebrow="08 · Rules, Vault & Audit"
              title="AgentVault.sol Guardrails"
              subtitle="On-chain spending caps, human approval queues, and instant kill-switch escrow refund enforced in Solidity."
            />

            <p className="text-sm sm:text-[15px] text-stone-700 leading-relaxed">
              In <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">VAULT</code> mode, funds sit in <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">contracts/src/AgentVault.sol</code>. Only the designated <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">agent</code> or <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">owner</code> may invoke <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">executeTrade</code>, and only the <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">owner</code> can update caps, approve pending trades, reject pending trades, or trigger the kill switch.
            </p>

            <DocCodeBlock
              language="solidity"
              filename="contracts/src/AgentVault.sol"
              code={SOLIDITY_GUARD_SNIPPET}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-2xl bg-[#faf6ef] border border-[#e4ddd0] p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                  <Lock className="w-4 h-4 text-[#3B6B40]" />
                  <span>Approval Threshold Gate</span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Any trade where <code className="font-mono text-[11px]">amount &gt; approvalThreshold</code> is stored in <code className="font-mono text-[11px]">pendingTrades</code> and emits <code className="font-mono text-[11px]">TradePendingApproval</code>. Funds remain locked until the owner calls <code className="font-mono text-[11px]">approveTrade(tradeId)</code> or <code className="font-mono text-[11px]">rejectTrade(tradeId, reason)</code>.
                </p>
              </div>

              <div className="rounded-2xl bg-[#fef6ec] border border-[#edd0aa] p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#8c361a]">
                  <ShieldAlert className="w-4 h-4 text-[#c2542d]" />
                  <span>Emergency Kill Switch</span>
                </div>
                <p className="text-xs text-stone-700 leading-relaxed">
                  Calling <code className="font-mono text-[11px]">killSwitch()</code> sets <code className="font-mono text-[11px]">isKilled = true</code>, permanently blocks further <code className="font-mono text-[11px]">onlyActive</code> calls, emits <code className="font-mono text-[11px]">KillSwitchTriggered</code>, and sweeps 100% of remaining vault balance back to <code className="font-mono text-[11px]">owner</code>.
                </p>
              </div>
            </div>
          </section>

          {/* SECTION 9: Audit & Hedera HCS */}
          <section className="space-y-5">
            <DocSectionHeader
              id="audit-trail"
              eyebrow="09 · Rules, Vault & Audit"
              title="Audit Trail & Hedera HCS Logging"
              subtitle="Correlated execution history pairing off-chain cash/position deltas with consensus-timestamped Hedera audit logs."
            />

            <p className="text-sm sm:text-[15px] text-stone-700 leading-relaxed">
              Every preview, confirmation, fill, rejection, and kill-switch event receives a <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">correlationId</code> and is persisted in an append-only audit collection queried via <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">/api/audit/events</code> and <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">/api/audit/trades/:id</code>. In parallel, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">logTradeToHederaHCS</code> formats consensus-timestamped records targeting the configured Hedera Consensus Service topic with direct HashScan explorer URLs.
            </p>
          </section>

          {/* SECTION 10: MCP Integration */}
          <section className="space-y-5">
            <DocSectionHeader
              id="mcp-integration"
              eyebrow="10 · Developer Reference"
              title="Model Context Protocol (MCP) Server"
              subtitle="Connect Claude Desktop, Codex CLI, or any stdio MCP client with fine-grained, user-scoped read and write permissions."
            />

            <p className="text-sm sm:text-[15px] text-stone-700 leading-relaxed">
              Generate a one-time scoped token on{' '}
              <Link href="/mcp" className="text-[#2D8653] underline underline-offset-4 font-medium">
                /mcp
              </Link>{' '}
              selecting from 8 granular permission scopes (<code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">read:strategies</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">read:orders</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">read:portfolio</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">read:market</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">read:audit</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">write:paper</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">write:strategies</code>, <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">write:orders</code>). MCP tools operate strictly on simulated <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">PAPER</code> and <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">LOCAL_BOOK</code> state—they never touch live exchange keys or on-chain <code className="font-mono text-xs bg-[#f3ede3] px-1.5 py-0.5 rounded">AgentVault</code> signers.
            </p>

            <DocCodeBlock
              language="json"
              filename="claude_desktop_config.json"
              code={MCP_SNIPPET}
            />
          </section>

          {/* SECTION 11: API & WS Reference */}
          <section className="space-y-5">
            <DocSectionHeader
              id="api-reference"
              eyebrow="11 · Developer Reference"
              title="Core HTTP & WebSocket Reference"
              subtitle="Key endpoints exposed by agent-runner (:3001) powering the UI and MCP client."
            />

            <div className="overflow-x-auto rounded-xl border border-[#e4ddd0]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#f3ede3]/70 text-[11px] font-mono uppercase tracking-wider text-stone-600">
                  <tr>
                    <th className="py-2.5 px-3">Method</th>
                    <th className="py-2.5 px-3">Endpoint</th>
                    <th className="py-2.5 px-3">Auth / Scope</th>
                    <th className="py-2.5 px-3">Description</th>
                  </tr>
                </thead>
                <tbody>
                  <DocEndpointRow
                    method="GET"
                    path="/api/health"
                    auth="Public"
                    summary="Service liveness probe and subsystem readiness check."
                  />
                  <DocEndpointRow
                    method="GET"
                    path="/api/market/quote"
                    auth="read:market"
                    summary="Returns live Backpack / Binance spot quote for normalized BASE/USDC pairs."
                  />
                  <DocEndpointRow
                    method="GET"
                    path="/api/strategies"
                    auth="read:strategies"
                    summary="Lists all saved strategies for the authenticated user."
                  />
                  <DocEndpointRow
                    method="POST"
                    path="/api/ai/strategy-draft"
                    auth="read/write:strategies"
                    summary="Generates an inactive (active: false) strategy rule draft from natural language."
                  />
                  <DocEndpointRow
                    method="POST"
                    path="/api/paper/preview"
                    auth="read:portfolio"
                    summary="Creates a 60-second PAPER order preview returning previewId and quoted price."
                  />
                  <DocEndpointRow
                    method="POST"
                    path="/api/paper/execute"
                    auth="write:paper"
                    summary="Executes a confirmed previewId once using a required idempotencyKey."
                  />
                  <DocEndpointRow
                    method="GET"
                    path="/api/orderbook"
                    auth="read:market / read:orders"
                    summary="Fetches current ETH/USDC bids, asks, spread, and recent local matching fills."
                  />
                  <DocEndpointRow
                    method="POST"
                    path="/api/orderbook/preview"
                    auth="read:orders"
                    summary="Dry-runs a LOCAL_BOOK limit or market order prior to explicit confirmation."
                  />
                  <DocEndpointRow
                    method="POST"
                    path="/api/orderbook/execute"
                    auth="write:orders"
                    summary="Submits a confirmed LOCAL_BOOK previewId to the ETH/USDC MatchingEngine."
                  />
                  <DocEndpointRow
                    method="POST"
                    path="/api/trade/approve"
                    auth="Firebase UID"
                    summary="Approves a vault PendingTrade that exceeded approvalThreshold."
                  />
                  <DocEndpointRow
                    method="POST"
                    path="/api/kill-switch"
                    auth="Firebase UID"
                    summary="Triggers emergency halt across user strategies and AgentVault escrow."
                  />
                  <DocEndpointRow
                    method="GET"
                    path="/api/audit/events"
                    auth="read:audit"
                    summary="Paginates correlated audit events with mode, symbol, and outcome filters."
                  />
                </tbody>
              </table>
            </div>
          </section>

          {/* Bottom Navigation Cards */}
          <footer className="pt-8 border-t border-[#e4ddd0] grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Link
              href="/markets"
              className="group rounded-2xl bg-[#faf6ef] hover:bg-[#f3ede3] border border-[#e4ddd0] p-4 transition-colors space-y-1.5"
            >
              <div className="flex items-center justify-between text-xs font-mono text-stone-500">
                <span>EXPLORE</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </div>
              <div className="text-sm font-semibold text-stone-900">Market Screener</div>
              <p className="text-xs text-stone-600">Inspect live Backpack &amp; Binance spot pairs.</p>
            </Link>

            <Link
              href="/terminal"
              className="group rounded-2xl bg-[#f3faf2] hover:bg-[#e8f5e6] border border-[#cde8c9] p-4 transition-colors space-y-1.5"
            >
              <div className="flex items-center justify-between text-xs font-mono text-[#3B6B40]">
                <span>LAUNCH</span>
                <Terminal className="w-3.5 h-3.5" />
              </div>
              <div className="text-sm font-semibold text-stone-900">Execution Terminal</div>
              <p className="text-xs text-stone-600">Charts, L2 depth, and guarded rule execution.</p>
            </Link>

            <Link
              href="/mcp"
              className="group rounded-2xl bg-[#faf6ef] hover:bg-[#f3ede3] border border-[#e4ddd0] p-4 transition-colors space-y-1.5"
            >
              <div className="flex items-center justify-between text-xs font-mono text-stone-500">
                <span>INTEGRATE</span>
                <Cpu className="w-3.5 h-3.5" />
              </div>
              <div className="text-sm font-semibold text-stone-900">MCP Console</div>
              <p className="text-xs text-stone-600">Mint scoped bearer tokens for AI agents.</p>
            </Link>
          </footer>
        </article>

        {/* Right Sticky "On This Page" Outline */}
        <aside className="hidden xl:block w-56 shrink-0 sticky top-24 space-y-5">
          <div className="rounded-2xl bg-[#fffdf9] border border-[#e4ddd0] p-4 shadow-sm space-y-3">
            <div className="flex items-center gap-1.5 text-[10px] font-mono font-semibold uppercase tracking-[0.16em] text-stone-400">
              <Layers aria-hidden="true" className="w-3.5 h-3.5" />
              <span>On This Page</span>
            </div>
            <ul className="space-y-1.5 text-xs border-l border-[#e4ddd0] pl-3">
              {ALL_NAV_ITEMS.map((item) => {
                const isActive = activeId === item.id;
                return (
                  <li key={item.id}>
                    <a
                      href={`#${item.id}`}
                      onClick={() => setActiveId(item.id)}
                      className={`block py-0.5 transition-colors ${
                        isActive
                          ? 'text-[#28532c] font-semibold'
                          : 'text-stone-500 hover:text-stone-900'
                      }`}
                    >
                      {item.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="rounded-2xl bg-[#faf6ef] border border-[#e4ddd0] p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
              <FileSearch aria-hidden="true" className="w-3.5 h-3.5 text-[#c2542d]" />
              <span>Interactive Tools</span>
            </div>
            <p className="text-[11px] text-stone-600 leading-relaxed">
              Configure strategy rules inside the Terminal or inspect correlated trade events and custody in Vault.
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Link
                href="/terminal"
                className="px-2.5 py-1 rounded-full bg-white border border-[#d5cbb9] text-[11px] font-medium text-stone-800 hover:border-[#c2542d] transition"
              >
                Open Terminal
              </Link>
              <Link
                href="/vault"
                className="px-2.5 py-1 rounded-full bg-white border border-[#d5cbb9] text-[11px] font-medium text-stone-800 hover:border-[#3B6B40] transition"
              >
                View Vault
              </Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
