import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  compress: true,
  reactStrictMode: true,
  reactCompiler: true,
  cacheComponents: true,
  experimental: {
    optimizeCss: true,
    cssChunking: true,
    inlineCss: true,
  },
  poweredByHeader: false,
  // The catalog JSON is read with fs through a computed path, which output
  // file tracing cannot see: list it so standalone/serverless builds ship it.
  outputFileTracingIncludes: {
    "/api/plugins/catalog": ["./src/data/plugins/*.json"],
    "/plugins": ["./src/data/plugins/*.json"],
  },
  async headers() {
    return [
      {
        // Captured third-party SVGs: never let them run script or sniff as HTML.
        source: "/plugin-logos/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          },
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
