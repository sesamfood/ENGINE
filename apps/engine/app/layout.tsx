import type { Metadata } from "next";
import { AppRouteShell } from "@/components/app-route-shell";
import { AppShellLoading } from "@/components/app-shell-loading";
import { SiteDocument, siteViewport } from "@/components/site-document";
import { pageTitlePrefix } from "@/lib/page-title";

export const metadata: Metadata = {
  title: {
    default: `${pageTitlePrefix}SESAM ENGINE`,
    template: `${pageTitlePrefix}%s`,
  },
  applicationName: "ENGINE",
  description: "Administrér den daglige drift i din restaurantorganisation.",
  appleWebApp: {
    capable: true,
    title: "ENGINE",
    statusBarStyle: "default",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport = siteViewport;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <SiteDocument loading={<AppShellLoading />}>
      <AppRouteShell>{children}</AppRouteShell>
    </SiteDocument>
  );
}
