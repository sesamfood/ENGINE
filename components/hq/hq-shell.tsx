"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ArrowLeftIcon, LogOutIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { HqLogo } from "@/components/hq/brand";
import { useBrandingTheme } from "@/components/organization/organization-theme";
import { FullPage, NoAccess, PageSpinner, SiteShell } from "@/components/site-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { siteUrls } from "@/lib/sites";

export function HqShell({ children }: { children: ReactNode }) {
  return (
    <SiteShell site="SESAM HQ">
      {(signOut) => <HqFrame signOut={signOut}>{children}</HqFrame>}
    </SiteShell>
  );
}

function HqFrame({ children, signOut }: { children: ReactNode; signOut: () => void }) {
  const { isAuthenticated } = useConvexAuth();
  const context = useQuery(api.hq.getContext, isAuthenticated ? {} : "skip");
  useBrandingTheme(context?.status === "ready" ? context.branding : undefined);

  if (!context) {
    return (
      <FullPage>
        <PageSpinner />
      </FullPage>
    );
  }
  if (context.status === "noAccess") {
    return <NoAccess site="SESAM HQ" message={context.message} signOut={signOut} />;
  }
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2 sm:px-8">
        <Link
          href="/"
          aria-label="SESAM HQ, hjem"
          className="flex min-h-11 items-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring"
        >
          <HqLogo />
        </Link>
        <span className="hidden min-w-0 truncate text-sm text-muted-foreground sm:block">
          {context.organizationName}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {context.hasEngine ? (
            <Link
              href={siteUrls.engine}
              aria-label="Gå til ENGINE"
              className={buttonVariants({ variant: "ghost", size: "lg" })}
            >
              <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
              ENGINE
            </Link>
          ) : null}
          <Button type="button" variant="ghost" size="lg" onClick={signOut}>
            <LogOutIcon data-icon="inline-start" aria-hidden="true" />
            Log ud
          </Button>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-page flex-1 flex-col gap-8 px-5 pt-8 pb-12 sm:px-8">
        {children}
      </main>
    </div>
  );
}
