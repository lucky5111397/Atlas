import './globals.css';
import type { Metadata } from 'next';
import { Inter_Tight, JetBrains_Mono, Playfair_Display } from 'next/font/google';
import { WalletProvider } from '../context/WalletContext';
import { AuthProvider } from '../context/AuthContext';
import { SolanaWalletProvider } from '../components/SolanaWalletProvider';
import { AuthGate } from '../components/AuthGate';
import { AppChromeShell } from '../components/AppChromeShell';

const interTight = Inter_Tight({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter-tight',
  display: 'swap'
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap'
});

const playfairDisplay = Playfair_Display({
  subsets: ['latin'],
  weight: ['600'],
  style: ['italic'],
  variable: '--font-playfair',
  display: 'swap'
});

export const metadata: Metadata = {
  title: 'Atlas',
  description:
    'Take full control of your crypto assets with real-time portfolio telemetry, analytics, and guarded execution.',
  icons: {
    icon: '/atlas-icon.svg',
    shortcut: '/atlas-icon.svg',
    apple: '/atlas-icon.svg',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`light ${interTight.variable} ${jetbrainsMono.variable} ${playfairDisplay.variable}`}>
      <body className="bg-[#fbf8f3] min-h-screen text-[#1c1917] flex flex-col font-sans selection:bg-emerald-700/15 selection:text-stone-900 relative overflow-x-clip">
        <AuthProvider>
          <SolanaWalletProvider>
            <WalletProvider>
              <AuthGate>
                <AppChromeShell>{children}</AppChromeShell>
              </AuthGate>
            </WalletProvider>
          </SolanaWalletProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
