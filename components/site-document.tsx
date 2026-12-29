import type { Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import type { ReactNode } from "react";
import { ConvexClientProvider } from "@/components/convex-client-provider";
import { PwaRegistration } from "@/components/pwa-registration";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UpdateAvailableNotice } from "@/components/update-available-notice";
import { bootScript } from "@/lib/boot-script";
import { cn } from "@/lib/utils";
import "@/styles/globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

export const siteViewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#252525" },
  ],
};

/**
 * The document around every site's pages. Reads no cookies or headers, so pages are
 * prerendered and prefetched in full.
 */
export function SiteDocument({
  children,
  loading,
}: {
  children: ReactNode;
  /** Shown while the browser waits for its login. */
  loading: ReactNode;
}) {
  return (
    <html
      lang="da"
      // The boot script sets data-sidebar before hydration.
      suppressHydrationWarning
      className={cn(
        "h-full",
        "antialiased",
        geistMono.variable,
        "font-sans",
        inter.variable,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-head-element -- This is a root layout. */}
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body className="min-h-full">
        <ConvexClientProvider loading={loading}>
          <TooltipProvider>
            {children}
            <Toaster position="top-right" richColors />
            <UpdateAvailableNotice />
          </TooltipProvider>
        </ConvexClientProvider>
        <PwaRegistration />
      </body>
    </html>
  );
}
