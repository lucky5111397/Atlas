'use client';

import React from 'react';
import Link from 'next/link';
import type { MotionValue } from 'framer-motion';
import { ArrowRight } from 'lucide-react';

interface PortfolioHeroPanelProps {
  revealProgress?: MotionValue<number>;
  reducedMotion?: boolean;
  className?: string;
}

export const PortfolioHeroPanel: React.FC<PortfolioHeroPanelProps> = ({
  className = ''
}) => {
  return (
    <div
      className={`relative w-full h-full rounded-[24px] overflow-hidden border border-white/80 bg-[#FFFFFF] shadow-[0_32px_90px_-20px_rgba(20,28,22,0.28)] ${className}`}
    >
      {/* Clean live terminal preview without floating overlay card */}
      <img
        src="/terminal-preview.jpg"
        alt="Atlas live trading terminal with real-time order book, candlestick chart, and execution desk"
        loading="lazy"
        className="absolute inset-x-0 top-0 w-full h-full object-cover object-top"
      />

      {/* Subtle bottom scrim for editorial caption legibility */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-[#141614]/92 via-[#141614]/55 to-transparent pointer-events-none"
      />

      {/* Bottom-left editorial copy + quick route actions */}
      <div className="relative z-10 h-full flex flex-col sm:flex-row sm:items-end justify-end sm:justify-between gap-4 p-6 sm:p-10 lg:p-12 pointer-events-none">
        <div className="max-w-lg space-y-2.5">
          <h2 className="text-2xl sm:text-3xl lg:text-[36px] font-semibold tracking-[-0.03em] text-white leading-[1.1] drop-shadow-[0_2px_16px_rgba(0,0,0,0.35)]">
            Your Digital Portfolio, Smarter and Simpler
          </h2>
          <p className="text-xs sm:text-sm text-white/85 leading-relaxed font-normal max-w-md">
            Get real-time data, detailed analytics, and the insights you need to make informed decisions, quickly and securely.
          </p>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/terminal"
            className="px-4 py-2 rounded-full bg-white text-[#141614] hover:bg-stone-100 text-xs font-semibold inline-flex items-center gap-1.5 shadow-md transition"
          >
            <span>Open Terminal</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
          <Link
            href="/markets"
            className="px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/30 text-white text-xs font-medium transition"
          >
            Markets
          </Link>
          <Link
            href="/how-it-works"
            className="px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md border border-white/30 text-white text-xs font-medium transition"
          >
            How it Works
          </Link>
        </div>
      </div>
    </div>
  );
};
