'use client';

import React from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, ArrowUpRight, Check, LineChart, ShieldCheck, Layers } from 'lucide-react';
import { AtlasBrandIcon } from '../AtlasBrandIcon';
import { PortfolioCoinCard, PORTFOLIO_ASSETS_DATA } from './PortfolioCoinCard';

const NETWORK_NAMES = [
  'BITCOIN',
  'ETHEREUM',
  'SOLANA',
  'BACKPACK L2',
  'HEDERA HCS',
  'EVM ESCROW'
] as const;

export const LandingSections: React.FC = () => {
  const prefersReducedMotion = Boolean(useReducedMotion());

  const openFirebaseAuth = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('atlas:open-firebase-auth'));
    }
  };

  const scrollToTopLoop = () => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const revealProps = prefersReducedMotion
    ? {}
    : {
        initial: { opacity: 0, y: 18 },
        whileInView: { opacity: 1, y: 0 },
        viewport: { once: true, amount: 0.2 },
        transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] as const }
      };

  return (
    <section
      aria-label="Platform Overview and Footer"
      className="w-full rounded-[24px] overflow-hidden border border-white/75 shadow-[0_24px_90px_rgba(26,36,22,0.12),inset_0_1px_0_rgba(255,255,255,0.9)] text-[#141614]"
      style={{
        background:
          'linear-gradient(180deg, #FDFDFC 0%, #F5F6F4 42%, #EBECE9 100%)'
      }}
    >
      {/* 1. Quiet Ecosystem & Telemetry Strip */}
      <div className="max-w-6xl mx-auto px-6 sm:px-10 pt-14 sm:pt-20 pb-12 border-b border-black/[0.06]">
        <motion.div {...revealProps} className="text-center space-y-7">
          <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-stone-400">
            Unified Infrastructure Across Major Venues
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-8 sm:gap-x-14 gap-y-3 text-xs sm:text-sm font-medium tracking-[0.06em] text-stone-500">
            {NETWORK_NAMES.map((item) => (
              <span
                key={item}
                className="hover:text-[#141614] transition-colors cursor-default"
              >
                {item}
              </span>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {[
              { value: '99.98%', label: 'Streaming Uptime' },
              { value: '< 1 ms', label: 'Orderbook Latency' },
              { value: '100%', label: 'Non-Custodial Guardrails' }
            ].map((stat) => (
              <div
                key={stat.label}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/75 backdrop-blur-md border border-white text-xs shadow-[0_4px_14px_rgba(20,28,20,0.04)]"
              >
                <span className="font-semibold text-[#141614] tabular-nums">{stat.value}</span>
                <span className="text-stone-500">{stat.label}</span>
              </div>
            ))}
          </div>
        </motion.div>
      </div>

      {/* 2. Capabilities Bento (3 Frosted Glass Cards) */}
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-16 sm:py-24 space-y-12">
        <motion.div {...revealProps} className="text-center max-w-2xl mx-auto space-y-3">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFF5EE] border border-[#6EA274]/35 text-[10px] font-mono uppercase tracking-[0.18em] text-[#3B6B40]">
            Calm Precision
          </div>
          <h2 className="text-3xl sm:text-5xl font-semibold tracking-[-0.035em] leading-[1.06] text-[#141614]">
            Designed for clarity. Built for execution.
          </h2>
          <p className="text-sm sm:text-base text-stone-500 leading-relaxed font-normal">
            Every view removes visual clutter—bringing live portfolio balances, market liquidity, and risk controls into one serene workspace.
          </p>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
          {/* Card 01 */}
          <motion.div
            {...revealProps}
            className="rounded-[22px] bg-white/80 backdrop-blur-xl border border-white p-6 sm:p-7 shadow-[0_14px_40px_rgba(20,28,20,0.05)] flex flex-col justify-between gap-6"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="w-9 h-9 rounded-xl bg-[#F4F6F3] border border-black/[0.06] flex items-center justify-center text-[#141614]">
                  <LineChart className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-mono text-stone-400">01</span>
              </div>
              <h3 className="text-lg font-semibold tracking-[-0.02em] text-[#141614]">
                Unified Wealth Tracking
              </h3>
              <p className="text-xs sm:text-[13px] text-stone-500 leading-relaxed">
                Continuous mark-to-market balances, smooth income vs. drawdowns, and allocation weights rendered without noise.
              </p>
            </div>

            <div className="rounded-2xl bg-[#F6F7F5] border border-black/[0.05] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-stone-500">Net Portfolio</span>
                <span className="text-[#2D8653] font-medium tabular-nums">+4.82%</span>
              </div>
              <div className="text-base font-semibold tracking-[-0.02em] tabular-nums">
                $498,098<span className="text-stone-400">.00</span>
              </div>
              <svg viewBox="0 0 180 34" className="w-full h-8 overflow-visible" aria-hidden="true">
                <path
                  d="M2 28 C 28 24, 48 16, 76 19 C 102 22, 122 8, 178 4"
                  fill="none"
                  stroke="#141614"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
                <circle cx="178" cy="4" r="3" fill="#4D8B55" />
              </svg>
            </div>
          </motion.div>

          {/* Card 02 */}
          <motion.div
            {...revealProps}
            className="rounded-[22px] bg-white/80 backdrop-blur-xl border border-white p-6 sm:p-7 shadow-[0_14px_40px_rgba(20,28,20,0.05)] flex flex-col justify-between gap-6"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="w-9 h-9 rounded-xl bg-[#F4F6F3] border border-black/[0.06] flex items-center justify-center text-[#141614]">
                  <Layers className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-mono text-stone-400">02</span>
              </div>
              <h3 className="text-lg font-semibold tracking-[-0.02em] text-[#141614]">
                Live Liquidity Screener
              </h3>
              <p className="text-xs sm:text-[13px] text-stone-500 leading-relaxed">
                Track real-time spot depth, 24h range velocity, and cross-pair spreads directly inside the Markets directory.
              </p>
            </div>

            <div className="space-y-2">
              <PortfolioCoinCard
                coin={PORTFOLIO_ASSETS_DATA[0]}
                variant="dashboard-row"
              />
              <Link
                href="/markets"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#141614] hover:text-[#3B6B40] transition pt-1"
              >
                <span>Open Markets</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </motion.div>

          {/* Card 03 */}
          <motion.div
            {...revealProps}
            className="rounded-[22px] bg-white/80 backdrop-blur-xl border border-white p-6 sm:p-7 shadow-[0_14px_40px_rgba(20,28,20,0.05)] flex flex-col justify-between gap-6"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="w-9 h-9 rounded-xl bg-[#F4F6F3] border border-black/[0.06] flex items-center justify-center text-[#141614]">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-mono text-stone-400">03</span>
              </div>
              <h3 className="text-lg font-semibold tracking-[-0.02em] text-[#141614]">
                Guarded Execution Desk
              </h3>
              <p className="text-xs sm:text-[13px] text-stone-500 leading-relaxed">
                Move seamlessly from serene oversight into high-frequency charts, L2 orderbooks, and deterministic guardrails.
              </p>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl bg-[#F6F7F5] border border-black/[0.05] px-3.5 py-2.5 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-2 text-stone-600">
                  <span className="w-2 h-2 rounded-full bg-[#4D8B55]" />
                  <span>Risk Guardrails Active</span>
                </span>
                <span className="font-mono text-stone-400">VERIFIED</span>
              </div>
              <Link
                href="/terminal"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#141614] hover:text-[#3B6B40] transition"
              >
                <span>Open Terminal</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </motion.div>
        </div>
      </div>

      {/* 3. Nature-Backed Custody & Control Split Showcase */}
      <div className="max-w-6xl mx-auto px-6 sm:px-10 pb-16 sm:pb-24">
        <motion.div
          {...revealProps}
          className="rounded-[24px] bg-[#E7ECE5]/75 border border-white p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center"
        >
          {/* Left Visual Nature Frame */}
          <div className="lg:col-span-6 relative h-[300px] sm:h-[360px] rounded-[20px] overflow-hidden border border-white/90 shadow-[0_20px_60px_rgba(20,28,20,0.12)]">
            <img
              src="/cliff-waterfall-hero.png"
              alt="Misty valley waterfall landscape"
              loading="lazy"
              className="w-full h-full object-cover object-right saturate-[0.86]"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent"
            />
            <div className="absolute left-4 right-4 bottom-4 rounded-2xl bg-white/88 backdrop-blur-xl border border-white p-4 shadow-lg flex items-center justify-between gap-4">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-stone-400">
                  Portfolio Stability
                </div>
                <div className="text-sm font-semibold text-[#141614] mt-0.5">
                  98.4% Healthy Balance
                </div>
              </div>
              <div className="w-24 sm:w-28 space-y-1.5 text-right">
                <span className="text-[11px] font-medium text-[#2D8653] tabular-nums">
                  Low Drift (0.4%)
                </span>
                <div className="h-1.5 w-full rounded-full bg-stone-200 overflow-hidden">
                  <div className="h-full w-[88%] rounded-full bg-[#4D8B55]" />
                </div>
              </div>
            </div>
          </div>

          {/* Right Copy Column */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFF5EE] border border-[#6EA274]/35 text-[10px] font-mono uppercase tracking-[0.18em] text-[#3B6B40]">
                Built for Conviction
              </div>
              <h2 className="text-2xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.1] text-[#141614]">
                Your keys, clear limits, quiet confidence.
              </h2>
              <p className="text-sm text-stone-600 leading-relaxed">
                Atlas pairs instant Firebase session authentication with clean market visibility and deterministic execution safeguards—without overwhelming your screen.
              </p>
            </div>

            <ul className="space-y-3 text-xs sm:text-sm text-stone-700">
              {[
                'One-click Google sign-in secured via Firebase App authentication',
                'Real-time L2 depth streams paired with clean historical analytics',
                'Clear separation between core wealth overview and active trading'
              ].map((bullet) => (
                <li key={bullet} className="flex items-start gap-2.5">
                  <span className="mt-0.5 w-4 h-4 rounded-full bg-[#EFF5EE] border border-[#6EA274]/50 text-[#3B6B40] flex items-center justify-center shrink-0">
                    <Check className="w-2.5 h-2.5" />
                  </span>
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/terminal"
                className="px-5 py-2.5 rounded-full bg-[#141614] hover:bg-stone-800 text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 shadow-sm transition"
              >
                <span>Open Terminal</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/markets"
                className="px-5 py-2.5 rounded-full bg-white/85 hover:bg-white border border-stone-200 text-[#141614] text-xs sm:text-sm font-medium transition"
              >
                Browse Markets
              </Link>
            </div>
          </div>
        </motion.div>
      </div>

      {/* 4. Pre-Footer Botanical CTA */}
      <div className="max-w-6xl mx-auto px-6 sm:px-10 pb-16 sm:pb-20">
        <motion.div
          {...revealProps}
          className="relative overflow-hidden rounded-[24px] bg-gradient-to-b from-white/95 to-[#EBF0E8]/90 border border-white px-6 py-14 sm:px-14 sm:py-20 text-center shadow-[0_20px_70px_rgba(20,28,20,0.06)]"
        >
          <img
            src="/branch-left.png"
            alt=""
            aria-hidden="true"
            loading="lazy"
            className="pointer-events-none select-none absolute -bottom-6 -left-6 w-48 sm:w-64 opacity-40 object-contain"
          />
          <img
            src="/branch-right.png"
            alt=""
            aria-hidden="true"
            loading="lazy"
            className="pointer-events-none select-none absolute -bottom-6 -right-6 w-48 sm:w-64 opacity-40 object-contain"
          />

          <div className="relative z-10 max-w-xl mx-auto space-y-5">
            <div className="flex justify-center">
              <AtlasBrandIcon sizeClass="w-10 h-10" />
            </div>
            <h2 className="text-3xl sm:text-4xl lg:text-[44px] font-semibold tracking-[-0.035em] leading-[1.08] text-[#141614]">
              A calmer home for your digital portfolio.
            </h2>
            <p className="text-sm text-stone-500 leading-relaxed max-w-md mx-auto">
              Authenticate with Google via Firebase in seconds to manage balances, inspect live markets, and execute confidently.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={openFirebaseAuth}
                className="px-6 py-2.5 rounded-full bg-white text-[#121412] text-sm font-medium border border-[#6EA274]/85 shadow-[0_0_0_2px_rgba(110,162,116,0.12),0_0_18px_rgba(110,162,116,0.3)] hover:border-[#4D8553] hover:shadow-[0_0_0_3px_rgba(110,162,116,0.18),0_0_24px_rgba(77,133,83,0.4)] transition-all"
              >
                Get started
              </button>
              <Link
                href="/markets"
                className="px-5 py-2.5 rounded-full bg-white/80 hover:bg-white border border-stone-200 text-stone-700 hover:text-[#141614] text-sm font-medium transition"
              >
                View Markets
              </Link>
            </div>
          </div>
        </motion.div>
      </div>

      {/* 5. Calm Botanical Landing Footer */}
      <footer className="border-t border-black/[0.06] bg-white/60 backdrop-blur-xl px-6 sm:px-10 pt-14 pb-4 rounded-b-[24px] overflow-hidden">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-10 pb-12">
            {/* Brand Column */}
            <div className="lg:col-span-2 space-y-4">
              <div className="flex items-center gap-2.5">
                <AtlasBrandIcon sizeClass="w-7 h-7" />
                <span className="font-semibold text-lg tracking-[-0.02em] text-[#141614]">
                  Atlas
                </span>
              </div>
              <p className="text-xs sm:text-[13px] text-stone-500 leading-relaxed max-w-xs">
                Calm, institutional-grade portfolio tracking, live market intelligence, and non-custodial execution infrastructure.
              </p>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EFF5EE] border border-[#6EA274]/35 text-[11px] text-[#3B6B40]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#4D8B55]" />
                <span>All systems operational</span>
              </div>
            </div>

            {/* Platform Column */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-stone-900">
                Platform
              </h3>
              <ul className="space-y-2.5 text-xs text-stone-500">
                <li>
                  <button
                    type="button"
                    onClick={scrollToTopLoop}
                    className="hover:text-[#141614] transition"
                  >
                    Overview
                  </button>
                </li>
                <li>
                  <Link href="/markets" className="hover:text-[#141614] transition">
                    Markets
                  </Link>
                </li>
                <li>
                  <Link href="/terminal" className="hover:text-[#141614] transition">
                    Terminal
                  </Link>
                </li>
                <li>
                  <Link href="/#how-it-works" className="hover:text-[#141614] transition">
                    How it Works
                  </Link>
                </li>
              </ul>
            </div>

            {/* Access Column */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-stone-900">
                Account
              </h3>
              <ul className="space-y-2.5 text-xs text-stone-500">
                <li>
                  <button
                    type="button"
                    onClick={openFirebaseAuth}
                    className="hover:text-[#141614] transition"
                  >
                    Sign in via Firebase
                  </button>
                </li>
                <li>
                  <Link href="/terminal" className="hover:text-[#141614] transition">
                    Portfolio Desk
                  </Link>
                </li>
                <li>
                  <Link href="/markets" className="hover:text-[#141614] transition">
                    Live Orderbooks
                  </Link>
                </li>
              </ul>
            </div>

            {/* Connect Column */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-stone-900">
                Connect
              </h3>
              <ul className="space-y-2.5 text-xs text-stone-500">
                <li>
                  <a
                    href="https://github.com/iamkaifyyy/atlas"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#141614] transition"
                  >
                    GitHub
                  </a>
                </li>
                <li>
                  <a
                    href="https://twitter.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#141614] transition"
                  >
                    Twitter / X
                  </a>
                </li>
                <li>
                  <Link href="/login" className="hover:text-[#141614] transition">
                    Security & Auth
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          {/* Legal Bar */}
          <div className="border-t border-black/[0.06] pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] text-stone-400">
            <span>© 2026 Atlas. All rights reserved.</span>
            <div className="flex items-center gap-5">
              <span>Privacy Policy</span>
              <span>Terms of Service</span>
              <span>Self-Custody Architecture</span>
            </div>
          </div>
        </div>

        {/* Faint Editorial Watermark */}
        <div
          aria-hidden="true"
          className="w-full text-center overflow-hidden pt-6 pointer-events-none select-none leading-none"
        >
          <span className="text-[16vw] sm:text-[175px] font-semibold tracking-[-0.05em] text-[#141614]/[0.035] block leading-[0.82]">
            atlas
          </span>
        </div>
      </footer>
    </section>
  );
};
