import path from "node:path";
import type { NextConfig } from "next";

type RelatedProject = {
  project: { name: string };
  preview: { branch?: string };
};

const root = path.resolve(import.meta.dirname, "..");
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

// The Vercel project and the local port of each site.
const sites = {
  engine: { project: "engine", port: 3000 },
  family: { project: "sesam-family", port: 3001 },
  hq: { project: "sesam-hq", port: 3002 },
} as const;

export type Site = keyof typeof sites;

export const urlVariable = (site: Site) => `NEXT_PUBLIC_${site.toUpperCase()}_URL`;

/**
 * A preview links to the other sites' previews of the same branch.
 * `scripts/vercel-build.ts` sets the address of the preview being built.
 */
export function siteUrl(site: Site) {
  const configured = process.env[urlVariable(site)]?.trim().replace(/\/$/, "");
  if (configured) return configured;
  if (!process.env.VERCEL_ENV) return `http://localhost:${sites[site].port}`;
  if (process.env.VERCEL_ENV === "preview") {
    const related = JSON.parse(
      process.env.VERCEL_RELATED_PROJECTS ?? "[]",
    ) as RelatedProject[];
    const host = related.find(({ project }) => project.name === sites[site].project)?.preview
      .branch;
    if (host) return `https://${host}`;
  }
  throw new Error(`${urlVariable(site)} is not set`);
}

/** What every site's next.config.ts has in common. */
export function siteConfig(site: Site): NextConfig {
  return {
    allowedDevOrigins: ["127.0.0.1"],
    // This is required to support PostHog trailing slash API requests
    skipTrailingSlashRedirect: true,
    env: {
      NEXT_PUBLIC_BUILD_ID:
        process.env.VERCEL_DEPLOYMENT_ID ??
        process.env.VERCEL_GIT_COMMIT_SHA ??
        "development",
      NEXT_PUBLIC_SITE: site,
      ...Object.fromEntries(
        (Object.keys(sites) as Site[]).map((key) => [urlVariable(key), siteUrl(key)]),
      ),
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
      remotePatterns: convexUrl ? [new URL("/api/storage/**", convexUrl)] : [],
    },
    outputFileTracingRoot: root,
    turbopack: { root },
  };
}

export const serviceWorkerHeaders = {
  source: "/sw.js",
  headers: [
    { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
    { key: "Content-Type", value: "application/javascript; charset=utf-8" },
    { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
    { key: "X-Content-Type-Options", value: "nosniff" },
  ],
};
