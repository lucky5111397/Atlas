'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { WalletModalProvider, WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import { CoinbaseWalletAdapter } from '@solana/wallet-adapter-coinbase';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom';
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare';
import { clusterApiUrl } from '@solana/web3.js';
import '@solana/wallet-adapter-react-ui/styles.css';

export type SolanaNetworkMode = 'mainnet-beta' | 'devnet';

interface SolanaClusterContextValue {
  network: SolanaNetworkMode;
  setNetwork: (next: SolanaNetworkMode) => void;
  endpoint: string;
}

const SolanaClusterContext = createContext<SolanaClusterContextValue>({
  network: 'devnet',
  setNetwork: () => {},
  endpoint: clusterApiUrl('devnet')
});

export function useSolanaCluster() {
  return useContext(SolanaClusterContext);
}

export const SolanaConnectButton: React.FC<{ className?: string }> = ({ className }) => {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <button
        type="button"
        disabled
        className={
          className ||
          'inline-flex items-center justify-center rounded-full px-4 py-2 text-xs font-semibold bg-[#1c1917] text-[#fffdf9] opacity-70'
        }
      >
        Connect Solana Wallet
      </button>
    );
  }

  return (
    <WalletMultiButton
      className={
        className ||
        '!h-9 !rounded-full !bg-[#1c1917] hover:!bg-[#292524] !text-[#fffdf9] !text-xs !font-semibold !px-4 !font-sans !transition-all'
      }
    />
  );
};

export const SolanaWalletProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [network, setNetwork] = useState<SolanaNetworkMode>('devnet');

  const endpoint = useMemo(() => {
    if (network === 'mainnet-beta') {
      return (
        process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL?.trim() ||
        'https://api.mainnet-beta.solana.com'
      );
    }
    return (
      process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() ||
      clusterApiUrl('devnet')
    );
  }, [network]);

  const wallets = useMemo(
    () => [
      new PhantomWalletAdapter(),
      new SolflareWalletAdapter(),
      new CoinbaseWalletAdapter()
    ],
    []
  );

  const clusterCtx = useMemo(
    () => ({ network, setNetwork, endpoint }),
    [network, endpoint]
  );

  return (
    <SolanaClusterContext.Provider value={clusterCtx}>
      <ConnectionProvider endpoint={endpoint}>
        <WalletProvider wallets={wallets} autoConnect>
          <WalletModalProvider>{children}</WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
    </SolanaClusterContext.Provider>
  );
};
