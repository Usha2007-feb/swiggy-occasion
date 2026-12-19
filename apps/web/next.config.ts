import type { NextConfig } from 'next';

const useStandalone =
  process.env.NEXT_OUTPUT_STANDALONE === 'true' || process.platform !== 'win32';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(useStandalone ? { output: 'standalone' as const } : {}),
  transpilePackages: ['@swiggy-occasion/shared'],
};

export default nextConfig;
