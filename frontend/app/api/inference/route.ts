import { NextRequest, NextResponse } from 'next/server';
import { HEDERA_CONFIG } from '@/lib/hederaConfig';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

export async function POST(req: NextRequest) {
  const authError = await requireServerFirebaseAuth(req);
  if (authError) return authError;
  const paymentProof = req.headers.get('x-402-payment-proof')?.trim() || '';
  const isValidProofFormat =
    /^\d+\.\d+\.\d+@\d+\.\d+$/.test(paymentProof) ||
    /^(0x)?[0-9a-fA-F]{64}$/.test(paymentProof);

  // If no valid micropayment proof attached, respond with HTTP 402 Payment Required
  if (!paymentProof || !isValidProofFormat) {
    return NextResponse.json(
      {
        error: paymentProof
          ? 'Malformed x-402-payment-proof header (expected Hedera txId or 64-hex hash)'
          : 'Payment Required for AI Alpha Signal',
        price: `${HEDERA_CONFIG.x402PriceHbar} HBAR`,
        recipient: HEDERA_CONFIG.operatorId,
        network: 'hedera-testnet',
        scheme: 'x402',
        simulated: true,
        instructions: 'Send 0.1 HBAR to operator account and attach transaction hash in x-402-payment-proof header.'
      },
      { status: 402 }
    );
  }

  // Simulated x402 response for demo walkthroughs (not cryptographically settled on mainnet)
  return NextResponse.json({
    status: 'VERIFIED',
    simulated: true,
    mode: 'DEMO_X402',
    paymentTx: paymentProof,
    signal: 'BUY_BREAKOUT',
    confidence: 0.94,
    targetPrice: 2650.0,
    stopLoss: 2480.0,
    timestamp: Date.now(),
    model: 'Atlas-HCS-Alpha-V2'
  });
}
