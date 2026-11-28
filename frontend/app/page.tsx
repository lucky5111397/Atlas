'use client';

import React, { useEffect, useRef } from 'react';
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue
} from 'framer-motion';
import {
  PORTFOLIO_ASSETS_DATA,
  PortfolioCoinCard,
  type PortfolioCoinItem
} from '../components/landing/PortfolioCoinCard';
import { PortfolioHeroPanel } from '../components/landing/PortfolioHeroPanel';
import { LandingSections } from '../components/landing/LandingSections';

// Per-card collapse offsets so the 4 stacked cards converge toward their geometric center before morphing.
const COLLAPSE_Y_OFFSETS = [108, 36, -36, -108] as const;

interface AnimatedStackCardProps {
  coin: PortfolioCoinItem;
  index: number;
  scrollYProgress: MotionValue<number>;
  reducedMotion: boolean;
}

const AnimatedStackCard: React.FC<AnimatedStackCardProps> = ({
  coin,
  index,
  scrollYProgress,
  reducedMotion
}) => {
  const collapseY = useTransform(
    scrollYProgress,
    [0, 0.12, 0.28, 0.72, 0.88, 1],
    [0, 0, COLLAPSE_Y_OFFSETS[index] ?? 0, COLLAPSE_Y_OFFSETS[index] ?? 0, 0, 0]
  );

  const cardScale = useTransform(
    scrollYProgress,
    [0, 0.12, 0.28, 0.72, 0.88, 1],
    [1, 1, 0.74, 0.74, 1, 1]
  );

  const cardOpacity = useTransform(
    scrollYProgress,
    [0, 0.14, 0.29, 0.71, 0.86, 1],
    [1, 1, 0, 0, 1, 1]
  );

  const cardBlur = useTransform(
    scrollYProgress,
    [0, 0.16, 0.29, 0.71, 0.84, 1],
    ['blur(0px)', 'blur(0px)', 'blur(12px)', 'blur(12px)', 'blur(0px)', 'blur(0px)']
  );

  return (
    <motion.div
      style={
        reducedMotion
          ? { opacity: cardOpacity }
          : {
              y: collapseY,
              scale: cardScale,
              opacity: cardOpacity,
              filter: cardBlur,
              willChange: 'transform, opacity, filter'
            }
      }
    >
      <PortfolioCoinCard coin={coin} tierIndex={index} variant="glass-stack" />
    </motion.div>
  );
};

export default function HomePage() {
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = Boolean(useReducedMotion());

  const { scrollYProgress } = useScroll({
    target: stageContainerRef,
    offset: ['start start', 'end end']
  });

  // Support deep link /#how-it-works from navbar links on other routes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hash === '#how-it-works' && stageContainerRef.current) {
      const stage = stageContainerRef.current;
      const timer = window.setTimeout(() => {
        const stageTop = stage.getBoundingClientRect().top + window.scrollY;
        const scrollableSpan = Math.max(stage.offsetHeight - window.innerHeight, 0);
        window.scrollTo({
          top: stageTop + scrollableSpan * 0.5,
          behavior: 'smooth'
        });
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, []);

  // State A headline & subtext (blurs 0 -> 20px, fades out & scales down slightly during A->B, reverses on B->A)
  const headlineOpacity = useTransform(
    scrollYProgress,
    [0, 0.1, 0.24, 0.76, 0.9, 1],
    [1, 1, 0, 0, 1, 1]
  );
  const headlineScale = useTransform(
    scrollYProgress,
    [0, 0.1, 0.24, 0.76, 0.9, 1],
    [1, 1, 0.9, 0.9, 1, 1]
  );
  const headlineY = useTransform(
    scrollYProgress,
    [0, 0.1, 0.24, 0.76, 0.9, 1],
    [0, 0, -22, -22, 0, 0]
  );
  const headlineBlur = useTransform(
    scrollYProgress,
    [0, 0.08, 0.24, 0.76, 0.92, 1],
    ['blur(0px)', 'blur(0px)', 'blur(20px)', 'blur(20px)', 'blur(0px)', 'blur(0px)']
  );

  // State A stack wrapper subtle fade to keep clicks disabled while State B is open
  const stateAPointerOpacity = useTransform(
    scrollYProgress,
    [0, 0.2, 0.3, 0.7, 0.8, 1],
    [1, 1, 0, 0, 1, 1]
  );

  // Small centered frosted card capsule bridging the collapsed list into the expanding State B hero panel
  const morphCapsuleOpacity = useTransform(
    scrollYProgress,
    [0.18, 0.27, 0.36, 0.64, 0.73, 0.82],
    [0, 1, 0, 0, 1, 0]
  );
  const morphCapsuleScale = useTransform(
    scrollYProgress,
    [0.18, 0.29, 0.38, 0.62, 0.71, 0.82],
    [0.72, 1, 1.85, 1.85, 1, 0.72]
  );
  const morphCapsuleBlur = useTransform(
    scrollYProgress,
    [0.18, 0.28, 0.38, 0.62, 0.72, 0.82],
    ['blur(10px)', 'blur(0px)', 'blur(12px)', 'blur(12px)', 'blur(0px)', 'blur(10px)']
  );

  // State B wide rounded hero panel (~75% viewport width): shared-element scale up + blur-to-sharp reveal, smooth reverse B->A
  const heroPanelOpacity = useTransform(
    scrollYProgress,
    [0.24, 0.34, 0.66, 0.76],
    [0, 1, 1, 0]
  );
  const heroPanelScale = useTransform(
    scrollYProgress,
    [0.24, 0.44, 0.6, 0.78],
    [0.28, 1, 1, 0.28]
  );
  const heroPanelBlur = useTransform(
    scrollYProgress,
    [0.24, 0.43, 0.61, 0.78],
    ['blur(18px)', 'blur(0px)', 'blur(0px)', 'blur(18px)']
  );

  // Bottom-corner mossy branches parallax & soft depth fade while State B expands
  const branchOpacity = useTransform(
    scrollYProgress,
    [0, 0.16, 0.4, 0.62, 0.84, 1],
    [0.96, 0.96, 0.28, 0.28, 0.96, 0.96]
  );
  const branchLeftX = useTransform(
    scrollYProgress,
    [0, 0.42, 0.6, 1],
    [0, -28, -28, 0]
  );
  const branchRightX = useTransform(
    scrollYProgress,
    [0, 0.42, 0.6, 1],
    [0, 28, 28, 0]
  );
  const branchY = useTransform(
    scrollYProgress,
    [0, 0.42, 0.6, 1],
    [0, 22, 22, 0]
  );

  // Bottom scroll prompt opacity
  const scrollPromptOpacity = useTransform(
    scrollYProgress,
    [0, 0.1, 0.18, 0.82, 0.92, 1],
    [1, 1, 0, 0, 1, 1]
  );

  const handleScrollExploreClick = () => {
    if (!stageContainerRef.current) return;
    const stage = stageContainerRef.current;
    const stageTop = stage.getBoundingClientRect().top + window.scrollY;
    const scrollableSpan = Math.max(stage.offsetHeight - window.innerHeight, 0);
    const currentProgress = window.scrollY / Math.max(scrollableSpan, 1);

    // If already near end (State A loop return), scroll back cleanly to top; otherwise glide to State B
    const targetProgress = currentProgress > 0.7 ? 0 : 0.53;
    window.scrollTo({
      top: stageTop + scrollableSpan * targetProgress,
      behavior: 'smooth'
    });
  };

  return (
    <div className="min-h-screen w-full bg-[#B5C4A8] p-2.5 sm:p-4 md:p-5 space-y-4 sm:space-y-5">
      {/* ~300vh Scroll-Driven Track */}
      <div
        id="how-it-works"
        ref={stageContainerRef}
        className="relative h-[305vh] w-full"
      >
        {/* Sticky Full-Viewport Rounded Container (~24px radius, fog-like vertical gradient) */}
        <div
          className="sticky top-2.5 sm:top-4 md:top-5 h-[calc(100vh-20px)] sm:h-[calc(100vh-32px)] md:h-[calc(100vh-40px)] w-full rounded-[24px] overflow-hidden border border-white/75 shadow-[0_24px_90px_rgba(26,36,22,0.14),inset_0_1px_0_rgba(255,255,255,0.9)]"
          style={{
            background:
              'linear-gradient(180deg, #FDFDFC 0%, #F5F6F4 48%, #E7EAE6 100%)'
          }}
        >
          {/* Ambient Top Mist Light & Subtle Radial Fog */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_45%_at_50%_0%,rgba(255,255,255,0.92),transparent_70%)]"
          />

          {/* Foreground Mossy & Lichen-Streaked Tree Branches (Bottom Corners, True Cut-Outs) */}
          <motion.img
            src="/branch-left.png"
            alt=""
            aria-hidden="true"
            loading="lazy"
            style={
              prefersReducedMotion
                ? { opacity: branchOpacity }
                : {
                    opacity: branchOpacity,
                    x: branchLeftX,
                    y: branchY,
                    willChange: 'transform, opacity'
                  }
            }
            className="pointer-events-none select-none absolute -bottom-3 -left-3 sm:-bottom-4 sm:-left-2 z-10 w-[64vw] sm:w-[48vw] md:w-[42vw] lg:w-[40vw] max-w-[620px] min-w-[230px] h-auto object-contain drop-shadow-[0_18px_28px_rgba(24,32,20,0.16)]"
          />

          <motion.img
            src="/branch-right.png"
            alt=""
            aria-hidden="true"
            loading="lazy"
            style={
              prefersReducedMotion
                ? { opacity: branchOpacity }
                : {
                    opacity: branchOpacity,
                    x: branchRightX,
                    y: branchY,
                    willChange: 'transform, opacity'
                  }
            }
            className="pointer-events-none select-none absolute -bottom-3 -right-3 sm:-bottom-4 sm:-right-2 z-10 w-[64vw] sm:w-[48vw] md:w-[42vw] lg:w-[40vw] max-w-[620px] min-w-[230px] h-auto object-contain drop-shadow-[0_18px_28px_rgba(24,32,20,0.16)]"
          />

          {/* STATE A: Headline, Subtext & 4 Frosted-Glass Coin Cards */}
          <motion.div
            style={{ opacity: stateAPointerOpacity }}
            className="relative z-20 h-full w-full flex flex-col items-center justify-between pt-20 sm:pt-24 pb-6 px-4 sm:px-8"
          >
            <div className="w-full max-w-4xl mx-auto flex flex-col items-center justify-center flex-1 gap-6 sm:gap-7">
              {/* 3-line Headline + Subtext */}
              <motion.div
                style={
                  prefersReducedMotion
                    ? { opacity: headlineOpacity }
                    : {
                        opacity: headlineOpacity,
                        scale: headlineScale,
                        y: headlineY,
                        filter: headlineBlur,
                        willChange: 'transform, opacity, filter'
                      }
                }
                className="text-center space-y-4"
              >
                <h1 className="text-[40px] sm:text-[60px] md:text-[72px] lg:text-[78px] leading-[1.0] tracking-[-0.04em]">
                  <span
                    className="block font-semibold italic tracking-[-0.02em] text-[#4E584C] pb-1"
                    style={{ fontFamily: 'var(--font-playfair), Georgia, serif' }}
                  >
                    A Smarter Way to
                  </span>
                  <span className="block font-bold text-[#141614]">Command Your</span>
                  <span className="block font-bold text-[#141614]">Digital Wealth</span>
                </h1>

                <p className="text-[13px] sm:text-[15px] text-stone-500 max-w-lg mx-auto leading-relaxed font-normal">
                  Trade real-time order books, automate AI execution rules, and protect every position with non-custodial EVM limits.
                </p>
              </motion.div>

              {/* Narrow Stack of 4 Frosted-Glass Coin Cards Sitting Over Mossy Branches */}
              <div className="w-full max-w-[380px] mx-auto space-y-2.5">
                {PORTFOLIO_ASSETS_DATA.map((coin, index) => (
                  <AnimatedStackCard
                    key={coin.symbol}
                    coin={coin}
                    index={index}
                    scrollYProgress={scrollYProgress}
                    reducedMotion={prefersReducedMotion}
                  />
                ))}
              </div>
            </div>

            {/* Bottom Center Explore Indicator */}
            <motion.button
              type="button"
              onClick={handleScrollExploreClick}
              style={{ opacity: scrollPromptOpacity }}
              className="relative z-30 inline-flex items-center gap-2 px-3 py-1 rounded-full text-[10px] sm:text-[11px] font-mono uppercase tracking-[0.22em] text-stone-500 hover:text-stone-900 transition-colors cursor-pointer"
            >
              <span>✦ SCROLL TO EXPLORE ✦</span>
            </motion.button>
          </motion.div>

          {/* TRANSITION BRIDGE: Small Centered Rounded Frosted Card Capsule */}
          {!prefersReducedMotion && (
            <motion.div
              aria-hidden="true"
              style={{
                opacity: morphCapsuleOpacity,
                scale: morphCapsuleScale,
                filter: morphCapsuleBlur,
                willChange: 'transform, opacity, filter'
              }}
              className="pointer-events-none absolute inset-0 z-[25] flex items-center justify-center"
            >
              <div className="w-[210px] h-[132px] rounded-[24px] bg-white/82 backdrop-blur-2xl border border-white shadow-[0_24px_60px_rgba(24,34,24,0.12)] flex flex-col items-center justify-center gap-1.5">
                <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-stone-400">
                  Atlas Portfolio
                </div>
                <div className="text-xl font-semibold tracking-[-0.03em] text-[#141614] tabular-nums">
                  $498,098<span className="text-stone-400">.00</span>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-medium text-[#2D8653]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#4D8B55]" />
                  <span>All Assets Unified</span>
                </div>
              </div>
            </motion.div>
          )}

          {/* STATE B: Wide (~75% Viewport Width) Rounded Hero Dashboard Panel */}
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center p-3 sm:p-6 pt-16 sm:pt-20">
            <motion.div
              style={
                prefersReducedMotion
                  ? { opacity: heroPanelOpacity }
                  : {
                      opacity: heroPanelOpacity,
                      scale: heroPanelScale,
                      filter: heroPanelBlur,
                      willChange: 'transform, opacity, filter'
                    }
              }
              className="pointer-events-auto w-[92vw] sm:w-[82vw] md:w-[75vw] max-w-[1140px] h-[75vh] min-h-[500px] max-h-[680px]"
            >
              <PortfolioHeroPanel
                revealProgress={scrollYProgress}
                reducedMotion={prefersReducedMotion}
              />
            </motion.div>
          </div>
        </div>
      </div>

      {/* Continuation Landing Sections through Footer */}
      <LandingSections />
    </div>
  );
}
