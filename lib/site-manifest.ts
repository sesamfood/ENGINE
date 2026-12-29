import type { MetadataRoute } from "next";

/** What the sites share when someone saves one to the home screen. */
export function siteManifest({
  name,
  description,
}: {
  name: string;
  description: string;
}): MetadataRoute.Manifest {
  return {
    id: "/",
    name,
    short_name: name,
    description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    lang: "da",
    dir: "ltr",
    categories: ["business", "productivity"],
    icons: [
      {
        src: "/icons/app-icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/app-icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/app-icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
