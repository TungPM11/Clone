import type { NextConfig } from "next";

const CATALOG_JSON = ["./src/data/plugins/*.json"];

const nextConfig: NextConfig = {
  // NEXT_DIST_DIR lets a production build run next to `next dev` without
  // touching its `.next` folder (e.g. NEXT_DIST_DIR=.next-build).
  distDir: process.env.NEXT_DIST_DIR || ".next",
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
  // Keys are route globs: every plugin API route (catalog, connections,
  // connectors, skill catalog) and the /plugins page.
  outputFileTracingIncludes: {
    "/api/plugins/**": CATALOG_JSON,
    "/plugins": CATALOG_JSON,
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
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
