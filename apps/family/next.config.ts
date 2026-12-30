import type { NextConfig } from "next";
import { serviceWorkerHeaders, siteConfig } from "../../lib/site-config";

const nextConfig: NextConfig = {
  ...siteConfig("family"),
  async redirects() {
    return [
      // Addresses from when the site was SESAM MIND in ENGINE. Lessons can link to them.
      { source: "/mind", destination: "/", permanent: false },
      { source: "/mind/journey", destination: "/onboarding", permanent: false },
      { source: "/mind/:path*", destination: "/:path*", permanent: false },
    ];
  },
  async headers() {
    return [serviceWorkerHeaders];
  },
};

export default nextConfig;
