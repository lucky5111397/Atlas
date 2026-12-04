/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['lightweight-charts'],
  webpack: (config) => {
    config.externals = config.externals || [];
    config.externals.push('pino-pretty', 'lokijs', 'encoding');
    return config;
  },
  async headers() {
    const backendHttp = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://127.0.0.1:3001 http://localhost:3001';
    const backendWs = process.env.NEXT_PUBLIC_WS_URL || 'ws://127.0.0.1:3001 ws://localhost:3001';
    const csp = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://*.googleusercontent.com",
      "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
      `connect-src 'self' ${backendHttp} ${backendWs} https://*.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.backpack.exchange wss://ws.backpack.exchange https://api.binance.com wss://stream.binance.com:9443 wss://stream.binance.com https://api.devnet.solana.com https://api.mainnet-beta.solana.com`
    ].join('; ');

    const securityHeaders = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Content-Security-Policy', value: csp }
    ];

    const noStoreHeaders = [
      ...securityHeaders,
      {
        key: 'Cache-Control',
        value: 'no-store, no-cache, must-revalidate, private'
      }
    ];
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/', headers: noStoreHeaders },
      { source: '/terminal', headers: noStoreHeaders },
      { source: '/dashboard', headers: noStoreHeaders },
      { source: '/mcp', headers: noStoreHeaders },
      { source: '/markets', headers: noStoreHeaders },
      { source: '/vault', headers: noStoreHeaders },
      { source: '/api/:path*', headers: noStoreHeaders }
    ];
  }
};

module.exports = nextConfig;
