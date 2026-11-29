export interface CryptoAsset {
  id: string; // e.g. 'ETH'
  name: string; // e.g. 'Ethereum'
  category: 'Layer 1' | 'Layer 2' | 'DeFi' | 'AI';
  tvSymbol: string; // e.g. 'BINANCE:ETHUSDT'
  bpSymbol: string; // canonical app pair key e.g. 'ETH_USDC', 'ARB_USDC'
  backpackFeedSymbol?: string; // exact Backpack Exchange symbol (spot *_USDC or perp *_USDC_PERP)
  unit: string; // e.g. 'ETH'
  badge: string; // e.g. 'L1 CORE'
  defaultPrice: number;
}

export const CRYPTO_ASSETS: CryptoAsset[] = [
  // Layer 1 (L1)
  {
    id: 'BTC',
    name: 'Bitcoin',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:BTCUSDT',
    bpSymbol: 'BTC_USDC',
    backpackFeedSymbol: 'BTC_USDC',
    unit: 'BTC',
    badge: 'L1 SOVEREIGN',
    defaultPrice: 59238.2
  },
  {
    id: 'ETH',
    name: 'Ethereum',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:ETHUSDT',
    bpSymbol: 'ETH_USDC',
    backpackFeedSymbol: 'ETH_USDC',
    unit: 'ETH',
    badge: 'L1 CORE',
    defaultPrice: 1641.2
  },
  {
    id: 'SOL',
    name: 'Solana',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:SOLUSDT',
    bpSymbol: 'SOL_USDC',
    backpackFeedSymbol: 'SOL_USDC',
    unit: 'SOL',
    badge: 'L1 HIGH-TPS',
    defaultPrice: 70.24
  },
  {
    id: 'SUI',
    name: 'Sui Network',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:SUIUSDT',
    bpSymbol: 'SUI_USDC',
    backpackFeedSymbol: 'SUI_USDC',
    unit: 'SUI',
    badge: 'L1 PARALLEL',
    defaultPrice: 0.6496
  },
  {
    id: 'BNB',
    name: 'BNB Chain',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:BNBUSDT',
    bpSymbol: 'BNB_USDC',
    backpackFeedSymbol: 'BNB_USDC',
    unit: 'BNB',
    badge: 'L1 EVM',
    defaultPrice: 550.39
  },
  {
    id: 'AVAX',
    name: 'Avalanche',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:AVAXUSDT',
    bpSymbol: 'AVAX_USDC',
    backpackFeedSymbol: 'AVAX_USDC_PERP',
    unit: 'AVAX',
    badge: 'L1 SUBNET',
    defaultPrice: 6.415
  },
  {
    id: 'APT',
    name: 'Aptos',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:APTUSDT',
    bpSymbol: 'APT_USDC',
    backpackFeedSymbol: 'APT_USDC',
    unit: 'APT',
    badge: 'L1 MOVE',
    defaultPrice: 0.3729
  },
  {
    id: 'NEAR',
    name: 'Near Protocol',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:NEARUSDT',
    bpSymbol: 'NEAR_USDC',
    backpackFeedSymbol: 'NEAR_USDC',
    unit: 'NEAR',
    badge: 'L1 SHARDED',
    defaultPrice: 2.9264
  },
  {
    id: 'SEI',
    name: 'Sei Network',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:SEIUSDT',
    bpSymbol: 'SEI_USDC',
    backpackFeedSymbol: 'SEI_USDC',
    unit: 'SEI',
    badge: 'L1 PARALLEL EVM',
    defaultPrice: 0.03694
  },
  {
    id: 'HBAR',
    name: 'Hedera Hashgraph',
    category: 'Layer 1',
    tvSymbol: 'BINANCE:HBARUSDT',
    bpSymbol: 'HBAR_USDC',
    backpackFeedSymbol: 'HBAR_USDC_PERP',
    unit: 'HBAR',
    badge: 'L1 HASHGRAPH',
    defaultPrice: 0.05164
  },

  // Layer 2 (L2)
  {
    id: 'ARB',
    name: 'Arbitrum',
    category: 'Layer 2',
    tvSymbol: 'BINANCE:ARBUSDT',
    bpSymbol: 'ARB_USDC',
    backpackFeedSymbol: 'ARB_USDC_PERP',
    unit: 'ARB',
    badge: 'L2 ROLLUP',
    defaultPrice: 0.11105
  },
  {
    id: 'OP',
    name: 'Optimism',
    category: 'Layer 2',
    tvSymbol: 'BINANCE:OPUSDT',
    bpSymbol: 'OP_USDC',
    backpackFeedSymbol: 'OP_USDC_PERP',
    unit: 'OP',
    badge: 'L2 SUPERCHAIN',
    defaultPrice: 0.06798
  },
  {
    id: 'STRK',
    name: 'Starknet',
    category: 'Layer 2',
    tvSymbol: 'BINANCE:STRKUSDT',
    bpSymbol: 'STRK_USDC',
    backpackFeedSymbol: 'STRK_USDC',
    unit: 'STRK',
    badge: 'L2 ZK-ROLLUP',
    defaultPrice: 0.03011
  },
  {
    id: 'POL',
    name: 'Polygon',
    category: 'Layer 2',
    tvSymbol: 'BINANCE:POLUSDT',
    bpSymbol: 'POL_USDC',
    backpackFeedSymbol: 'POL_USDC',
    unit: 'POL',
    badge: 'L2 AGGLAYER',
    defaultPrice: 0.07502
  },
  {
    id: 'MNT',
    name: 'Mantle',
    category: 'Layer 2',
    tvSymbol: 'BINANCE:MNTUSDT',
    bpSymbol: 'MNT_USDC',
    backpackFeedSymbol: 'MNT_USDC_PERP',
    unit: 'MNT',
    badge: 'L2 MODULAR',
    defaultPrice: 0.3836
  },

  // Decentralized AI & DeFi
  {
    id: 'RENDER',
    name: 'Render Network',
    category: 'AI',
    tvSymbol: 'BINANCE:RENDERUSDT',
    bpSymbol: 'RENDER_USDC',
    backpackFeedSymbol: 'RENDER_USDC',
    unit: 'RENDER',
    badge: 'AI COMPUTE',
    defaultPrice: 1.308
  },
  {
    id: 'LINK',
    name: 'Chainlink',
    category: 'DeFi',
    tvSymbol: 'BINANCE:LINKUSDT',
    bpSymbol: 'LINK_USDC',
    backpackFeedSymbol: 'LINK_USDC',
    unit: 'LINK',
    badge: 'ORACLE DEFI',
    defaultPrice: 9.142
  },
  {
    id: 'UNI',
    name: 'Uniswap',
    category: 'DeFi',
    tvSymbol: 'BINANCE:UNIUSDT',
    bpSymbol: 'UNI_USDC',
    backpackFeedSymbol: 'UNI_USDC',
    unit: 'UNI',
    badge: 'AMM DEFI',
    defaultPrice: 4.6571
  },
  {
    id: 'JUP',
    name: 'Jupiter',
    category: 'DeFi',
    tvSymbol: 'BINANCE:JUPUSDT',
    bpSymbol: 'JUP_USDC',
    backpackFeedSymbol: 'JUP_USDC',
    unit: 'JUP',
    badge: 'SOLANA DEFI',
    defaultPrice: 0.23521
  }
];

export const BACKPACK_NATIVE_SYMBOLS = new Set<string>([
  'BTC_USDC',
  'ETH_USDC',
  'SOL_USDC',
  'SUI_USDC',
  'BNB_USDC',
  'APT_USDC',
  'NEAR_USDC',
  'SEI_USDC',
  'AVAX_USDC_PERP',
  'HBAR_USDC_PERP',
  'ARB_USDC_PERP',
  'OP_USDC_PERP',
  'STRK_USDC',
  'POL_USDC',
  'MNT_USDC_PERP',
  'RENDER_USDC',
  'LINK_USDC',
  'UNI_USDC',
  'JUP_USDC'
]);

/** Returns the live market symbol used on Backpack Exchange API / WS streams. */
export function getBackpackFeedSymbol(asset: CryptoAsset): string {
  return asset.backpackFeedSymbol || asset.bpSymbol;
}

export function isBackpackSupportedSymbol(symbol: string): boolean {
  const upper = symbol.toUpperCase();
  if (BACKPACK_NATIVE_SYMBOLS.has(upper)) return true;
  const matched = findExactAsset(upper);
  return Boolean(matched && BACKPACK_NATIVE_SYMBOLS.has(getBackpackFeedSymbol(matched)));
}

export function getPriceDecimals(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (price >= 100) return 2;
  if (price >= 1) return 3;
  if (price >= 0.1) return 4;
  return 5;
}

export function formatAssetPrice(price: number, withLocale = false): string {
  const decimals = getPriceDecimals(price);
  if (withLocale && price >= 100) {
    return price.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }
  return price.toFixed(decimals);
}

export function formatCompactUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '$0';
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

/** Canonical URL slug for a cryptocurrency (e.g. "Solana" -> "solana", "Sui Network" -> "sui-network"). */
export function getAssetMarketSlug(asset: CryptoAsset): string {
  return asset.name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Resolves a /markets/[slug] route segment to a matching CryptoAsset, or null if unknown. */
export function findCryptoAssetBySlug(rawSlug: string): CryptoAsset | null {
  const normalized = rawSlug.trim().toLowerCase();
  if (!normalized) return null;

  const exactSlug = CRYPTO_ASSETS.find((a) => getAssetMarketSlug(a) === normalized);
  if (exactSlug) return exactSlug;

  const bySymbolOrPair = CRYPTO_ASSETS.find((a) => {
    const feedSlug = getBackpackFeedSymbol(a).toLowerCase().replace(/_/g, '-');
    const bpSlug = a.bpSymbol.toLowerCase().replace(/_/g, '-');
    return (
      a.id.toLowerCase() === normalized ||
      a.unit.toLowerCase() === normalized ||
      a.bpSymbol.toLowerCase() === normalized ||
      bpSlug === normalized ||
      feedSlug === normalized
    );
  });
  if (bySymbolOrPair) return bySymbolOrPair;

  const byFirstWord = CRYPTO_ASSETS.find(
    (a) => a.name.toLowerCase().split(/\s+/)[0] === normalized
  );
  return byFirstWord || null;
}

export const DEFAULT_CRYPTO_ASSET = CRYPTO_ASSETS[1]; // ETH_USDC

function findExactAsset(query: string): CryptoAsset | undefined {
  return CRYPTO_ASSETS.find((a) => {
    const feed = getBackpackFeedSymbol(a);
    return (
      a.id === query ||
      a.bpSymbol === query ||
      feed === query ||
      a.tvSymbol === query ||
      `${a.id}/USDC` === query ||
      `${a.id}USDT` === query
    );
  });
}

export function findCryptoAsset(symbolOrQuery: string): CryptoAsset {
  const query = symbolOrQuery.trim().toUpperCase();
  if (!query) return DEFAULT_CRYPTO_ASSET;

  const exact = findExactAsset(query);
  if (exact) return exact;

  // Tokenized symbol lookup (avoids substring collisions like OP inside STOP)
  const tokens = new Set(query.split(/[^A-Z0-9]+/).filter(Boolean));
  const tokenMatch = CRYPTO_ASSETS.find(
    (a) => tokens.has(a.id) || tokens.has(a.name.toUpperCase())
  );
  if (tokenMatch) return tokenMatch;

  // Longest-id fallback for concatenated pairs like SOLUSDC
  const byLen = [...CRYPTO_ASSETS].sort((a, b) => b.id.length - a.id.length);
  return byLen.find((a) => query.includes(a.id)) || DEFAULT_CRYPTO_ASSET;
}
