import { NextRequest, NextResponse } from 'next/server';
import { BACKEND_HTTP_URL } from './contractAddress';

/**
 * Verifies the caller's Firebase ID token against agent-runner before serving protected Next.js API data.
 * Returns null if authenticated, or an error NextResponse (401/503) to return immediately.
 */
export async function requireServerFirebaseAuth(
  req: NextRequest
): Promise<NextResponse | null> {
  const authHeader = req.headers.get('authorization');
  if (!authHeader || !/^Bearer\s+.+$/i.test(authHeader)) {
    return NextResponse.json(
      { error: 'Unauthorized: missing Authorization Bearer token' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const verifyRes = await fetch(`${BACKEND_HTTP_URL}/api/auth/verify`, {
      method: 'GET',
      headers: { Authorization: authHeader },
      cache: 'no-store'
    });

    if (verifyRes.ok) {
      return null;
    }

    const body = await verifyRes.json().catch(() => ({ error: 'Unauthorized' }));
    return NextResponse.json(body, {
      status: verifyRes.status === 503 ? 503 : 401,
      headers: { 'Cache-Control': 'no-store' }
    });
  } catch {
    return NextResponse.json(
      { error: 'Authentication verification service unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
