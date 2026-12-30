"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { OrganizationBoundary } from "@/components/organization-boundary";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { resetAnalytics } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { clearLocalDrafts } from "@/lib/local-draft";
import { forgetPageQueries } from "@/lib/page-queries";
import { siteUrls } from "@/lib/sites";

export function PageSpinner({ label = "Indlæser" }: { label?: string }) {
  return (
    <div className="grid min-h-60 flex-1 place-items-center" role="status" aria-label={label}>
      <Spinner className="size-5" />
    </div>
  );
}

export function FullPage({ children }: { children: ReactNode }) {
  return <main className="grid min-h-svh place-items-center bg-background p-4">{children}</main>;
}

export function NoAccess({
  site,
  message,
  signOut,
}: {
  site: string;
  message: string;
  signOut: () => void;
}) {
  return (
    <FullPage>
      <Empty className="max-w-md">
        <EmptyHeader>
          <EmptyTitle>Du kan ikke åbne {site}</EmptyTitle>
          <EmptyDescription>
            {message}. Spørg din leder, hvis du mener, det er en fejl.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex flex-wrap justify-center gap-2">
            <Link href={siteUrls.engine} className={buttonVariants()}>
              Gå til ENGINE
            </Link>
            <Button type="button" variant="outline" onClick={signOut}>
              Log ud
            </Button>
          </div>
        </EmptyContent>
      </Empty>
    </FullPage>
  );
}

/** Signs people out and makes their organization active. For the sites beside ENGINE. */
export function SiteShell({
  site,
  onSignedOut,
  children,
}: {
  site: string;
  /** Cleans up what the site keeps in the browser. */
  onSignedOut?: () => Promise<void>;
  children: (signOut: () => void) => ReactNode;
}) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error(result.error.message);
      resetAnalytics();
      clearLocalDrafts();
      forgetPageQueries();
      await onSignedOut?.().catch(() => undefined);
      router.replace("/login");
      router.refresh();
    } catch {
      setSigningOut(false);
      toast.error("Du kunne ikke logges ud. Kontrollér forbindelsen");
    }
  }

  if (signingOut) {
    return (
      <FullPage>
        <PageSpinner label="Logger ud" />
      </FullPage>
    );
  }
  return (
    <OrganizationBoundary
      required
      fallback={
        <FullPage>
          <PageSpinner />
        </FullPage>
      }
      withoutOrganization={
        <NoAccess
          site={site}
          message="Du er ikke med i en organisation"
          signOut={() => void signOut()}
        />
      }
    >
      {children(() => void signOut())}
    </OrganizationBoundary>
  );
}
