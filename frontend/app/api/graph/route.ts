import { NextRequest, NextResponse } from 'next/server';
import { fetchSubgraphMarketIntel } from '@/../agent-runner/src/graphClient';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

export async function GET(req: NextRequest) {
  const authError = await requireServerFirebaseAuth(req);
  if (authError) return authError;
  const { searchParams } = new URL(req.url);
  const rawSymbol = (searchParams.get('symbol') || 'ETH_USDC').trim().toUpperCase();
  const symbol = /^[A-Z0-9_]{3,20}$/.test(rawSymbol) ? rawSymbol : 'ETH_USDC';

  try {
    const intel = await fetchSubgraphMarketIntel(symbol);
    return NextResponse.json({
      status: 'SUCCESS',
      simulated: true,
      network: 'Ethereum Mainnet (Uniswap v3 Subgraph Studio)',
      subgraphId: 'QmXttn9s...v3pool',
      data: intel,
      timestamp: Date.now()
    });
  } catch (error) {
    console.error('[api/graph] Error fetching market intel:', error);
    return NextResponse.json(
      { error: 'Subgraph market telemetry is temporarily unavailable' },
      { status: 500 }
    );
  }
}
