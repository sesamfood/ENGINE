import path from "node:path";
import type { NextConfig } from "next";
import { mindLimited } from "../../lib/mind/release";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

const buildId =
  process.env.VERCEL_DEPLOYMENT_ID ??
  process.env.VERCEL_GIT_COMMIT_SHA ??
  "development";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  // This is required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,
  async redirects() {
    return [
      {
        source: "/settings",
        destination: "/administration",
        permanent: false,
      },
      {
        source: "/organization/:path*",
        destination: "/administration/:path*",
        permanent: false,
      },
      {
        source: "/own-checks/:path*",
        destination: "/food-safety/:path*",
        permanent: true,
      },
      {
        source: "/administration/own-checks",
        destination: "/administration/food-safety",
        permanent: true,
      },
      ...(mindLimited
        ? [
            {
              source: "/mind",
              destination: "/mind/recipes",
              permanent: false,
            },
            {
              source: "/mind/:path((?!media$|recipes$|recipes/|journey$|modules/|program$|program/|manifest\\.webmanifest$).*)",
              destination: "/mind/recipes",
              permanent: false,
            },
          ]
        : []),
    ];
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self'",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
        ],
      },
      {
        source: "/receipt-scan/models/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
  env: {
    NEXT_PUBLIC_BUILD_ID: buildId,
  },
  // `bun run build` type checks with TypeScript 7 first, which is much faster.
  typescript: { ignoreBuildErrors: true },
  experimental: {
    // Pages get their data from Convex, so reusing a visited page's server
    // payload is safe and skips a server round trip on navigation.
    staleTimes: { dynamic: 300 },
    optimizePackageImports: [
      "@base-ui/react",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "@dnd-kit/utilities",
      "convex-helpers",
    ],
    turbopackFileSystemCacheForDev: false,
    turbopackFileSystemCacheForBuild: true,
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: convexUrl
      ? [new URL("/api/storage/**", convexUrl)]
      : [],
  },
  outputFileTracingRoot: repositoryRoot,
  turbopack: {
    root: repositoryRoot,
  },
};

export default nextConfig;
