'use client';

import React from 'react';

export type PortfolioCoinSymbol = 'BTC' | 'ETH' | 'LTC' | 'XRP';

export interface PortfolioCoinItem {
  symbol: PortfolioCoinSymbol;
  name: string;
  price: string;
  changePercent: string;
  isPositive: boolean;
  progress: number;
}

export const PORTFOLIO_ASSETS_DATA: PortfolioCoinItem[] = [
  {
    symbol: 'BTC',
    name: 'Bitcoin',
    price: '$4,235.17',
    changePercent: '+1,00%',
    isPositive: true,
    progress: 76
  },
  {
    symbol: 'ETH',
    name: 'Ethereum',
    price: '$1,250.08',
    changePercent: '-0,18%',
    isPositive: false,
    progress: 54
  },
  {
    symbol: 'LTC',
    name: 'Litecoin',
    price: '$1,235.00',
    changePercent: '+5,23%',
    isPositive: true,
    progress: 64
  },
  {
    symbol: 'XRP',
    name: 'Ripple',
    price: '$960.00',
    changePercent: '-1,00%',
    isPositive: false,
    progress: 34
  }
];

interface PortfolioCoinCardProps {
  coin: PortfolioCoinItem;
  tierIndex?: number;
  variant?: 'glass-stack' | 'dashboard-row';
  className?: string;
}

const CoinGlyphSvg: React.FC<{ symbol: PortfolioCoinSymbol }> = ({ symbol }) => {
  switch (symbol) {
    case 'BTC':
      return (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 text-[#161816]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 5h5a3 3 0 0 1 0 6H9V5Z" />
          <path d="M9 11h6a3 3 0 0 1 0 6H9v-6Z" />
          <path d="M11 3v2M14 3v2M11 17v2M14 17v2M7 5h2M7 17h2" />
        </svg>
      );
    case 'ETH':
      return (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 text-[#161816]" fill="none">
          <path d="M12 3.2L6.5 12.1L12 15.3L17.5 12.1L12 3.2Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M6.5 13.7L12 20.8L17.5 13.7L12 16.9L6.5 13.7Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        </svg>
      );
    case 'LTC':
      return (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 text-[#161816]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11.5 5L8.2 17.5H16.5" />
          <path d="M6.8 13L13.5 10.6" />
        </svg>
      );
    case 'XRP':
    default:
      return (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 text-[#161816]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.5 6.5L10.3 10.7a2.6 2.6 0 0 0 3.4 0L18.5 6.5" />
          <path d="M5.5 17.5L10.3 13.3a2.6 2.6 0 0 1 3.4 0l4.8 4.2" />
        </svg>
      );
  }
};

const CircularProgressRing: React.FC<{ progress: number; compact?: boolean }> = ({
  progress,
  compact = false
}) => {
  const size = compact ? 22 : 26;
  const strokeWidth = 2.4;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, progress));
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0 -rotate-90"
      aria-label={`${clamped}% portfolio allocation`}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="rgba(22, 24, 22, 0.1)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="#272A27"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={strokeDashoffset}
      />
    </svg>
  );
};

const STACK_TIER_STYLES: string[] = [
  'bg-white/82 border-white/95 shadow-[0_14px_34px_rgba(20,28,20,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]',
  'bg-[#F4F5F3]/66 border-white/80 shadow-[0_12px_30px_rgba(20,28,20,0.05),inset_0_1px_0_rgba(255,255,255,0.75)]',
  'bg-[#EAECE9]/50 border-white/62 shadow-[0_10px_26px_rgba(20,28,20,0.04),inset_0_1px_0_rgba(255,255,255,0.55)]',
  'bg-[#E0E4DF]/36 border-white/48 shadow-[0_8px_22px_rgba(20,28,20,0.03),inset_0_1px_0_rgba(255,255,255,0.42)]'
];

export const PortfolioCoinCard: React.FC<PortfolioCoinCardProps> = ({
  coin,
  tierIndex = 0,
  variant = 'glass-stack',
  className = ''
}) => {
  const isDashboard = variant === 'dashboard-row';
  const tierClass = isDashboard
    ? 'bg-white/85 border border-black/[0.06] rounded-[14px] px-3 py-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.025)]'
    : `backdrop-blur-xl border rounded-[16px] px-3.5 sm:px-4 py-2.5 sm:py-3 ${STACK_TIER_STYLES[Math.min(tierIndex, STACK_TIER_STYLES.length - 1)]}`;

  return (
    <div className={`flex items-center justify-between transition-colors ${tierClass} ${className}`}>
      {/* Coin Icon Tile + Identity */}
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`shrink-0 rounded-[11px] flex items-center justify-center border border-black/[0.06] ${
            isDashboard
              ? 'w-8 h-8 bg-[#F6F7F5]'
              : tierIndex === 0
              ? 'w-9 h-9 bg-white/90 shadow-[0_2px_8px_rgba(0,0,0,0.04)]'
              : 'w-9 h-9 bg-white/65'
          }`}
        >
          <CoinGlyphSvg symbol={coin.symbol} />
        </div>

        <div className="min-w-0 leading-tight">
          <div
            className={`font-semibold tracking-[-0.02em] text-[#151715] ${
              isDashboard ? 'text-[13px]' : 'text-[14px]'
            }`}
          >
            {coin.symbol}
          </div>
          <div className="text-[11px] text-stone-500 font-normal truncate">{coin.name}</div>
        </div>
      </div>

      {/* Price, Change %, Hairline Divider, Progress Ring */}
      <div className="flex items-center shrink-0">
        <div className="text-right leading-tight">
          <div
            className={`font-semibold tracking-[-0.02em] text-[#151715] tabular-nums ${
              isDashboard ? 'text-[13px]' : 'text-[14px]'
            }`}
          >
            {coin.price}
          </div>
          <div
            className={`text-[11px] font-medium tabular-nums ${
              coin.isPositive ? 'text-[#2D8653]' : 'text-[#C64E47]'
            }`}
          >
            {coin.changePercent}
          </div>
        </div>

        <div className="w-px h-6 bg-black/[0.08] mx-3" aria-hidden="true" />

        <CircularProgressRing progress={coin.progress} compact={isDashboard} />
      </div>
    </div>
  );
};
