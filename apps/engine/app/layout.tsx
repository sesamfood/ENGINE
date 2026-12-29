import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import { AppRouteShell } from "@/components/app-route-shell";
import { ConvexClientProvider } from "@/components/convex-client-provider";
import { PwaRegistration } from "@/components/pwa-registration";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UpdateAvailableNotice } from "@/components/update-available-notice";
import { bootScript } from "@/lib/boot-script";
import { pageTitlePrefix } from "@/lib/page-title";
import { cn } from "@/lib/utils";
import "@/styles/globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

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

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#252525" },
  ],
};

// Reads no cookies or headers, so pages are prerendered and prefetched in full.
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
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
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body className="min-h-full">
        <ConvexClientProvider>
          <TooltipProvider>
            <AppRouteShell>{children}</AppRouteShell>
            <Toaster position="top-right" richColors />
            <UpdateAvailableNotice />
          </TooltipProvider>
        </ConvexClientProvider>
        <PwaRegistration />
      </body>
    </html>
  );
}
