'use client';

import React from 'react';
import type { MotionValue } from 'framer-motion';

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

      {/* Bottom-left editorial copy */}
      <div className="relative z-10 h-full flex flex-col justify-end p-6 sm:p-10 lg:p-12 pointer-events-none">
        <div className="max-w-lg space-y-2.5">
          <h2 className="text-2xl sm:text-3xl lg:text-[36px] font-semibold tracking-[-0.03em] text-white leading-[1.1] drop-shadow-[0_2px_16px_rgba(0,0,0,0.35)]">
            Your Digital Portfolio, Smarter and Simpler
          </h2>
          <p className="text-xs sm:text-sm text-white/85 leading-relaxed font-normal max-w-md">
            Get real-time data, detailed analytics, and the insights you need to make informed decisions, quickly and securely.
          </p>
        </div>
      </div>
    </div>
  );
};
