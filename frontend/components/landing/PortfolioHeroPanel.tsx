'use client';

import React, { useState } from 'react';
import { motion, useTransform, useMotionValueEvent, type MotionValue, useMotionValue } from 'framer-motion';
import { ChevronDown, Wallet } from 'lucide-react';
import { PortfolioCoinCard, PORTFOLIO_ASSETS_DATA } from './PortfolioCoinCard';

interface PortfolioHeroPanelProps {
  revealProgress?: MotionValue<number>;
  reducedMotion?: boolean;
  className?: string;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

type ChartRange = 'Monthly' | 'Weekly' | 'Yearly';

const CHART_PATHS: Record<
  ChartRange,
  {
    incomePath: string;
    expensesPath: string;
    thuPoint: { x: number; y: number };
    tooltipNegative: string;
    tooltipPositive: string;
  }
> = {
  Monthly: {
    incomePath: 'M 28 96 C 58 84, 72 64, 100 68 C 128 72, 136 44, 166 40 C 194 36, 208 62, 236 52 C 266 42, 276 22, 304 28',
    expensesPath: 'M 28 110 C 56 106, 74 96, 100 94 C 130 92, 142 74, 166 78 C 194 82, 210 92, 236 86 C 264 80, 278 66, 304 68',
    thuPoint: { x: 166, y: 40 },
    tooltipNegative: '-$1.209',
    tooltipPositive: '+$9.488'
  },
  Weekly: {
    incomePath: 'M 28 102 C 58 92, 74 78, 100 72 C 128 66, 140 50, 166 45 C 194 40, 210 56, 236 46 C 264 36, 278 28, 304 24',
    expensesPath: 'M 28 114 C 58 110, 74 102, 100 99 C 128 96, 144 82, 166 84 C 192 86, 212 96, 236 90 C 264 84, 278 72, 304 70',
    thuPoint: { x: 166, y: 45 },
    tooltipNegative: '-$0.840',
    tooltipPositive: '+$4.612'
  },
  Yearly: {
    incomePath: 'M 28 108 C 56 96, 76 74, 100 66 C 126 58, 140 34, 166 32 C 194 30, 212 46, 236 38 C 264 28, 280 18, 304 16',
    expensesPath: 'M 28 116 C 58 110, 76 96, 100 90 C 128 84, 144 68, 166 72 C 194 76, 212 86, 236 78 C 264 70, 278 58, 304 54',
    thuPoint: { x: 166, y: 32 },
    tooltipNegative: '-$6.410',
    tooltipPositive: '+$42.910'
  }
};

const TARGET_SAVING = 498098;

export const PortfolioHeroPanel: React.FC<PortfolioHeroPanelProps> = ({
  revealProgress,
  reducedMotion = false,
  className = ''
}) => {
  const fallbackProgress = useMotionValue(1);
  const progress = revealProgress ?? fallbackProgress;

  const [range, setRange] = useState<ChartRange>('Monthly');
  const [rangeMenuOpen, setRangeMenuOpen] = useState(false);
  const [displayedDollars, setDisplayedDollars] = useState<number>(
    reducedMotion || !revealProgress ? TARGET_SAVING : 0
  );

  // Smooth scroll-driven chart stroke reveal & count-up trigger (peaks during State B, 0.34 -> 0.52)
  const chartLength = useTransform(progress, [0.34, 0.52], [0, 1]);
  const tooltipOpacity = useTransform(progress, [0.44, 0.52], [0, 1]);

  useMotionValueEvent(progress, 'change', (latest) => {
    if (reducedMotion) {
      if (displayedDollars !== TARGET_SAVING) {
        setDisplayedDollars(TARGET_SAVING);
      }
      return;
    }

    // Smooth ease-out count up from 0.32 -> 0.52, and symmetrical count-down after 0.68 -> 0.84
    let ratio = 1;
    if (latest < 0.32) {
      ratio = 0;
    } else if (latest < 0.52) {
      const t = (latest - 0.32) / 0.2;
      ratio = 1 - Math.pow(1 - t, 3);
    } else if (latest <= 0.68) {
      ratio = 1;
    } else if (latest < 0.84) {
      const t = (latest - 0.68) / 0.16;
      ratio = Math.pow(1 - t, 2);
    } else {
      ratio = 0;
    }

    setDisplayedDollars(Math.round(TARGET_SAVING * Math.max(0, Math.min(1, ratio))));
  });

  const formattedWhole = displayedDollars.toLocaleString('en-US');
  const currentCurve = CHART_PATHS[range];
  const portfolioRows = PORTFOLIO_ASSETS_DATA.slice(0, 2);

  return (
    <div
      className={`relative w-full h-full rounded-[24px] overflow-hidden border border-white/80 bg-[#CFD6CB] shadow-[0_32px_90px_-20px_rgba(20,28,22,0.28)] ${className}`}
    >
      {/* Full-bleed nature photograph background */}
      <img
        src="/cliff-waterfall-hero.png"
        alt="Hikers on a rocky cliff overlooking a misty mountain valley and waterfall"
        loading="lazy"
        className="absolute inset-0 w-full h-full object-cover object-center scale-[1.01] brightness-[0.98] saturate-[0.88]"
      />

      {/* Subtle atmospheric wash & bottom-left dark gradient for text legibility */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-black/72 via-black/22 to-black/10 pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-full sm:w-2/3 bg-gradient-to-r from-black/52 via-black/20 to-transparent pointer-events-none"
      />

      {/* Bottom-left editorial copy */}
      <div className="relative z-10 h-full flex flex-col justify-between p-6 sm:p-10 lg:p-12">
        <div />
        <div className="max-w-sm lg:max-w-md space-y-3 pb-44 sm:pb-8 lg:pb-6 pr-2">
          <h2 className="text-2xl sm:text-3xl lg:text-[36px] font-semibold tracking-[-0.03em] text-white leading-[1.1] drop-shadow-[0_2px_16px_rgba(0,0,0,0.3)]">
            Your Digital Portfolio, Smarter and Simpler
          </h2>
          <p className="text-xs sm:text-sm text-white/82 leading-relaxed font-normal max-w-sm">
            Get real-time data, detailed analytics, and the insights you need to make informed decisions, quickly and securely.
          </p>
        </div>
      </div>

      {/* Right-aligned floating frosted white glass dashboard card (flush & slightly cropped at right/bottom edges) */}
      <div className="absolute right-0 bottom-0 translate-x-2.5 translate-y-2.5 sm:translate-x-4 sm:translate-y-4 w-[92%] sm:w-[410px] md:w-[445px] lg:w-[465px] z-20 rounded-tl-[22px] rounded-tr-xl rounded-bl-xl bg-white/92 backdrop-blur-2xl border border-white shadow-[0_24px_70px_rgba(12,18,14,0.22)] p-4 sm:p-5 pr-6 sm:pr-7 pb-6 sm:pb-7 text-[#151715]">
        {/* Dashboard Card Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-[#F4F5F3] border border-black/[0.06] flex items-center justify-center shrink-0">
              <Wallet aria-hidden="true" className="w-4 h-4 text-[#151715]" />
            </div>
            <div>
              <div className="text-[11px] text-stone-500 font-normal">Total Saving</div>
              <div className="text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#151715] tabular-nums leading-tight">
                ${formattedWhole}
                <span className="text-stone-400 font-medium">.00</span>
              </div>
            </div>
          </div>

          <div className="relative flex flex-col items-end gap-1.5">
            {/* Monthly dropdown */}
            <button
              type="button"
              onClick={() => setRangeMenuOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F4F5F3] hover:bg-[#EAECE9] border border-black/[0.06] text-[11px] font-medium text-stone-700 transition"
            >
              <span>{range}</span>
              <ChevronDown className="w-3 h-3 text-stone-500" />
            </button>

            {rangeMenuOpen && (
              <div className="absolute right-0 top-7 z-30 w-24 rounded-xl bg-white border border-stone-200 shadow-lg py-1 text-[11px]">
                {(['Monthly', 'Weekly', 'Yearly'] as ChartRange[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => {
                      setRange(option);
                      setRangeMenuOpen(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 hover:bg-stone-100 transition ${
                      range === option ? 'font-semibold text-stone-950' : 'text-stone-600'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            )}

            {/* Legend */}
            <div className="flex items-center gap-3 text-[10px] text-stone-500">
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#151715]" />
                <span>Income</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-stone-400" />
                <span>Expenses</span>
              </span>
            </div>
          </div>
        </div>

        {/* Mon - Sun Dual Line Chart */}
        <div className="mt-3 sm:mt-4 rounded-2xl bg-[#F7F8F6]/80 border border-black/[0.05] p-3">
          <div className="relative h-[138px] w-full">
            {/* Y-axis labels */}
            <div className="absolute left-0 top-1 bottom-6 flex flex-col justify-between text-[9px] text-stone-400 font-mono select-none">
              <span>40k</span>
              <span>30k</span>
              <span>20k</span>
              <span>10k</span>
              <span>0k</span>
            </div>

            {/* Chart SVG canvas */}
            <div className="pl-7 pr-1 h-full flex flex-col">
              <svg
                viewBox="0 0 320 124"
                className="w-full h-[112px] overflow-visible"
                aria-label="Income and expenses trend chart"
              >
                {/* Faint horizontal grid lines */}
                {[16, 40, 64, 88, 112].map((yPos) => (
                  <line
                    key={yPos}
                    x1="18"
                    y1={yPos}
                    x2="310"
                    y2={yPos}
                    stroke="rgba(21, 23, 21, 0.06)"
                    strokeWidth="1"
                  />
                ))}

                {/* Dashed grey Expenses curve */}
                <motion.path
                  d={currentCurve.expensesPath}
                  fill="none"
                  stroke="#9BA09A"
                  strokeWidth="1.7"
                  strokeDasharray="4 4"
                  strokeLinecap="round"
                  style={
                    reducedMotion
                      ? undefined
                      : {
                          pathLength: chartLength
                        }
                  }
                />

                {/* Vertical green Thursday guide line */}
                <motion.line
                  x1={currentCurve.thuPoint.x}
                  y1="14"
                  x2={currentCurve.thuPoint.x}
                  y2="112"
                  stroke="#4D8B55"
                  strokeWidth="1.4"
                  style={reducedMotion ? undefined : { opacity: tooltipOpacity }}
                />

                {/* Solid black smooth Income curve */}
                <motion.path
                  d={currentCurve.incomePath}
                  fill="none"
                  stroke="#151715"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  style={
                    reducedMotion
                      ? undefined
                      : {
                          pathLength: chartLength
                        }
                  }
                />

                {/* Active green Thursday dot */}
                <motion.g style={reducedMotion ? undefined : { opacity: tooltipOpacity }}>
                  <circle
                    cx={currentCurve.thuPoint.x}
                    cy={currentCurve.thuPoint.y}
                    r="6"
                    fill="rgba(77, 139, 85, 0.22)"
                  />
                  <circle
                    cx={currentCurve.thuPoint.x}
                    cy={currentCurve.thuPoint.y}
                    r="3.5"
                    fill="#4D8B55"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                </motion.g>
              </svg>

              {/* Dark floating Thursday tooltip */}
              <motion.div
                style={
                  reducedMotion
                    ? undefined
                    : {
                        opacity: tooltipOpacity
                      }
                }
                className="pointer-events-none absolute left-[48%] -translate-x-1/2 top-1.5 rounded-lg bg-[#161816] text-white px-2.5 py-1 text-[10px] font-mono shadow-lg flex items-center gap-2 whitespace-nowrap"
              >
                <span className="text-rose-300">{currentCurve.tooltipNegative}</span>
                <span className="text-emerald-300 font-medium">{currentCurve.tooltipPositive}</span>
              </motion.div>

              {/* X-axis days */}
              <div className="flex items-center justify-between px-2 pt-1 text-[10px] text-stone-400">
                {DAYS.map((day) => (
                  <span
                    key={day}
                    className={
                      day === 'Thu'
                        ? 'font-semibold text-[#151715]'
                        : 'font-normal text-stone-400'
                    }
                  >
                    {day}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Your Portfolio list (BTC & ETH rows) */}
        <div className="mt-3.5 space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-xs font-medium text-[#151715] tracking-[-0.01em]">
              Your Portfolio
            </h3>
            <span className="text-[10px] font-mono text-stone-400">LIVE</span>
          </div>

          <div className="space-y-1.5">
            {portfolioRows.map((coin) => (
              <PortfolioCoinCard
                key={coin.symbol}
                coin={coin}
                variant="dashboard-row"
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
