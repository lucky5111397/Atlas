/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['lightweight-charts'],
  webpack: (config) => {
    config.externals = config.externals || [];
    config.externals.push('pino-pretty', 'lokijs', 'encoding');
    return config;
  },
  async headers() {
    const noStoreHeaders = [
      {
        key: 'Cache-Control',
        value: 'no-store, no-cache, must-revalidate, private'
      }
    ];
    return [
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
