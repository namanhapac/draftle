import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // the shared result's picture reads these from disk
  outputFileTracingIncludes: { '/r/[code]/opengraph-image': ['./src/assets/share/*', './public/portraits/*', './public/brand/ball.png'] },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
