import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  images: { unoptimized: true },
  devIndicators: { position: 'bottom-right' },
  env: {
    // Explicit build-time boolean so Turbopack dead-code-eliminates fixture UI in production.
    NEXT_PUBLIC_ENABLE_FIXTURE_AUTH:
      process.env.NEXT_PUBLIC_ENABLE_FIXTURE_AUTH === 'true' ? 'true' : 'false',
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
