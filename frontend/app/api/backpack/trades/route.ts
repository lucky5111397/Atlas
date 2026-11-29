import { NextRequest, NextResponse } from 'next/server';
import {
  findCryptoAsset,
  getBackpackFeedSymbol,
  isBackpackSupportedSymbol
} from '@/lib/cryptoAssets';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

export async function GET(req: NextRequest) {
  const authError = await requireServerFirebaseAuth(req);
  if (authError) return authError;
  const searchParams = req.nextUrl.searchParams;
  const symbol = searchParams.get('symbol') || 'ETH_USDC';
  const limit = searchParams.get('limit') || '25';
  const cleanSymbol = symbol.replace('BINANCE:', '').replace('USDT', '_USDC').toUpperCase();
  const asset = findCryptoAsset(cleanSymbol);
  const feedSymbol = getBackpackFeedSymbol(asset);

  // 1. Try Backpack API trades (spot & perp)
  if (isBackpackSupportedSymbol(feedSymbol)) {
    try {
      const res = await fetch(`https://api.backpack.exchange/api/v1/trades?symbol=${feedSymbol}&limit=${limit}`, {
        headers: { 'User-Agent': 'Atlas-Client/1.0' },
        cache: 'no-store'
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          return NextResponse.json(data);
        }
      }
    } catch {}
  }

  // 2. Fallback to Binance Spot trades
  try {
    const binanceSymbol = `${asset.id}USDT`;
    const bRes = await fetch(`https://api.binance.com/api/v3/trades?symbol=${binanceSymbol}&limit=${limit}`, {
      headers: { 'User-Agent': 'Atlas-Client/1.0' },
      cache: 'no-store'
    });
    if (bRes.ok) {
      const bData = await bRes.json();
      if (Array.isArray(bData) && bData.length > 0) {
        const normalized = bData.map((t: Record<string, unknown>) => ({
          id: t.id,
          price: t.price,
          quantity: t.qty,
          isBuyerMaker: t.isBuyerMaker,
          timestamp: t.time
        }));
        return NextResponse.json(normalized);
      }
    }
  } catch {}

  const base = asset.defaultPrice;
  const decimals = base < 0.2 ? 5 : base < 10 ? 4 : 2;
  const simulatedTrades = Array.from({ length: 15 }, (_, i) => {
    const isBuyer = Math.random() > 0.48;
    const priceDelta = (Math.random() - 0.5) * (base * 0.003);
    const price = (base + priceDelta).toFixed(decimals);
    const quantity = (Math.random() * (base > 1000 ? 0.8 : 50) + 0.05).toFixed(4);
    return {
      id: Date.now() - i * 4000,
      price,
      quantity,
      isBuyerMaker: !isBuyer,
      timestamp: Date.now() - i * 4000
    };
  });

  return NextResponse.json(simulatedTrades);
}
