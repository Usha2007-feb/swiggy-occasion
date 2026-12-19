import type { NextConfig } from 'next';

const useStandalone =
  process.env.NEXT_OUTPUT_STANDALONE === 'true' || process.platform !== 'win32';

// Only the server contacts this fixed upstream. Never derive it from request headers.
const api = new URL(process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:4000/api/v1');
const local = ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname) || api.origin === 'http://api:4000';
if ((api.protocol !== 'https:' && !(local && api.protocol === 'http:')) ||
    api.username || api.password || api.search || api.hash ||
    !['/', '/api/v1', '/api/v1/'].includes(api.pathname)) {
  throw new Error('Expected a public HTTPS API origin or /api/v1 base URL');
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(useStandalone ? { output: 'standalone' as const } : {}),
  transpilePackages: ['@swiggy-occasion/shared'],
  async rewrites() {
    return [
      { source: '/api/v1/:path*', destination: `${api.origin}/api/v1/:path*` },
      // Match the slashless browser path before Next's trailing-slash redirect.
      { source: '/socket.io', destination: `${api.origin}/socket.io/` },
    ];
  },
};

export default nextConfig;
