'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  Coins,
  Copy,
  Download,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Wallet,
  X
} from 'lucide-react';
import { useConnection, useWallet as useSolanaWallet } from '@solana/wallet-adapter-react';
import { LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { AnimatePresence, motion } from 'framer-motion';
import { useContractEvents } from '../../hooks/useContractEvents';
import { computeLivePaperMetrics, usePaperPortfolio } from '../../hooks/usePaperPortfolio';
import { useAuth } from '../../context/AuthContext';
import { authFetch } from '../../lib/authFetch';
import {
  CRYPTO_ASSETS,
  findCryptoAsset,
  formatAssetPrice
} from '../../lib/cryptoAssets';
import { KillSwitchButton } from '../../components/KillSwitchButton';
import { SolanaConnectButton, useSolanaCluster } from '../../components/SolanaWalletProvider';
import { VaultPnlChart } from '../../components/VaultPnlChart';

const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MAINNET_USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

function formatUsdSigned(val: number): string {
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return val >= 0 ? `+$${formatted}` : `-$${formatted}`;
}

function formatUsdPlain(val: number): string {
  return `$${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export default function VaultPage() {
  const { user } = useAuth();
  const {
    agentConfig,
    killSwitchActive,
    toggleKillSwitch,
    pendingTrades,
    approveTrade,
    rejectTrade
  } = useContractEvents();
  const paper = usePaperPortfolio();

  // Solana Wallet Adapter state
  const { connection } = useConnection();
  const { publicKey, connected, disconnect, wallet: activeSolanaWallet } = useSolanaWallet();
  const { network, setNetwork } = useSolanaCluster();

  const [solBalance, setSolBalance] = useState<number>(0);
  const [splStableUsd, setSplStableUsd] = useState<number>(0);
  const [isLoadingSolanaBal, setIsLoadingSolanaBal] = useState<boolean>(false);
  const [solanaRpcWarning, setSolanaRpcWarning] = useState<string | null>(null);
  const [escrowAllocatedUsd, setEscrowAllocatedUsd] = useState<number>(0);
  const [escrowAmountInput, setEscrowAmountInput] = useState<string>('250');

  const [livePricesByBp, setLivePricesByBp] = useState<Record<string, number>>({});
  const [ledgerFilter, setLedgerFilter] = useState<'ALL' | 'AI_AGENT' | 'MANUAL' | 'REALIZED'>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [closingSymbol, setClosingSymbol] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<{
    text: string;
    tone: 'success' | 'warn' | 'error';
  } | null>(null);

  const showToast = (text: string, tone: 'success' | 'warn' | 'error' = 'success') => {
    setFeedbackToast({ text, tone });
    setTimeout(() => setFeedbackToast(null), 3200);
  };

  // Load live exchange quotes so both PnL mark-to-market & SOL->USD valuation stay accurate
  useEffect(() => {
    if (!user) return;
    let isMounted = true;

    async function loadLivePrices() {
      try {
        const res = await authFetch('/api/backpack/tickers');
        if (!res.ok || !isMounted) return;
        const json = await res.json();
        const rows = json?.tickers as Record<string, { lastPrice?: number }> | undefined;
        if (rows && isMounted) {
          const map: Record<string, number> = {};
          for (const [bp, row] of Object.entries(rows)) {
            if (typeof row?.lastPrice === 'number' && row.lastPrice > 0) {
              map[bp] = row.lastPrice;
            }
          }
          setLivePricesByBp(map);
        }
      } catch {
        // Fallback prices in CRYPTO_ASSETS used cleanly
      }
    }

    void loadLivePrices();
    const timer = setInterval(() => void loadLivePrices(), 10_000);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [user]);

  const livePriceMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const a of CRYPTO_ASSETS) {
      const p = livePricesByBp[a.bpSymbol] || a.defaultPrice;
      map[`${a.unit}/USDC`] = p;
      map[a.bpSymbol] = p;
      map[a.unit] = p;
    }
    return map;
  }, [livePricesByBp]);

  const liveSolUsdPrice = livePriceMap['SOL/USDC'] || findCryptoAsset('SOL_USDC').defaultPrice;

  // Fetch connected Solana wallet SOL + SPL stablecoin balance in USD
  const refreshSolanaBalances = useCallback(async () => {
    if (!connected || !publicKey) {
      setSolBalance(0);
      setSplStableUsd(0);
      setSolanaRpcWarning(null);
      return;
    }

    setIsLoadingSolanaBal(true);
    setSolanaRpcWarning(null);
    try {
      const lamports = await connection.getBalance(publicKey, 'confirmed');
      setSolBalance(lamports / LAMPORTS_PER_SOL);

      const tokenAccounts = await connection.getParsedTokenAccountsByOwner(publicKey, {
        programId: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
      });

      const stableMints = new Set([MAINNET_USDC_MINT, MAINNET_USDT_MINT, DEVNET_USDC_MINT]);
      let stableSum = 0;
      for (const acc of tokenAccounts.value) {
        const parsed = acc.account.data.parsed as {
          info?: { mint?: string; tokenAmount?: { uiAmount?: number | null } };
        };
        const mint = parsed?.info?.mint || '';
        const uiAmt = Number(parsed?.info?.tokenAmount?.uiAmount ?? 0);
        if (stableMints.has(mint) && Number.isFinite(uiAmt) && uiAmt > 0) {
          stableSum += uiAmt;
        }
      }
      setSplStableUsd(stableSum);
    } catch (err) {
      setSolanaRpcWarning(
        (err as Error).message || 'Solana RPC temporarily busy; retry in a moment.'
      );
    } finally {
      setIsLoadingSolanaBal(false);
    }
  }, [connected, publicKey, connection]);

  useEffect(() => {
    void refreshSolanaBalances();
  }, [refreshSolanaBalances, network]);

  // Persist user's per-wallet escrow USD deposit allocation locally while resetting to 0 whenever disconnected
  useEffect(() => {
    if (!connected || !publicKey) {
      setEscrowAllocatedUsd(0);
      return;
    }
    if (typeof window === 'undefined') return;
    const raw = window.localStorage.getItem(`atlas_sol_escrow_usd:${publicKey.toBase58()}`);
    const parsed = raw ? parseFloat(raw) : 0;
    setEscrowAllocatedUsd(Number.isFinite(parsed) && parsed >= 0 ? parsed : 0);
  }, [connected, publicKey]);

  const updateEscrowAllocation = (nextVal: number) => {
    const clean = Math.max(0, Number(nextVal.toFixed(2)));
    setEscrowAllocatedUsd(clean);
    if (typeof window !== 'undefined' && publicKey) {
      window.localStorage.setItem(`atlas_sol_escrow_usd:${publicKey.toBase58()}`, String(clean));
    }
  };

  // Strict Escrow Vault USD rule:
  // No wallet connected => $0.00 USD; Wallet connected => live Solana wallet USD + Escrow collateral USD
  const attachedWalletUsd = connected
    ? Number((solBalance * liveSolUsdPrice + splStableUsd).toFixed(2))
    : 0;
  const escrowVaultDisplayUsd = connected
    ? Number((attachedWalletUsd + escrowAllocatedUsd).toFixed(2))
    : 0;

  const handleDepositEscrowUsd = () => {
    if (!connected || !publicKey) {
      showToast('Connect a Solana wallet first to deposit into Escrow Vault', 'warn');
      return;
    }
    const amt = parseFloat(escrowAmountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast('Enter a valid USD amount to allocate', 'error');
      return;
    }
    updateEscrowAllocation(escrowAllocatedUsd + amt);
    showToast(`Allocated +${formatUsdPlain(amt)} to Solana Escrow Vault`, 'success');
  };

  const handleWithdrawEscrowUsd = () => {
    if (!connected || !publicKey) {
      showToast('Connect a Solana wallet first', 'warn');
      return;
    }
    const amt = parseFloat(escrowAmountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast('Enter a valid USD amount to withdraw', 'error');
      return;
    }
    if (amt > escrowAllocatedUsd + 1e-6) {
      showToast(
        `Cannot withdraw more than deposited Escrow allocation (${formatUsdPlain(escrowAllocatedUsd)})`,
        'error'
      );
      return;
    }
    updateEscrowAllocation(escrowAllocatedUsd - amt);
    showToast(`Withdrew ${formatUsdPlain(amt)} from Escrow back to Solana wallet`, 'warn');
  };

  const paperMetrics = useMemo(
    () => computeLivePaperMetrics(paper.portfolio, livePriceMap),
    [paper.portfolio, livePriceMap]
  );

  const profitFactor = useMemo(() => {
    let grossWin = 0;
    let grossLoss = 0;
    for (const tr of paper.portfolio.trades || []) {
      const rp = Number(tr.realizedPnlUsd) || 0;
      if (rp > 0) grossWin += rp;
      else if (rp < 0) grossLoss += Math.abs(rp);
    }
    if (grossLoss === 0) return grossWin > 0 ? '∞' : '--';
    return (grossWin / grossLoss).toFixed(2);
  }, [paper.portfolio.trades]);

  const filteredLedgerTrades = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return (paper.portfolio.trades || []).filter((tr) => {
      if (ledgerFilter === 'AI_AGENT' && tr.source !== 'AI_AGENT' && tr.source !== 'RULE_TRIGGER') {
        return false;
      }
      if (ledgerFilter === 'MANUAL' && tr.source !== 'MANUAL') return false;
      if (ledgerFilter === 'REALIZED' && Math.abs(tr.realizedPnlUsd) < 1e-6) return false;
      if (!q) return true;
      return (
        tr.symbol.toLowerCase().includes(q) ||
        tr.side.toLowerCase().includes(q) ||
        tr.source.toLowerCase().includes(q) ||
        (tr.reasoning || '').toLowerCase().includes(q)
      );
    });
  }, [paper.portfolio.trades, ledgerFilter, ledgerSearch]);

  const handleExportCsv = () => {
    const trades = paper.portfolio.trades || [];
    if (trades.length === 0) {
      showToast('No previous trades found to export', 'warn');
      return;
    }
    const csvCell = (val: unknown) => {
      const s = String(val ?? '');
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = [
      'Trade ID',
      'Timestamp (ISO)',
      'Local Time',
      'Symbol',
      'Asset',
      'Side',
      'Order Type',
      'Quantity',
      'Execution Price (USD)',
      'Notional (USD)',
      'Realized PnL (USD)',
      'Source',
      'AI Model',
      'Reasoning'
    ].join(',');
    const rows = trades.map((tr) =>
      [
        csvCell(tr.id),
        csvCell(new Date(tr.timestamp).toISOString()),
        csvCell(new Date(tr.timestamp).toLocaleString()),
        csvCell(tr.symbol),
        csvCell(tr.unit),
        csvCell(tr.side),
        csvCell(tr.orderType),
        csvCell(tr.quantity),
        csvCell(tr.price),
        csvCell(tr.notionalUsd),
        csvCell(tr.realizedPnlUsd),
        csvCell(tr.source),
        csvCell(tr.aiModel ?? ''),
        csvCell(tr.reasoning ?? '')
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `atlas-vault-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Exported ${trades.length} trade(s) to CSV`, 'success');
  };

  const handleKill = async () => {
    const res = await toggleKillSwitch(true, livePriceMap);
    if (res.ok) {
      updateEscrowAllocation(0);
      await paper.refreshPortfolio();
      showToast(
        `KILL SWITCH ON: closed ${res.closedPositionsCount ?? 0} trade(s), reset Escrow allocation`,
        'error'
      );
      return true;
    }
    showToast(res.error || 'Failed to trigger kill switch. Please retry.', 'error');
    return false;
  };

  const vaultAddress =
    publicKey?.toBase58() ||
    agentConfig?.vaultAddress ||
    'No Solana Wallet Attached';

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    showToast('Copied address to clipboard');
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="py-2 space-y-6 max-w-[1320px] mx-auto font-sans"
    >
      {/* Toast Notification */}
      <AnimatePresence>
        {feedbackToast && (
          <motion.div
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -16, scale: 0.96 }}
            className={`fixed top-16 right-6 z-50 px-4 py-2.5 rounded-xl bg-[#fffdf9] border font-mono text-xs shadow-xl flex items-center gap-2 ${
              feedbackToast.tone === 'error'
                ? 'border-rose-200 text-rose-700'
                : feedbackToast.tone === 'warn'
                ? 'border-amber-200 text-amber-700'
                : 'border-emerald-200 text-emerald-700'
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{feedbackToast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Header Band */}
      <div className="cohere-card-console p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-sm">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2">
            <span className="cohere-chip-coral !bg-emerald-50 !text-emerald-700 !border-emerald-200">
              ESCROW VAULT • TRADINGVIEW PNL • LEDGER
            </span>
            <span className="font-mono text-[11px] text-stone-500 hidden sm:inline">
              {'// SOLANA WALLET ADAPTER'}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-stone-900">
            Escrow Vault &amp; Trading PnL Overview
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 max-w-2xl">
            Attach your Solana Web3 wallet to inspect live Escrow USD custody, analyze your TradingView-style PnL curve, and audit or export your executed Trade Ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center bg-[#f3ede3] p-0.5 rounded-full border border-stone-200 text-[11px] font-mono">
            {(['devnet', 'mainnet-beta'] as const).map((net) => (
              <button
                key={net}
                type="button"
                onClick={() => setNetwork(net)}
                className={`px-2.5 py-1 rounded-full transition ${
                  network === net
                    ? 'bg-[#1c1917] text-[#fffdf9] font-semibold'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {net === 'mainnet-beta' ? 'Mainnet' : 'Devnet'}
              </button>
            ))}
          </div>

          <SolanaConnectButton />

          <Link
            href="/markets"
            className="cohere-btn-outline text-xs py-2 px-3.5 font-semibold"
          >
            <span>Markets</span>
          </Link>

          <Link
            href="/terminal"
            className="cohere-btn-outline text-xs py-2 px-3.5 font-semibold"
          >
            <span>Terminal</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>

          <KillSwitchButton onTrigger={handleKill} isKilled={killSwitchActive} />
        </div>
      </div>

      {/* ========================================================================
          SECTION 1: ESCROW VAULT (Solana Web3 Wallet USD: $0.00 when disconnected)
         ======================================================================== */}
      <section className="cohere-card-console p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-200">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#f3ede3] border border-stone-200 flex items-center justify-center">
              <Wallet className="w-4.5 h-4.5 text-[#c24127]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-stone-900 tracking-tight">
                Solana Web3 Escrow Vault
              </h2>
              <p className="text-xs text-stone-500">
                Displays live USD custody when a Solana wallet is connected; resets cleanly to{' '}
                <strong className="font-mono text-stone-800">$0.00 USD</strong> when disconnected.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {connected && publicKey ? (
              <>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>{activeSolanaWallet?.adapter.name || 'Solana Wallet'} Connected</span>
                </span>
                <button
                  type="button"
                  onClick={() => void refreshSolanaBalances()}
                  disabled={isLoadingSolanaBal}
                  title="Refresh on-chain Solana balance"
                  className="p-1.5 rounded-lg bg-[#faf6ef] hover:bg-[#f3ede3] border border-stone-200 text-stone-600 hover:text-stone-900 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSolanaBal ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => void disconnect()}
                  className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-mono font-semibold transition"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#f3ede3] border border-stone-200 text-stone-600 font-mono text-[11px]">
                No Web3 Wallet Connected • $0.00 USD
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Primary Escrow USD Balance Display */}
          <div className="lg:col-span-5 rounded-xl bg-[#faf6ef] border border-stone-200 p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase text-stone-500">
                <span>Total Escrow Vault Balance (USD)</span>
                <span className="px-1.5 py-0.5 rounded bg-white border border-stone-200 text-stone-700">
                  {network === 'mainnet-beta' ? 'SOLANA MAINNET' : 'SOLANA DEVNET'}
                </span>
              </div>
              <div
                data-testid="escrow-usd-value"
                className={`text-4xl font-bold font-mono tracking-tight tabular-nums ${
                  connected ? 'text-emerald-700' : 'text-stone-400'
                }`}
              >
                {formatUsdPlain(escrowVaultDisplayUsd)}
                <span className="text-sm font-medium ml-1.5 text-stone-500">USD</span>
              </div>
              <p className="text-xs text-stone-600">
                {connected
                  ? `On-chain Solana balance (${formatUsdPlain(attachedWalletUsd)}) + Escrow allocation (${formatUsdPlain(
                      escrowAllocatedUsd
                    )}) at live SOL = $${formatAssetPrice(liveSolUsdPrice, true)}.`
                  : 'Connect Phantom, Solflare, Backpack, or Coinbase Wallet via Solana Wallet Adapter to view your Escrow USD balance.'}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-3 border-t border-stone-200 font-mono text-xs tabular-nums">
              <div>
                <div className="text-[10px] text-stone-500">SOLANA (SOL)</div>
                <div className="font-semibold text-stone-900">
                  {connected ? `${solBalance.toFixed(4)} SOL` : '0.0000 SOL'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-stone-500">SPL USDC/USDT</div>
                <div className="font-semibold text-stone-900">
                  {connected ? formatUsdPlain(splStableUsd) : '$0.00'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-stone-500">ESCROW LOCKED</div>
                <div className="font-semibold text-stone-900">
                  {connected ? formatUsdPlain(escrowAllocatedUsd) : '$0.00'}
                </div>
              </div>
            </div>

            {solanaRpcWarning && (
              <div className="text-[11px] font-mono text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                {solanaRpcWarning}
              </div>
            )}
          </div>

          {/* Escrow Custody Controls & Attached Wallet Metadata */}
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl bg-white border border-stone-200 p-4 flex flex-col justify-between space-y-3 font-mono">
              <div className="flex items-center justify-between border-b border-stone-100 pb-2">
                <span className="text-xs font-semibold text-stone-900 uppercase flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5 text-[#c24127]" />
                  <span>Escrow USD Controls</span>
                </span>
                <span className="text-[11px] font-bold text-emerald-700">
                  {connected ? formatUsdPlain(escrowAllocatedUsd) : '$0.00 USD'}
                </span>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] text-stone-500 uppercase">Amount (USD)</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="10"
                    min="1"
                    disabled={!connected}
                    value={escrowAmountInput}
                    onChange={(e) => setEscrowAmountInput(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#faf6ef] border border-stone-200 rounded-lg text-stone-900 text-xs font-semibold focus:outline-none focus:border-[#c24127] disabled:opacity-50"
                  />
                  {['100', '500', '1000'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={!connected}
                      onClick={() => setEscrowAmountInput(preset)}
                      className="px-2 py-1.5 rounded bg-[#f3ede3] hover:bg-[#e7dfd1] text-stone-700 text-[10px] border border-stone-200 transition disabled:opacity-40"
                    >
                      ${preset}
                    </button>
                  ))}
                </div>
              </div>

              {connected ? (
                <div className="grid grid-cols-2 gap-2 pt-1 font-sans">
                  <button
                    type="button"
                    onClick={handleDepositEscrowUsd}
                    className="py-2 px-3 rounded-lg bg-[#1c1917] hover:bg-[#292524] text-[#fffdf9] text-xs font-semibold transition"
                  >
                    Deposit USD
                  </button>
                  <button
                    type="button"
                    disabled={escrowAllocatedUsd <= 0}
                    onClick={handleWithdrawEscrowUsd}
                    className="py-2 px-3 rounded-lg bg-white hover:bg-[#faf6ef] border border-stone-200 text-stone-800 text-xs font-semibold transition disabled:opacity-40"
                  >
                    Withdraw USD
                  </button>
                </div>
              ) : (
                <div className="pt-1 flex justify-center">
                  <SolanaConnectButton className="!w-full !justify-center !h-9 !rounded-lg !bg-[#1c1917] !text-xs !font-semibold" />
                </div>
              )}
            </div>

            <div className="rounded-xl bg-white border border-stone-200 p-4 flex flex-col justify-between space-y-3 font-mono text-xs">
              <div className="flex items-center justify-between border-b border-stone-100 pb-2">
                <span className="font-semibold text-stone-900 uppercase flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Wallet &amp; Guardrails</span>
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    killSwitchActive
                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  {killSwitchActive ? 'HALTED' : 'ACTIVE'}
                </span>
              </div>

              <div className="space-y-2">
                <div className="bg-[#faf6ef] p-2.5 rounded-lg border border-stone-200">
                  <div className="text-[10px] text-stone-500">ATTACHED ADDRESS</div>
                  <div className="flex items-center justify-between gap-2 mt-0.5 text-stone-900">
                    <span className="truncate text-[11px]">{vaultAddress}</span>
                    <button
                      type="button"
                      onClick={() => copyText('vault', vaultAddress)}
                      className="text-stone-500 hover:text-stone-900 shrink-0"
                    >
                      {copiedKey === 'vault' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[10.5px]">
                  <div className="bg-[#faf6ef] p-2 rounded-lg border border-stone-200">
                    <div className="text-stone-500">PENDING APPROVALS</div>
                    <div className="font-bold text-stone-900">{pendingTrades.length} queue</div>
                  </div>
                  <div className="bg-[#faf6ef] p-2 rounded-lg border border-stone-200">
                    <div className="text-stone-500">SINGLE CAP</div>
                    <div className="font-bold text-stone-900">
                      {agentConfig?.spendingCap?.maxPerTradeSpend ?? 1.5} unit
                    </div>
                  </div>
                </div>
              </div>

              {pendingTrades.length > 0 && (
                <div className="flex items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 text-[11px]">
                  <span className="text-amber-800 font-semibold flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    #{pendingTrades[0].tradeId} ({pendingTrades[0].asset})
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => void approveTrade(pendingTrades[0].tradeId)}
                      className="px-2 py-0.5 rounded bg-emerald-600 text-white font-semibold"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void rejectTrade(pendingTrades[0].tradeId)}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================
          SECTION 2: TRADINGVIEW-STYLE PNL ANALYTICS & EQUITY CURVE
         ======================================================================== */}
      <section className="cohere-card-console p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-200">
          <div>
            <h2 className="text-base font-semibold text-stone-900 tracking-tight">
              TradingView PnL Performance
            </h2>
            <p className="text-xs text-stone-500">
              Live mark-to-market Profit &amp; Loss curve, account equity, win rate, and active open positions.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#E6F9F1] text-[#03A66D] font-mono text-[11px] font-semibold">
            {paperMetrics.totalPnlPct >= 0 ? '+' : ''}
            {paperMetrics.totalPnlPct.toFixed(2)}% NET RETURN
          </span>
        </div>

        {/* KPI Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
          <div className="p-3.5 rounded-xl bg-[#faf6ef] border border-stone-200">
            <div className="text-[10px] text-stone-500">TOTAL EQUITY</div>
            <div className="text-base font-bold text-stone-900 mt-0.5">
              {formatUsdPlain(paperMetrics.totalEquityUsd)}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#faf6ef] border border-stone-200">
            <div className="text-[10px] text-stone-500">NET PNL</div>
            <div
              className={`text-base font-bold mt-0.5 flex items-center gap-1 ${
                paperMetrics.totalPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {paperMetrics.totalPnlUsd >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              {formatUsdSigned(paperMetrics.totalPnlUsd)}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#faf6ef] border border-stone-200">
            <div className="text-[10px] text-stone-500">REALIZED PNL</div>
            <div
              className={`text-base font-bold mt-0.5 ${
                paper.portfolio.realizedPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {formatUsdSigned(paper.portfolio.realizedPnlUsd)}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#faf6ef] border border-stone-200">
            <div className="text-[10px] text-stone-500">UNREALIZED PNL</div>
            <div
              className={`text-base font-bold mt-0.5 ${
                paperMetrics.totalUnrealizedPnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {formatUsdSigned(paperMetrics.totalUnrealizedPnlUsd)}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#faf6ef] border border-stone-200">
            <div className="text-[10px] text-stone-500">WIN RATE / PF</div>
            <div className="text-base font-bold text-stone-900 mt-0.5">
              {paperMetrics.winRatePct !== null ? `${paperMetrics.winRatePct.toFixed(1)}%` : '--'}{' '}
              <span className="text-xs font-normal text-stone-500">/ {profitFactor}</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#faf6ef] border border-stone-200">
            <div className="text-[10px] text-stone-500">TOTAL VOLUME</div>
            <div className="text-base font-bold text-stone-900 mt-0.5">
              {formatUsdPlain(paperMetrics.totalVolumeUsd)}
            </div>
          </div>
        </div>

        {/* Chart + Active Open Positions */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-8">
            <VaultPnlChart
              trades={paper.portfolio.trades || []}
              startingBalanceUsd={paper.portfolio.startingBalanceUsd}
              currentTotalPnlUsd={paperMetrics.totalPnlUsd}
              currentTotalEquityUsd={paperMetrics.totalEquityUsd}
            />
          </div>

          <div className="lg:col-span-4 bg-white rounded-[12px] border border-[#EAECEF] overflow-hidden shadow-sm">
            <div className="px-4 py-2.5 border-b border-[#F0F1F2] flex items-center justify-between text-xs">
              <span className="font-semibold text-[#1E2329]">
                Open Positions ({paperMetrics.enrichedPositions.length})
              </span>
              <span className="font-mono text-[10.5px] text-[#707A8A]">
                Cash: {formatUsdPlain(paper.portfolio.cashBalanceUsd)}
              </span>
            </div>
            <div className="max-h-[270px] overflow-y-auto p-3 space-y-2 font-mono text-[11px]">
              {paperMetrics.enrichedPositions.length === 0 ? (
                <div className="py-12 text-center text-stone-500 font-sans text-xs">
                  No open positions currently held. Place a Spot or AI trade in{' '}
                  <Link href="/terminal" className="underline font-semibold text-stone-900">
                    Terminal
                  </Link>
                  .
                </div>
              ) : (
                paperMetrics.enrichedPositions.map((pos) => {
                  const isProfit = pos.unrealizedPnlUsd >= 0;
                  const isClosing = closingSymbol === pos.symbol;
                  return (
                    <div
                      key={pos.symbol}
                      className="p-2.5 rounded-lg bg-[#FAFAFA] border border-[#EAECEF] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              pos.positionSide === 'LONG'
                                ? 'bg-[#E6F9F1] text-[#03A66D]'
                                : 'bg-[#FDECEF] text-[#F6465D]'
                            }`}
                          >
                            {pos.positionSide}
                          </span>
                          <span className="font-bold text-[#1E2329]">{pos.symbol}</span>
                          <span className="text-stone-500">
                            {pos.absQuantity} {pos.unit}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={paper.isBusy || isClosing}
                          onClick={async () => {
                            setClosingSymbol(pos.symbol);
                            const res = await paper.closePaperPosition(pos.symbol, pos.markPrice);
                            setClosingSymbol(null);
                            showToast(
                              res.success
                                ? `Closed ${pos.symbol} @ $${formatAssetPrice(pos.markPrice, true)}`
                                : res.error || 'Failed to close position',
                              res.success ? 'success' : 'error'
                            );
                          }}
                          className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-white hover:bg-[#FDECEF] border border-[#EAECEF] text-[#707A8A] hover:text-[#F6465D] text-[10px] font-sans font-semibold transition"
                        >
                          <X className="w-2.5 h-2.5" />
                          <span>{isClosing ? '...' : 'Close'}</span>
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[10px] tabular-nums">
                        <span className="text-[#707A8A]">
                          ${formatAssetPrice(pos.avgEntryPrice, true)} → $
                          {formatAssetPrice(pos.markPrice, true)}
                        </span>
                        <span className={`font-bold ${isProfit ? 'text-[#0ECB81]' : 'text-[#F6465D]'}`}>
                          {formatUsdSigned(pos.unrealizedPnlUsd)} ({isProfit ? '+' : ''}
                          {pos.unrealizedPnlPct.toFixed(2)}%)
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================
          SECTION 3: PNL TRADE LEDGER + CSV EXPORT
         ======================================================================== */}
      <section className="cohere-card-console p-5 sm:p-6 space-y-4 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-stone-200">
          <div>
            <h2 className="text-base font-semibold text-stone-900 tracking-tight">
              PnL Trade Ledger ({filteredLedgerTrades.length})
            </h2>
            <p className="text-xs text-stone-500">
              Complete historical ledger of all Manual Spot, AI Agent, Rule Trigger, and Kill Switch executions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search pair / note..."
                className="h-8 pl-8 pr-3 rounded-lg bg-[#faf6ef] border border-stone-200 text-xs text-stone-900 focus:outline-none focus:border-stone-900"
              />
            </div>

            <div className="flex items-center bg-[#f3ede3] p-0.5 rounded-lg text-[11px] font-medium">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'AI_AGENT', label: 'AI Agent' },
                  { id: 'MANUAL', label: 'Spot' },
                  { id: 'REALIZED', label: 'Realized PnL' }
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLedgerFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md transition ${
                    ledgerFilter === f.id
                      ? 'bg-white text-stone-900 font-semibold shadow-sm'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={(paper.portfolio.trades || []).length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#1c1917] hover:bg-[#292524] text-[#fffdf9] text-xs font-semibold transition disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5 text-[#0ECB81]" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse font-mono text-xs tabular-nums">
            <thead>
              <tr className="border-b border-stone-200 text-[10.5px] text-stone-500 uppercase">
                <th className="py-2 pr-3 font-medium">Time</th>
                <th className="py-2 px-3 font-medium">Pair</th>
                <th className="py-2 px-3 font-medium">Side</th>
                <th className="py-2 px-3 font-medium text-right">Qty</th>
                <th className="py-2 px-3 font-medium text-right">Fill Price</th>
                <th className="py-2 px-3 font-medium text-right">Notional</th>
                <th className="py-2 px-3 font-medium text-right">Realized PnL</th>
                <th className="py-2 px-3 font-medium">Source</th>
                <th className="py-2 pl-3 font-medium font-sans">Reasoning / Model</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filteredLedgerTrades.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-stone-500 font-sans text-xs">
                    No executed trades match the current filter.
                  </td>
                </tr>
              ) : (
                filteredLedgerTrades.map((tr) => {
                  const hasPnl = Math.abs(tr.realizedPnlUsd) > 1e-6;
                  const isPos = tr.realizedPnlUsd >= 0;
                  return (
                    <tr key={tr.id} className="hover:bg-[#faf6ef]/70 transition">
                      <td className="py-2.5 pr-3 text-stone-500 whitespace-nowrap">
                        {new Date(tr.timestamp).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-stone-900 whitespace-nowrap">
                        {tr.symbol}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            tr.side === 'BUY'
                              ? 'bg-[#E6F9F1] text-[#03A66D]'
                              : 'bg-[#FDECEF] text-[#F6465D]'
                          }`}
                        >
                          {tr.side}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-stone-900">
                        {tr.quantity} {tr.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right text-stone-700">
                        ${formatAssetPrice(tr.price, true)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-stone-900 font-medium">
                        {formatUsdPlain(tr.notionalUsd)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-bold ${
                          !hasPnl
                            ? 'text-stone-400 font-normal'
                            : isPos
                            ? 'text-[#0ECB81]'
                            : 'text-[#F6465D]'
                        }`}
                      >
                        {hasPnl ? formatUsdSigned(tr.realizedPnlUsd) : '--'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-1.5 py-0.5 rounded bg-white border border-stone-200 text-[10px] text-stone-700">
                          {tr.source}
                        </span>
                      </td>
                      <td
                        className="py-2.5 pl-3 font-sans text-stone-600 max-w-[300px] truncate"
                        title={tr.reasoning || ''}
                      >
                        {tr.aiModel ? `${tr.aiModel}: ` : ''}
                        {tr.reasoning || '--'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </motion.div>
  );
}
