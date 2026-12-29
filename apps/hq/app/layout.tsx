import type { Metadata } from "next";
import { SiteDocument, siteViewport } from "@/components/site-document";
import { Spinner } from "@/components/ui/spinner";
import { pageTitlePrefix } from "@/lib/page-title";

export const metadata: Metadata = {
  title: {
    default: `${pageTitlePrefix}SESAM HQ`,
    template: `${pageTitlePrefix}%s | SESAM HQ`,
  },
  applicationName: "SESAM HQ",
  description: "Overblik for hovedkontoret.",
  appleWebApp: { capable: true, title: "SESAM HQ", statusBarStyle: "default" },
  formatDetection: { telephone: false },
  robots: { index: false },
};

export const viewport = siteViewport;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <SiteDocument
      loading={
        <main className="grid min-h-svh place-items-center">
          <Spinner className="size-5" aria-label="Indlæser" />
        </main>
      }
    >
      {children}
    </SiteDocument>
  );
}
