import type { Metadata } from "next";
import { Press_Start_2P } from "next/font/google";
import type { ReactNode } from "react";
import { MindShell } from "@/components/mind/mind-shell";
import { pageTitlePrefix } from "@/lib/page-title";

const pressStart = Press_Start_2P({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-press-start",
});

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
  return (
    <div className={pressStart.variable}>
      <MindShell>{children}</MindShell>
    </div>
  );
}
