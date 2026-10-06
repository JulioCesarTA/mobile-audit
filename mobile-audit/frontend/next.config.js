/** @type {import('next').NextConfig} */
const BACKEND_INTERNAL_URL = process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:3001';

const nextConfig = {
  reactStrictMode: true,
  // En Docker se genera un servidor standalone (imagen más liviana)
  ...(process.env.NEXT_OUTPUT_STANDALONE ? { output: 'standalone' } : {}),
  // /api/* se reenvía al backend interno (usado en el contenedor único de Railway)
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${BACKEND_INTERNAL_URL}/:path*` }];
  },
};

module.exports = nextConfig;
