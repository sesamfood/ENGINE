import type { Metadata } from "next";
import { SiteDocument, siteViewport } from "@/components/site-document";
import { InstallListener } from "@/components/family/use-install";
import { Spinner } from "@/components/ui/spinner";
import { pageTitlePrefix } from "@/lib/page-title";

export const metadata: Metadata = {
  title: {
    default: `${pageTitlePrefix}SESAM FAMILY`,
    template: `${pageTitlePrefix}%s | SESAM FAMILY`,
  },
  applicationName: "SESAM FAMILY",
  description: "Onboarding, vagter og nyheder for medarbejdere.",
  appleWebApp: { capable: true, title: "SESAM FAMILY", statusBarStyle: "default" },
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
      <InstallListener />
      {children}
    </SiteDocument>
  );
}
