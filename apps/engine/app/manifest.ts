import { siteManifest } from "@/lib/site-manifest";

export default function manifest() {
  return siteManifest({
    name: "ENGINE",
    description: "Administrér den daglige drift i din restaurantorganisation.",
  });
}
