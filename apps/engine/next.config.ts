import type { NextConfig } from "next";
import { serviceWorkerHeaders, siteConfig, siteUrl } from "../../lib/site-config";

const nextConfig: NextConfig = {
  ...siteConfig("engine"),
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
      // The staff site was part of ENGINE until it became SESAM FAMILY.
      {
        source: "/mind/:path*",
        destination: `${siteUrl("family", "engine")}/mind/:path*`,
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      serviceWorkerHeaders,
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
};

export default nextConfig;
