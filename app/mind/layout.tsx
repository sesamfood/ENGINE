import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MindShell } from "@/components/mind/mind-shell";
import { pageTitlePrefix } from "@/lib/page-title";

export const metadata: Metadata = {
  title: {
    default: "SESAM MIND",
    template: `${pageTitlePrefix}%s | SESAM MIND`,
  },
  applicationName: "SESAM MIND",
  description: "Onboarding, vagter og nyheder for medarbejdere.",
  manifest: "/mind/manifest.webmanifest",
  appleWebApp: { capable: true, title: "SESAM MIND", statusBarStyle: "default" },
  robots: { index: false },
};

export default function MindLayout({ children }: { children: ReactNode }) {
  return <MindShell>{children}</MindShell>;
}
