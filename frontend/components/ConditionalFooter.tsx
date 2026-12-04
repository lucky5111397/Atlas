'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AtlasBrandIcon } from './AtlasBrandIcon';

export const ConditionalFooter: React.FC = () => {
  const pathname = usePathname();

  // Hide giant multi-column footer on focused single-screen app routes like /terminal, /markets/[slug]
  if (
    pathname === '/terminal' ||
    (pathname?.startsWith('/markets/') && pathname !== '/markets')
  ) {
    return null;
  }

  return (
    <footer className="border-t border-stone-200 bg-[#f6f1e9] text-stone-600 text-sm font-sans mt-24 relative z-10 pt-16 pb-0 overflow-hidden">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-10 pb-16">
          {/* Brand & Copyright Column */}
          <div className="md:col-span-1 space-y-4">
            <div className="flex items-center gap-3">
              <AtlasBrandIcon sizeClass="w-6 h-6" />
              <span className="font-semibold text-stone-900 text-lg tracking-tight">
                Atlas
              </span>
            </div>
            <p className="text-stone-500 text-xs leading-relaxed">
              © copyright Atlas Protocol 2026. All rights reserved.
            </p>
          </div>

          {/* Pages Column */}
          <div className="space-y-3">
            <h4 className="font-semibold text-stone-900 text-sm tracking-tight">
              Pages
            </h4>
            <ul className="space-y-2.5 text-xs text-stone-600">
              <li>
                <Link href="/terminal" className="hover:text-[#c24127] transition">
                  Trading Terminal
                </Link>
              </li>
              <li>
                <Link href="/mcp" className="hover:text-[#c24127] transition">
                  MCP Server
                </Link>
              </li>
              <li>
                <Link href="/markets" className="hover:text-[#c24127] transition">
                  Market Screener
                </Link>
              </li>
              <li>
                <Link href="/vault" className="hover:text-[#c24127] transition">
                  Escrow Vault
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="hover:text-[#c24127] transition">
                  Protocol Metrics
                </Link>
              </li>
              <li>
                <Link href="/how-it-works" className="hover:text-[#c24127] transition">
                  How it Works
                </Link>
              </li>
            </ul>
          </div>

          {/* Socials Column */}
          <div className="space-y-3">
            <h4 className="font-semibold text-stone-900 text-sm tracking-tight">
              Socials
            </h4>
            <ul className="space-y-2.5 text-xs text-stone-600">
              <li>
                <a
                  href="https://twitter.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#c24127] transition"
                >
                  Twitter / X
                </a>
              </li>
              <li>
                <a
                  href="https://discord.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#c24127] transition"
                >
                  Discord
                </a>
              </li>
              <li>
                <a
                  href="https://github.com/lucky5111397/Atlas"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#c24127] transition"
                >
                  GitHub
                </a>
              </li>
              <li>
                <a
                  href="https://telegram.org"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#c24127] transition"
                >
                  Telegram
                </a>
              </li>
              <li>
                <a
                  href="https://linkedin.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#c24127] transition"
                >
                  LinkedIn
                </a>
              </li>
            </ul>
          </div>

          {/* Legal Column */}
          <div className="space-y-3">
            <h4 className="font-semibold text-stone-900 text-sm tracking-tight">
              Legal
            </h4>
            <ul className="space-y-2.5 text-xs text-stone-600">
              <li>
                <Link href="/how-it-works#overview" className="hover:text-[#c24127] transition">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link href="/how-it-works#execution-modes" className="hover:text-[#c24127] transition">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link href="/how-it-works#agent-vault" className="hover:text-[#c24127] transition">
                  Security Audit
                </Link>
              </li>
              <li>
                <Link href="/how-it-works#audit-trail" className="hover:text-[#c24127] transition">
                  Cookie Policy
                </Link>
              </li>
            </ul>
          </div>

          {/* Protocol Column */}
          <div className="space-y-3">
            <h4 className="font-semibold text-stone-900 text-sm tracking-tight">
              Protocol
            </h4>
            <ul className="space-y-2.5 text-xs text-stone-600">
              <li>
                <Link href="/how-it-works#market-telemetry" className="hover:text-[#c24127] transition">
                  Backpack L2 Feed
                </Link>
              </li>
              <li>
                <Link href="/how-it-works#agent-vault" className="hover:text-[#c24127] transition">
                  AgentVault.sol
                </Link>
              </li>
              <li>
                <Link href="/how-it-works#audit-trail" className="hover:text-[#c24127] transition">
                  Hedera HCS Logger
                </Link>
              </li>
              <li>
                <Link href="/how-it-works" className="hover:text-[#c24127] transition">
                  Documentation
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Giant Watermark Text Background at Footer Bottom */}
      <div className="w-full text-center overflow-hidden pt-4 pb-2 pointer-events-none select-none leading-none">
        <span className="text-[15vw] sm:text-[210px] font-extrabold tracking-tighter text-stone-900/[0.045] uppercase block leading-none transition-all">
          Atlas
        </span>
      </div>
    </footer>
  );
};
