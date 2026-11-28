'use client';

import React from 'react';
import { OrbitingCircles } from '@/registry/magicui/orbiting-circles';
import { AtlasBrandIcon } from '../AtlasBrandIcon';

const CryptoIcons = {
  bitcoin: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Bitcoin">
      <circle cx="16" cy="16" r="16" fill="#F7931A" />
      <path
        d="M22.2 13.8c.3-2-1.2-3.1-3.3-3.8l.7-2.7-1.7-.4-.7 2.6c-.4-.1-.9-.2-1.3-.3l.7-2.6-1.7-.4-.7 2.7c-.4-.1-.7-.2-1.1-.3l-2.3-.6-.4 1.8s1.2.3 1.2.3c.7.2.8.6.8 1l-.8 3.2c0 .1.1.1.2.1h-.2l-1.1 4.5c-.1.2-.3.5-.8.4 0 0-1.2-.3-1.2-.3l-.8 1.9 2.2.5c.4.1.8.2 1.2.3l-.7 2.7 1.7.4.7-2.7c.5.1.9.2 1.3.3l-.7 2.7 1.7.4.7-2.7c2.9.5 5 .3 5.9-2.3.7-2.1 0-3.3-1.5-4.1 1.1-.2 1.9-.9 2.1-2.4zm-3.8 5.3c-.5 2.1-4 .9-5.1.7l.9-3.7c1.1.3 4.8.8 4.2 3zm.5-5.3c-.5 1.9-3.4.9-4.3.7l.8-3.3c1 .2 4 .7 3.5 2.6z"
        fill="#FFFFFF"
      />
    </svg>
  ),
  ethereum: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Ethereum">
      <circle cx="16" cy="16" r="16" fill="#627EEA" />
      <path d="M16.5 5.5v7.8l6.6 2.9L16.5 5.5z" fill="#FFFFFF" fillOpacity="0.6" />
      <path d="M16.5 5.5L9.9 16.2l6.6-2.9V5.5z" fill="#FFFFFF" />
      <path d="M16.5 21.1v5.4l6.6-9.1-6.6 3.7z" fill="#FFFFFF" fillOpacity="0.6" />
      <path d="M16.5 26.5v-5.4l-6.6-3.7 6.6 9.1z" fill="#FFFFFF" />
      <path d="M16.5 19.9l6.6-3.7-6.6-2.9v6.6z" fill="#FFFFFF" fillOpacity="0.2" />
      <path d="M9.9 16.2l6.6 3.7v-6.6l-6.6 2.9z" fill="#FFFFFF" fillOpacity="0.6" />
    </svg>
  ),
  solana: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Solana">
      <defs>
        <linearGradient id="sol-orb-grad" x1="6" y1="24" x2="26" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9945FF" />
          <stop offset="50%" stopColor="#19FB9B" />
          <stop offset="100%" stopColor="#00FFA3" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="16" fill="#141614" />
      <path
        d="M9.5 20.6a.6.6 0 0 1 .4-.2h12.8c.3 0 .4.3.2.5l-2.1 2.1a.6.6 0 0 1-.4.2H7.6c-.3 0-.4-.3-.2-.5l2.1-2.1zm0-11.2a.6.6 0 0 1 .4-.2h12.8c.3 0 .4.3.2.5l-2.1 2.1a.6.6 0 0 1-.4.2H7.6c-.3 0-.4-.3-.2-.5l2.1-2.1zm11.3 5.5a.6.6 0 0 0-.4-.2H7.6c-.3 0-.4.3-.2.5l2.1 2.1c.1.1.3.2.4.2h12.8c.3 0 .4-.3.2-.5l-2.1-2.1z"
        fill="url(#sol-orb-grad)"
      />
    </svg>
  ),
  usdc: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="USDC">
      <circle cx="16" cy="16" r="16" fill="#2775CA" />
      <path
        d="M16 6.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19zm0 17.2a7.7 7.7 0 1 1 0-15.4 7.7 7.7 0 0 1 0 15.4z"
        fill="#FFFFFF"
        fillOpacity="0.3"
      />
      <path
        d="M17 19.8v1.5h-1.8v-1.5c-1.5-.2-2.5-.9-2.8-2.2l1.6-.4c.2.8.8 1.2 1.9 1.2 1.1 0 1.7-.4 1.7-1.1 0-.6-.5-.9-1.6-1.2l-1-.2c-1.6-.4-2.4-1.1-2.4-2.4 0-1.2.9-2.1 2.5-2.3v-1.5H17v1.5c1.3.2 2.2.9 2.5 2l-1.5.4c-.2-.7-.7-1.1-1.6-1.1-.9 0-1.5.4-1.5 1 0 .6.4.9 1.4 1.1l1 .2c1.8.4 2.7 1.1 2.7 2.5 0 1.4-1 2.3-3 2.5z"
        fill="#FFFFFF"
      />
    </svg>
  ),
  arbitrum: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Arbitrum">
      <circle cx="16" cy="16" r="16" fill="#213147" />
      <path d="M16 6.5L8.2 11v9l7.8 4.5 7.8-4.5v-9L16 6.5z" fill="#2D374B" stroke="#28A0F0" strokeWidth="1.4" />
      <path d="M14.3 12.2l-3.4 6.2 1.6.9 2.9-5.3-1.1-1.8zm3.4 0l-1.1 1.8 2.9 5.3 1.6-.9-3.4-6.2z" fill="#FFFFFF" />
      <path d="M16 14.8l-1.8 3.3h3.6L16 14.8z" fill="#28A0F0" />
    </svg>
  ),
  chainlink: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Chainlink">
      <circle cx="16" cy="16" r="16" fill="#375BD2" />
      <path
        d="M16 6.8l-7.8 4.5v9l7.8 4.5 7.8-4.5v-9L16 6.8zm4.7 11.7l-4.7 2.7-4.7-2.7v-5.4l4.7-2.7 4.7 2.7v5.4z"
        fill="#FFFFFF"
      />
    </svg>
  ),
  avalanche: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Avalanche">
      <circle cx="16" cy="16" r="16" fill="#E84142" />
      <path
        d="M19.8 17.7c.4-.7 1.1-.7 1.5 0l2.6 4.5c.4.7.1 1.3-.7 1.3h-5.3c-.8 0-1.1-.6-.7-1.3l2.6-4.5zm-4.5-7.8c.4-.7 1.1-.7 1.5 0l.8 1.5 2 3.6c.3.6.3 1.3 0 1.9l-3.1 5.4c-.4.7-1.1 1.1-1.9 1.1H8.8c-.8 0-1.1-.6-.7-1.3l7.2-12.2z"
        fill="#FFFFFF"
      />
    </svg>
  ),
  sui: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Sui">
      <circle cx="16" cy="16" r="16" fill="#4DA2FF" />
      <path
        d="M16 7.2s5.6 6.4 5.6 10.6a5.6 5.6 0 1 1-11.2 0c0-4.2 5.6-10.6 5.6-10.6zm-2.4 10.5c0 1.4 1.1 2.6 2.5 2.6.5 0 1-.1 1.4-.4-.9-.3-2.3-1.4-2.3-3.1 0-.7.2-1.4.5-2-.9 1-2.1 2-2.1 2.9z"
        fill="#FFFFFF"
      />
    </svg>
  ),
  polygon: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Polygon">
      <circle cx="16" cy="16" r="16" fill="#8247E5" />
      <path
        d="M20.6 12.6c-.4-.2-.9-.2-1.3 0l-2.9 1.7-2 1.1-2.9 1.7c-.4.2-.9.2-1.3 0l-2.3-1.3c-.4-.2-.6-.6-.6-1.1v-2.6c0-.5.2-.9.6-1.1l2.3-1.3c.4-.2.9-.2 1.3 0l2.3 1.3c.4.2.6.6.6 1.1v1.7l2-1.1v-1.7c0-.5-.2-.9-.6-1.1l-4.2-2.4c-.4-.2-.9-.2-1.3 0l-4.3 2.4c-.4.2-.6.7-.6 1.1v4.9c0 .5.2.9.6 1.1l4.3 2.4c.4.2.9.2 1.3 0l2.9-1.7 2-1.1 2.9-1.7c.4-.2.9-.2 1.3 0l2.3 1.3c.4.2.6.6.6 1.1v2.6c0 .5-.2.9-.6 1.1l-2.3 1.3c-.4.2-.9.2-1.3 0l-2.3-1.3c-.4-.2-.6-.6-.6-1.1v-1.7l-2 1.1v1.7c0 .5.2.9.6 1.1l4.3 2.4c.4.2.9.2 1.3 0l4.3-2.4c.4-.2.6-.7.6-1.1v-4.9c0-.5-.2-.9-.6-1.1l-4.4-2.5z"
        fill="#FFFFFF"
      />
    </svg>
  ),
  optimism: () => (
    <svg viewBox="0 0 32 32" className="w-full h-full" aria-label="Optimism">
      <circle cx="16" cy="16" r="16" fill="#FF0420" />
      <text
        x="16"
        y="20.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="11.5"
        fontWeight="800"
        fontFamily="Inter, sans-serif"
      >
        OP
      </text>
    </svg>
  )
};

export const CryptoOrbitShowcase: React.FC = () => {
  return (
    <div className="relative flex h-[380px] sm:h-[430px] w-full flex-col items-center justify-center overflow-hidden rounded-[20px] border border-white/90 bg-white/80 backdrop-blur-xl shadow-[0_20px_60px_rgba(20,28,20,0.08)]">
      {/* Subtle ambient radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(110,162,116,0.12),transparent_68%)]"
      />

      {/* Center Atlas Hub */}
      <div className="relative z-20 flex h-16 w-16 items-center justify-center rounded-full bg-white border border-black/[0.08] ring-4 ring-[#6EA274]/15 shadow-[0_12px_30px_rgba(20,28,20,0.12)]">
        <AtlasBrandIcon sizeClass="w-9 h-9" />
      </div>

      {/* Outer Orbit Ring */}
      <OrbitingCircles
        iconSize={44}
        radius={144}
        duration={24}
        pathColor="rgba(20, 22, 20, 0.20)"
      >
        <div
          title="Bitcoin (BTC)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.bitcoin />
        </div>
        <div
          title="Ethereum (ETH)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.ethereum />
        </div>
        <div
          title="Solana (SOL)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.solana />
        </div>
        <div
          title="USD Coin (USDC)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.usdc />
        </div>
        <div
          title="Arbitrum (ARB)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.arbitrum />
        </div>
        <div
          title="Chainlink (LINK)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.chainlink />
        </div>
      </OrbitingCircles>

      {/* Inner Reverse Orbit Ring */}
      <OrbitingCircles
        iconSize={36}
        radius={84}
        reverse
        speed={1.5}
        duration={20}
        pathColor="rgba(77, 139, 85, 0.36)"
        pathDashed
      >
        <div
          title="Avalanche (AVAX)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.avalanche />
        </div>
        <div
          title="Sui (SUI)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.sui />
        </div>
        <div
          title="Polygon (POL)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.polygon />
        </div>
        <div
          title="Optimism (OP)"
          className="w-full h-full rounded-full bg-white p-1 shadow-[0_6px_16px_rgba(20,28,20,0.12)] border border-black/[0.08] hover:scale-110 transition-transform"
        >
          <CryptoIcons.optimism />
        </div>
      </OrbitingCircles>

      {/* Subtle corner badge */}
      <div className="absolute bottom-3.5 left-4 right-4 flex items-center justify-between text-[10px] font-mono text-stone-500 pointer-events-none">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/85 border border-black/[0.06]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#4D8B55]" />
          MULTI-CHAIN LIQUIDITY
        </span>
        <span className="px-2.5 py-1 rounded-full bg-white/85 border border-black/[0.06]">
          14+ LIVE PAIRS
        </span>
      </div>
    </div>
  );
};
