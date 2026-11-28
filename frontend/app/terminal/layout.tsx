import React from 'react';
import { Inter, JetBrains_Mono } from 'next/font/google';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-terminal-sans',
  display: 'swap'
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-terminal-mono',
  display: 'swap'
});

export default function TerminalLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <div
      className={`${inter.variable} ${jetbrainsMono.variable} bg-[#F5F5F5] text-[#1E2329] min-h-dvh lg:h-dvh lg:overflow-hidden antialiased select-none flex flex-col`}
      style={{
        fontFamily: 'var(--font-terminal-sans), Inter, sans-serif'
      }}
    >
      {children}
    </div>
  );
}
