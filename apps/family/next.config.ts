import type { NextConfig } from "next";
import { familyLimited } from "../../lib/family/release";
import { serviceWorkerHeaders, siteConfig } from "../../lib/site-config";

// Pages with staff data, and the front page, which links to them.
const unreleasedPages = [
  "/",
  "/announcements/:path*",
  "/courses/:path*",
  "/profile",
  "/settings",
  "/team/:path*",
  "/welcome",
];

const nextConfig: NextConfig = {
  ...siteConfig("family"),
  async redirects() {
    return [
      // Addresses from when the site was SESAM MIND in ENGINE. Lessons can link to them.
      { source: "/mind", destination: "/", permanent: false },
      { source: "/mind/journey", destination: "/onboarding", permanent: false },
      { source: "/mind/:path*", destination: "/:path*", permanent: false },
      ...(familyLimited
        ? unreleasedPages.map((source) => ({
            source,
            destination: "/recipes",
            permanent: false,
          }))
        : []),
    ];
  },
  async headers() {
    return [serviceWorkerHeaders];
  },
};

export default nextConfig;
