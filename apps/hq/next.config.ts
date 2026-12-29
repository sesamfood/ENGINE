import type { NextConfig } from "next";
import { serviceWorkerHeaders, siteConfig } from "../../lib/site-config";

const nextConfig: NextConfig = {
  ...siteConfig("hq"),
  async headers() {
    return [serviceWorkerHeaders];
  },
};

export default nextConfig;
